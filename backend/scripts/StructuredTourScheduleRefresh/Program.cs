using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using TripOps.Data;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Tours;

// One-time local migration from description-only timetable lines into editable
// schedule events. Dry run by default; --apply commits after a verified backup.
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
    if (reader.GetString(0) != "DESKTOP-LTR74PC" || reader.GetString(1) != "TripOps")
        throw new InvalidOperationException("Only localhost/TripOps is allowed.");
}

var tours = await db.Tours.Include(t => t.Timelines).ThenInclude(d => d.Attractions)
    .Where(t => t.Visibility == TourVisibility.Public && t.Status == TourStatus.Completed)
    .OrderBy(t => t.Id).ToListAsync();
if (tours.Count != 41) throw new InvalidOperationException($"Expected 41 public tours, found {tours.Count}.");
var work = new List<(Tour Tour, TourConfiguration Config, int NewEvents, int RemovedActivities)>();
foreach (var tour in tours)
{
    var current = JsonSerializer.Deserialize<TourConfiguration>(tour.ConfigurationData ?? "", json)
        ?? throw new InvalidOperationException($"Missing configuration: {tour.Id}");
    if (current.Timelines is null || current.Timelines.Length != current.DurationDays)
        throw new InvalidOperationException($"Wrong duration: {tour.Id}");
    if (current.Timelines.Any(d => d.ScheduleEvents is { Length: > 0 }))
        throw new InvalidOperationException($"Tour {tour.Id} already has structured schedule events.");
    var eventCount = 0;
    var removedCount = 0;
    var days = current.Timelines.Select(day =>
    {
        var oldActivities = day.Activities ?? [];
        var removed = oldActivities.Where(a => IsOperationalActivity(a.Name)).ToArray();
        var attractions = oldActivities.Except(removed).ToArray();
        var events = new List<ScheduleEventInput>();
        var prose = new List<string>();
        foreach (var line in (day.Description ?? "").Split('\n'))
        {
            var trimmed = line.Trim();
            if (trimmed.Length == 0) continue;
            var match = Regex.Match(trimmed, @"^(\d{2}:\d{2})\s*[—–-]\s*(.+)$");
            if (!match.Success || !TimeSpan.TryParseExact(match.Groups[1].Value, @"hh\:mm", null, out var time))
            {
                prose.Add(trimmed);
                continue;
            }
            var text = match.Groups[2].Value.Trim();
            if (IsMealLine(text, time, day.Meals ?? [])) continue;
            if (attractions.Any(a => a.EstimatedTime == time &&
                (text.Contains(a.Name, StringComparison.OrdinalIgnoreCase) ||
                 a.Name.Contains(text, StringComparison.OrdinalIgnoreCase)))) continue;
            if (text.Length > 500) throw new InvalidOperationException($"Event too long: {tour.Id}/{day.DayNumber}");
            events.Add(new ScheduleEventInput(text, time,
                $"schedule-{tour.Id}-{day.DayNumber}-{events.Count + 1}", day.AgencyId ?? tour.AgencyId));
        }
        // Preserve an existing operational row even when its prose was missing.
        foreach (var activity in removed)
            if (activity.EstimatedTime is { } time && !events.Any(e => e.Time == time &&
                    (e.Text.Contains(activity.Name, StringComparison.OrdinalIgnoreCase) ||
                     activity.Name.Contains(e.Text, StringComparison.OrdinalIgnoreCase))))
                events.Add(new ScheduleEventInput(activity.Name, time,
                    $"schedule-{tour.Id}-{day.DayNumber}-{events.Count + 1}", activity.AgencyId ?? day.AgencyId ?? tour.AgencyId));
        events = events.Where(e =>
            !(day.DayNumber == 1 && e.Time < new TimeSpan(10, 0, 0) &&
              (e.Text.StartsWith("Tập trung", StringComparison.OrdinalIgnoreCase) ||
               e.Text.StartsWith("Đón đoàn", StringComparison.OrdinalIgnoreCase)) &&
              events.Any(earlier => earlier.Time < e.Time &&
                  earlier.Text.StartsWith("Khởi hành", StringComparison.OrdinalIgnoreCase))) &&
            !(e.Text.StartsWith("Về nơi lưu trú", StringComparison.OrdinalIgnoreCase) &&
              events.Any(earlier => earlier.Time <= e.Time && e.Time - earlier.Time <= TimeSpan.FromHours(1) &&
                  earlier.Text.StartsWith("Nhận phòng", StringComparison.OrdinalIgnoreCase))))
            .OrderBy(e => e.Time).ToList();
        if (events.Count == 0) throw new InvalidOperationException($"No events: {tour.Id}/{day.DayNumber}");
        if (events.Select(e => e.Id).Distinct().Count() != events.Count)
            throw new InvalidOperationException($"Duplicate event ID: {tour.Id}/{day.DayNumber}");
        eventCount += events.Count;
        removedCount += removed.Length;
        var relational = tour.Timelines.Single(t => t.DayNumber == day.DayNumber);
        if (relational.Attractions.Count != oldActivities.Length ||
            oldActivities.Any(activity => !relational.Attractions.Any(a =>
                a.Name == activity.Name && a.Time?.TimeOfDay == activity.EstimatedTime)))
            throw new InvalidOperationException($"Configuration and attraction rows differ: {tour.Id}/{day.DayNumber}");
        foreach (var activity in removed)
            if (!relational.Attractions.Any(a => a.Name == activity.Name && a.Time?.TimeOfDay == activity.EstimatedTime))
                throw new InvalidOperationException($"Relational activity missing: {tour.Id}/{day.DayNumber}/{activity.Name}");
        return day with
        {
            Description = prose.Count == 0 ? null : string.Join("\n", prose),
            Activities = attractions,
            ScheduleEvents = events.ToArray()
        };
    }).ToArray();
    if (days.SelectMany(d => d.Meals ?? []).Count() != current.Timelines.SelectMany(d => d.Meals ?? []).Count() ||
        days.SelectMany(d => d.Accommodations ?? []).Count() != current.Timelines.SelectMany(d => d.Accommodations ?? []).Count())
        throw new InvalidOperationException($"Meal or hotel count changed: {tour.Id}");
    work.Add((tour, current with { Timelines = days }, eventCount, removedCount));
    Console.WriteLine($"{tour.Id}: {eventCount} schedule events, {removedCount} operational locations removed");
}
Console.WriteLine($"Prepared {work.Count} tours; {work.Sum(x => x.NewEvents)} events; {work.Sum(x => x.RemovedActivities)} location rows to remove.");
foreach (var item in work.Where(w => w.Tour.Id is 75 or 93 or 114))
{
    Console.WriteLine($"Tour {item.Tour.Id}, day 1: {item.Config.Timelines![0].ScheduleEvents!.Length} events, {item.Config.Timelines[0].Activities!.Length} attractions");
    foreach (var e in item.Config.Timelines[0].ScheduleEvents!) Console.WriteLine($"  {e.Time.ToString(@"hh\:mm")} {e.Text}");
}
if (!apply) { Console.WriteLine("Dry run only. Use --apply after backup."); return; }

