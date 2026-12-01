using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using TripOps.Data;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Tours;

// One-time local data correction. Dry run by default; --apply commits the changes.
var apply = args.Contains("--apply", StringComparer.OrdinalIgnoreCase);
var json = new JsonSerializerOptions(JsonSerializerDefaults.Web);
var options = new DbContextOptionsBuilder<TripOpsDbContext>()
    .UseSqlServer("Server=localhost;Database=TripOps;Integrated Security=True;TrustServerCertificate=True;")
    .Options;
await using var db = new TripOpsDbContext(options);
await db.Database.OpenConnectionAsync();
await using (var command = db.Database.GetDbConnection().CreateCommand())
{
    command.CommandText = "SELECT @@SERVERNAME, DB_NAME()";
    await using var reader = await command.ExecuteReaderAsync();
    await reader.ReadAsync();
    var server = reader.GetString(0);
    var database = reader.GetString(1);
    if (!server.Equals("DESKTOP-LTR74PC", StringComparison.OrdinalIgnoreCase) || database != "TripOps")
        throw new InvalidOperationException($"Refusing non-local database: {server}/{database}");
    Console.WriteLine($"Database: {server}/{database}");
}

var tours = await db.Tours.Include(t => t.Timelines).ThenInclude(d => d.Attractions)
    .Where(t => t.Visibility == TourVisibility.Public && t.Status == TourStatus.Completed)
    .OrderBy(t => t.Id).ToListAsync();