await using var transaction = await db.Database.BeginTransactionAsync();
foreach (var (tour, config, _, _) in work)
{
    tour.ConfigurationData = JsonSerializer.Serialize(config, json);
    tour.UpdatedAt = DateTime.UtcNow;
    foreach (var day in config.Timelines!)
    {
        var row = tour.Timelines.Single(t => t.DayNumber == day.DayNumber);
        row.Description = day.Description;
        var retained = (day.Activities ?? []).Select(a => (a.Name, a.EstimatedTime)).ToHashSet();
        foreach (var attraction in row.Attractions.Where(a => !retained.Contains((a.Name ?? "", a.Time?.TimeOfDay))).ToArray())
            db.TouristAttractions.Remove(attraction);
    }
}
await db.SaveChangesAsync();
await transaction.CommitAsync();
Console.WriteLine("Committed structured schedule events to localhost/TripOps.");

static bool IsMealLine(string text, TimeSpan time, MealInput[] meals) =>
    meals.Any(m => m.IsDefault && (m.Time ?? m.MealType switch
    {
        "breakfast" => new TimeSpan(7, 30, 0),
        "lunch" => new TimeSpan(12, 0, 0),
        _ => new TimeSpan(18, 30, 0)
    }) == time && (m.MealType switch
    {
        "breakfast" => text.StartsWith("Ăn sáng", StringComparison.OrdinalIgnoreCase),
        "lunch" => text.StartsWith("Ăn trưa", StringComparison.OrdinalIgnoreCase),
        _ => text.StartsWith("Ăn tối", StringComparison.OrdinalIgnoreCase)
    }));

static bool IsOperationalActivity(string name) =>
    Regex.IsMatch(name.Trim(), @"^(tập trung|đón đoàn|khởi hành|check-in|nhận phòng|trả phòng|ăn sáng|dùng bữa|về nơi lưu trú|về khách sạn|trả đoàn|kết thúc tour)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