if (tours.Count != 41) throw new InvalidOperationException($"Expected 41 public tours, found {tours.Count}");
var work = new List<(Tour Tour, TourConfiguration Configuration)>();
foreach (var tour in tours)
{
    var config = JsonSerializer.Deserialize<TourConfiguration>(tour.ConfigurationData ?? "", json)
        ?? throw new InvalidOperationException($"No configuration for tour {tour.Id}");
    var route = RouteFor(tour);
    var days = (config.Timelines ?? []).OrderBy(d => d.DayNumber).ToArray();
    if (days.Length != config.DurationDays) throw new InvalidOperationException($"Day mismatch on tour {tour.Id}");
    var revisedDays = days.Select(day => ReviseDay(day, route, days.Length)).ToArray();
    var revised = config with { DepartureLocation = route.Hub, Timelines = revisedDays };
    if (revised.BasePrice != config.BasePrice ||
        revisedDays.Any(d => d.Meals?.Length != days.Single(old => old.DayNumber == d.DayNumber).Meals?.Length))
        throw new InvalidOperationException($"Tour price or meals changed: {tour.Id}");
    foreach (var day in revisedDays)
    {
        if (day.Description is null || day.Description.Length > 10000 || day.Title.Length > 255)
            throw new InvalidOperationException($"Invalid day text: {tour.Id}/{day.DayNumber}");
        var steps = Parse(day.Description);
        if (steps.Count == 0 || steps.Zip(steps.Skip(1)).Any(pair => pair.First.At > pair.Second.At))
            throw new InvalidOperationException($"Unordered itinerary: {tour.Id}/{day.DayNumber}");
        if (!route.Local && day.DayNumber == 1 && !steps[0].Text.Contains(route.Meeting, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException($"Wrong outbound meeting: {tour.Id}");
        if (!route.Local && day.DayNumber == days.Length &&
            !steps[^1].Text.Contains(route.Hub, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException($"Wrong return endpoint: {tour.Id}");
    }
    work.Add((tour, revised));
    Console.WriteLine($"{tour.Id}: {route.Hub} -> {route.Place} -> {route.Hub}; {days.Length} days");
}
Console.WriteLine($"Prepared {work.Count} public tours; no meal, hotel, price, or booking changes.");
var sampleIndex = Array.FindIndex(args, a => a.Equals("--sample-id", StringComparison.OrdinalIgnoreCase));
if (sampleIndex >= 0 && sampleIndex + 1 < args.Length && int.TryParse(args[sampleIndex + 1], out var sampleId))
    foreach (var item in work.Where(w => w.Tour.Id == sampleId))
    {
        Console.WriteLine($"\n=== {item.Tour.Id}: {item.Tour.Name} ===");
        Console.WriteLine(item.Configuration.Timelines![0].Description);
        Console.WriteLine("--- Return day ---");
        Console.WriteLine(item.Configuration.Timelines[^1].Description);
    }
if (!apply) { Console.WriteLine("Dry run only. Pass --apply to commit."); return; }

await using var transaction = await db.Database.BeginTransactionAsync();
var now = DateTime.UtcNow;
foreach (var (tour, configuration) in work)
{
    tour.DepartureLocation = configuration.DepartureLocation;
    tour.ConfigurationData = JsonSerializer.Serialize(configuration, json);
    tour.UpdatedAt = now;
    foreach (var day in configuration.Timelines!)
    {
        var timeline = tour.Timelines.Single(t => t.DayNumber == day.DayNumber);
        timeline.Title = day.Title;
        timeline.Description = day.Description;
        if (day.DayNumber != 1 && day.DayNumber != configuration.DurationDays) continue;
        // First/last-day operational rows were old local meeting/end points. Rebuild
        // those attraction rows so they cannot linger as map or check-in locations.
        db.TouristAttractions.RemoveRange(timeline.Attractions.ToArray());
        foreach (var activity in day.Activities ?? [])
            db.TouristAttractions.Add(new TouristAttraction
            {
                TourTimelineId = timeline.Id,
                AgencyId = activity.AgencyId ?? tour.AgencyId,
                Name = activity.Name,
                Time = activity.EstimatedTime is { } time ? new DateTime(2000, 1, 1).Add(time) : null
            });
    }
}
await db.SaveChangesAsync();
await transaction.CommitAsync();
Console.WriteLine("Committed regional departure routes to localhost/TripOps.");

static TimelineInput ReviseDay(TimelineInput day, Route route, int totalDays)
{
    if (route.Local) return day;
    var first = day.DayNumber == 1;
    var last = day.DayNumber == totalDays;
    if (!first && !last) return day;
    var title = first
        ? day.Title.StartsWith(route.HubShort, StringComparison.OrdinalIgnoreCase)
            ? day.Title : $"{route.HubShort} – {day.Title}"
        : day.Title.EndsWith(route.HubShort, StringComparison.OrdinalIgnoreCase)
            ? day.Title : $"{day.Title} – {route.HubShort}";
    var activities = (day.Activities ?? []).Select(a => CleanActivity(a, first, last))
        .Where(a => a is not null).Cast<ActivityInput>().ToArray();
    var oldLines = Parse(day.Description);
    var retained = first
        ? oldLines.Where(line => line.At >= new TimeSpan(8, 0, 0) &&
            !IsOldStart(line)).ToList()
        : oldLines.Where(line => line.At < route.ReturnStart &&
            !IsOldEnding(line.Text)).ToList();
    var lines = (first ? route.Outbound : route.Inbound).Concat(retained)
        .OrderBy(line => line.At).ThenBy(line => line.Text).DistinctBy(line => (line.At, line.Text)).ToArray();
    return day with { Title = title, Description = string.Join("\n", lines.Select(line =>
        $"{line.At:hh\\:mm} — {line.Text}")), Activities = activities };
}

static ActivityInput? CleanActivity(ActivityInput activity, bool first, bool last)
{
    var name = activity.Name.Trim();
    if (first && (name.StartsWith("Đón đoàn", StringComparison.OrdinalIgnoreCase) ||
                  name.StartsWith("Tập trung", StringComparison.OrdinalIgnoreCase) ||
                  name.StartsWith("Khởi hành từ", StringComparison.OrdinalIgnoreCase)))
    {
        var comma = name.IndexOf(", ", StringComparison.Ordinal);
        if (comma < 0) return null;
        var tail = name[(comma + 2)..].Trim();
        if (!tail.StartsWith("dạo", StringComparison.OrdinalIgnoreCase) &&
            !tail.StartsWith("ngắm", StringComparison.OrdinalIgnoreCase) &&
            !tail.StartsWith("tham quan", StringComparison.OrdinalIgnoreCase)) return null;
        return activity with { Name = char.ToUpperInvariant(tail[0]) + tail[1..] };
    }
    if (last)
    {
        if (name.StartsWith("Ăn sáng", StringComparison.OrdinalIgnoreCase) ||
            name.StartsWith("Trở về điểm đón", StringComparison.OrdinalIgnoreCase) ||
            name.StartsWith("Trả đoàn", StringComparison.OrdinalIgnoreCase)) return null;
        if (name.Contains("kết thúc", StringComparison.OrdinalIgnoreCase))
        {
            var cutoff = name.IndexOf(" và kết thúc", StringComparison.OrdinalIgnoreCase);
            if (cutoff > 0 && (name.StartsWith("Dạo", StringComparison.OrdinalIgnoreCase) ||
                               name.StartsWith("Trở lại", StringComparison.OrdinalIgnoreCase)))
                return activity with { Name = name[..cutoff] };
            return null;
        }
        if (name.StartsWith("Trở về trung tâm", StringComparison.OrdinalIgnoreCase)) return null;
    }
    return activity;
}

static bool IsOldEnding(string text) =>
    text.Contains("kết thúc", StringComparison.OrdinalIgnoreCase) ||
    text.StartsWith("Trả đoàn", StringComparison.OrdinalIgnoreCase) ||
    text.Contains("điểm đón ban đầu", StringComparison.OrdinalIgnoreCase) ||
    text.StartsWith("Khởi hành về", StringComparison.OrdinalIgnoreCase) ||
    text.StartsWith("Di chuyển về", StringComparison.OrdinalIgnoreCase) ||
    text.StartsWith("Lên xe khởi hành về", StringComparison.OrdinalIgnoreCase);

static bool IsOldStart((TimeSpan At, string Text) line) =>
    line.Text.StartsWith("Đón đoàn", StringComparison.OrdinalIgnoreCase) ||
    line.Text.StartsWith("Tập trung", StringComparison.OrdinalIgnoreCase) ||
    line.Text.StartsWith("Khởi hành", StringComparison.OrdinalIgnoreCase) ||
    (line.At < new TimeSpan(9, 0, 0) && line.Text.StartsWith("Đến ", StringComparison.OrdinalIgnoreCase));

static List<(TimeSpan At, string Text)> Parse(string? description)
{
    var result = new List<(TimeSpan, string)>();
    foreach (var line in (description ?? "").Split('\n'))
    {
        var match = Regex.Match(line.Trim(), @"^(\d{2}:\d{2})\s*[—–-]\s*(.+)$");
        if (match.Success && TimeSpan.TryParseExact(match.Groups[1].Value, @"hh\:mm", null, out var time))
            result.Add((time, match.Groups[2].Value.Trim()));
    }
    return result;
}

static Route RouteFor(Tour tour)
{
    var destination = tour.Destination ?? "";
    const string hanoi = "Hà Nội";
    const string hcm = "TP. Hồ Chí Minh";
    if (tour.Id is >= 75 and <= 77) return Route.LocalRoute(hanoi);
    if (tour.Id is >= 96 and <= 98) return Route.LocalRoute(hcm);
    if (destination.Contains("Quảng Ninh"))
        return new(hanoi, "Hà Nội", "Nhà hát Lớn Hà Nội", "Hạ Long, Quảng Ninh", "Xe du lịch", "14:30",
            ["05:00|Tập trung tại Nhà hát Lớn Hà Nội; điểm danh và lên xe.",
             "05:30|Khởi hành đi Hạ Long bằng xe du lịch.",
             "07:00|Dừng nghỉ và ăn sáng dọc đường.",
             "08:30|Đến Hạ Long, bắt đầu chương trình tham quan."],
            ["14:30|Tập trung lên xe, khởi hành từ Hạ Long về Hà Nội.",
             "18:00|Dự kiến đến Nhà hát Lớn Hà Nội, kết thúc tour."]);
    if (destination.Contains("Lào Cai") || destination.Contains("Sa Pa"))
        return new(hanoi, "Hà Nội", "Bến xe Mỹ Đình", "Sa Pa, Lào Cai", "Xe giường nằm", "14:30",
            ["00:00|Tập trung tại Bến xe Mỹ Đình, Hà Nội; điểm danh và lên xe.",
             "00:30|Khởi hành đi Sa Pa bằng xe giường nằm, dừng nghỉ dọc đường.",
             "07:00|Đến Sa Pa, gửi hành lý và ăn sáng trước khi tham quan."],
            ["14:30|Tập trung lên xe, khởi hành từ Sa Pa về Hà Nội.",
             "20:30|Dự kiến đến Bến xe Mỹ Đình, Hà Nội, kết thúc tour."]);
    if (destination.Contains("Huế") || destination.Contains("Đà Nẵng") || tour.Id == 101)
    {
        var place = tour.Id == 101 ? "Phú Quốc" : destination.Contains("Huế") ? "Huế" : "Đà Nẵng";
        var airport = place == "Huế" ? "Phú Bài" : place == "Đà Nẵng" ? "Đà Nẵng" : "Phú Quốc";
        return new(hcm, "TP.HCM", "sân bay Tân Sơn Nhất", place, "Máy bay", "14:30",
            ["04:30|Tập trung tại sân bay Tân Sơn Nhất, TP.HCM; điểm danh và làm thủ tục.",
             $"06:30|Dự kiến bay từ TP.HCM đến {place} theo chuyến đã xác nhận.",
             $"08:00|Đến sân bay {airport}; di chuyển vào trung tâm và ăn sáng.",
             $"08:45|Bắt đầu chương trình tham quan tại {place}."],
            [$"14:30|Từ {place} di chuyển ra sân bay {airport}, làm thủ tục về TP.HCM.",
             "17:00|Dự kiến cất cánh về sân bay Tân Sơn Nhất theo chuyến đã xác nhận.",
             "18:30|Dự kiến đến sân bay Tân Sơn Nhất, TP. Hồ Chí Minh, kết thúc tour."]);
    }
    if (destination.Contains("Khánh Hòa")) return OvernightBus("Nha Trang, Khánh Hòa", "Bến xe Miền Đông mới", "00:00", "00:30", "07:30", "14:30", "22:00");
    if (destination.Contains("Lâm Đồng") || destination.Contains("Đà Lạt")) return OvernightBus("Đà Lạt, Lâm Đồng", "Bến xe Miền Đông mới", "00:00", "00:30", "07:30", "14:30", "22:00");
    if (destination.Contains("An Giang")) return OvernightBus("Châu Đốc, An Giang", "Bến xe Miền Tây", "01:00", "01:30", "07:30", "14:30", "20:30");
    if (destination.Contains("Cà Mau")) return OvernightBus("Cà Mau", "Bến xe Miền Tây", "00:00", "00:30", "07:30", "14:30", "22:30");
    if (destination.Contains("Cần Thơ")) return RoadTrip("Cần Thơ", "Bến xe Miền Tây", "04:30", "05:00", "08:00", "15:00", "18:30");
    if (destination.Contains("Đồng Tháp")) return RoadTrip("Đồng Tháp", "Bến xe Miền Tây", "04:30", "05:00", "08:30", "15:00", "19:00");
    if (destination.Contains("Vĩnh Long")) return RoadTrip("Vĩnh Long", "Bến xe Miền Tây", "04:30", "05:00", "08:00", "15:00", "18:00");
    throw new InvalidOperationException($"No regional route for tour {tour.Id}: {destination}");
}

static Route OvernightBus(string place, string meeting, string gather, string leave, string arrive, string returnLeave, string returnArrive) =>
    new("TP. Hồ Chí Minh", "TP.HCM", meeting, place, "Xe giường nằm", returnLeave,
        [$"{gather}|Tập trung tại {meeting}, TP.HCM; điểm danh và lên xe.",
         $"{leave}|Khởi hành đi {place} bằng xe giường nằm, dừng nghỉ dọc đường.",
         $"{arrive}|Đến {place}, gửi hành lý và ăn sáng trước khi tham quan."],
        [$"{returnLeave}|Tập trung lên xe, khởi hành từ {place} về TP.HCM; dừng nghỉ dọc đường.",
         $"{returnArrive}|Dự kiến đến {meeting}, TP. Hồ Chí Minh, kết thúc tour."]);

static Route RoadTrip(string place, string meeting, string gather, string leave, string arrive, string returnLeave, string returnArrive) =>
    new("TP. Hồ Chí Minh", "TP.HCM", meeting, place, "Xe du lịch", returnLeave,
        [$"{gather}|Tập trung tại {meeting}, TP.HCM; điểm danh và lên xe.",
         $"{leave}|Khởi hành đi {place} bằng xe du lịch; ăn sáng và dừng nghỉ dọc đường.",
         $"{arrive}|Đến {place}, bắt đầu chương trình tham quan."],
        [$"{returnLeave}|Tập trung lên xe, khởi hành từ {place} về TP.HCM.",
         $"{returnArrive}|Dự kiến đến {meeting}, TP. Hồ Chí Minh, kết thúc tour."]);

sealed record Route(string Hub, string HubShort, string Meeting, string Place, string Mode, TimeSpan ReturnStart,
    (TimeSpan At, string Text)[] Outbound, (TimeSpan At, string Text)[] Inbound, bool Local = false)
{
    public Route(string hub, string hubShort, string meeting, string place, string mode, string returnStart,
        string[] outbound, string[] inbound)
        : this(hub, hubShort, meeting, place, mode, TimeSpan.Parse(returnStart),
            outbound.Select(ParseEvent).ToArray(), inbound.Select(ParseEvent).ToArray()) { }

    public static Route LocalRoute(string hub) => new(hub, hub == "Hà Nội" ? hub : "TP.HCM", hub,
        hub, "Nội thành", TimeSpan.Zero, [], [], true);

    private static (TimeSpan At, string Text) ParseEvent(string value)
    {
        var parts = value.Split('|', 2);
        return (TimeSpan.Parse(parts[0]), parts[1]);
    }
}
