using System.Globalization;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using TripOps.Data;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Tours;

// Explicitly local maintenance command. Run without --apply to inspect the proposed changes.
var apply = args.Contains("--apply", StringComparer.OrdinalIgnoreCase);
var options = new DbContextOptionsBuilder<TripOpsDbContext>()
    .UseSqlServer("Server=localhost;Database=TripOps;Integrated Security=True;TrustServerCertificate=True;")
    .Options;
await using var db = new TripOpsDbContext(options);
await db.Database.OpenConnectionAsync();
await using (var check = db.Database.GetDbConnection().CreateCommand())
{
    check.CommandText = "SELECT @@SERVERNAME, DB_NAME()";
    await using var reader = await check.ExecuteReaderAsync();
    await reader.ReadAsync();
    var server = reader.GetString(0);
    var database = reader.GetString(1);
    if (!server.Equals("DESKTOP-LTR74PC", StringComparison.OrdinalIgnoreCase) || database != "TripOps")
        throw new InvalidOperationException($"Refusing non-local database: {server}/{database}");
    Console.WriteLine($"Database: {server}/{database}");
}

var json = new JsonSerializerOptions(JsonSerializerDefaults.Web);
var tours = await db.Tours.Include(t => t.Timelines).ThenInclude(d => d.Attractions)
    .Include(t => t.Timelines).ThenInclude(d => d.Meals)
    .Where(t => t.Visibility == TourVisibility.Public && t.Status == TourStatus.Completed)
    .OrderBy(t => t.Id).ToListAsync();
var suppliers = await db.AgencySuppliers.AsNoTracking()
    .Where(s => s.SupplierType == AgencySupplier.Restaurant && s.Status == AgencySupplier.Active)
    .ToListAsync();
var services = await db.Services.AsNoTracking()
    .Where(s => s.Category == ServiceCategory.Fnb && s.Status == ServiceStatus.Approved && !s.IsPaused)
    .ToListAsync();
var admin = await db.Users.SingleAsync(u => u.Email == "admin@tripops.online" && u.Role == UserRole.Admin);
var request = await db.TourDesignRequests.SingleAsync(r => r.Id == 60);
var bookings = await db.Bookings.Where(b => new[] { 268, 269, 270, 271 }.Contains(b.Id)).OrderBy(b => b.Id).ToListAsync();
if (tours.Count != 41 || bookings.Count != 4 || request.CustomerId is null ||
    bookings.Any(b => b.CustomerId != request.CustomerId))
    throw new InvalidOperationException("Unexpected tour or booking set; aborting.");
if (args.Contains("--verify-only", StringComparer.OrdinalIgnoreCase))
{
    if (request.Status != CustomRequestStatus.Cancelled ||
        bookings.Any(b => b.Status != BookingStatus.Cancelled) ||
        bookings.Single(b => b.Id == 271).PaymentStatus != PaymentStatus.Refunded ||
        new PasswordHasher<User>().VerifyHashedPassword(admin, admin.PasswordHash ?? "", "admin") == PasswordVerificationResult.Failed)
        throw new InvalidOperationException("Account/request/booking verification failed.");
    var dayCount = 0;
    var slotCount = 0;
    foreach (var tour in tours)
    {
        var config = JsonSerializer.Deserialize<TourConfiguration>(tour.ConfigurationData ?? "", json)
            ?? throw new InvalidOperationException($"Missing tour configuration: {tour.Id}");
        if (config.BasePrice != tour.BasePrice || config.Timelines?.Length != config.DurationDays)
            throw new InvalidOperationException($"Tour price/day mismatch: {tour.Id}");
        foreach (var day in config.Timelines)
        {
            var rows = tour.Timelines.Single(d => d.DayNumber == day.DayNumber);
            if (day.Description is null || !day.Description.Contains("07:00") && !day.Description.Contains("00:00") ||
                day.Description != rows.Description || day.Meals is null ||
                day.Meals.Length != rows.Meals.Count)
                throw new InvalidOperationException($"Timeline mismatch: {tour.Id}/{day.DayNumber}");
            foreach (var type in new[] { "lunch", "dinner" })
            {
                var configMeals = day.Meals.Where(m => m.MealType == type).ToArray();
                if (type == "dinner" && day.DayNumber == config.DurationDays)
                {
                    if (configMeals.Length != 0) throw new InvalidOperationException($"Final-day dinner: {tour.Id}");
                    continue;
                }
                if (configMeals.Length != 3 || configMeals.Count(m => m.IsDefault) != 1 ||
                    rows.Meals.Count(m => m.MealType == type) != 3)
                    throw new InvalidOperationException($"Meal choices mismatch: {tour.Id}/{day.DayNumber}/{type}");
                slotCount++;
            }
            dayCount++;
        }
    }
    Console.WriteLine($"Verified: 41 tours, {dayCount} days, {slotCount} meal slots with 3 options each; admin hash and 5 cancellation statuses valid.");
    return;
}

var changes = new List<(Tour Tour, TourConfiguration Configuration)>();
var optionCount = 0;
var mealSlotCount = 0;
foreach (var tour in tours)
{
    var configuration = JsonSerializer.Deserialize<TourConfiguration>(tour.ConfigurationData ?? "", json)
        ?? throw new InvalidOperationException($"Tour {tour.Id} has no configuration");
    var province = Province(tour);
    var pool = suppliers.Where(s => s.AgencyId == tour.AgencyId)
        .Select(s => new Restaurant(s.Name, s.ReferencePrice ?? 100_000, null, s.Id,
            "AGENCY_SUPPLIER", new SupplierSnapshotInput(s.Address, s.Area, s.ContactName, s.ContactPhone, s.ReferencePrice, s.Conditions)))
        .Concat(services.Where(s => s.Province.Equals(province, StringComparison.OrdinalIgnoreCase))
            .Select(s => new Restaurant(s.Name, s.PriceFrom ?? s.Price, s.Id, null, "PLATFORM_PARTNER", null)))
        .Where(s => tour.Id != 101 || s.Name.Contains("Phú Quốc", StringComparison.OrdinalIgnoreCase))
        .Where(s => tour.Id == 101 || !s.Name.Contains("Phú Quốc", StringComparison.OrdinalIgnoreCase))
        .Where(s => province != "Lâm Đồng" || !s.Name.Contains("MŨI NÉ", StringComparison.OrdinalIgnoreCase))
        .DistinctBy(s => s.Name, StringComparer.OrdinalIgnoreCase).ToList();
    if (pool.Count < 3) throw new InvalidOperationException($"Too few restaurants for tour {tour.Id}");
    var days = (configuration.Timelines ?? []).OrderBy(d => d.DayNumber).ToArray();
    if (days.Length != configuration.DurationDays) throw new InvalidOperationException($"Tour {tour.Id} day mismatch");

    // The existing tour base prices are deliberately small. Scale restaurant reference
    // differences into that same per-person price model while preserving relative prices.
    var baseline = days.Sum(d => new[] { "lunch", "dinner" }
        .Where(type => type == "lunch" || d.DayNumber < days.Length)
        .Select(type => (d.Meals ?? []).FirstOrDefault(m => m.MealType == type && m.IsDefault))
        .Where(m => m is not null)
        .Sum(m => ReferencePrice(m!, pool)));
    var expectedSlots = days.Length * 2 - 1;
    var configuredSlots = days.Sum(d => (d.Meals ?? []).Count(m => m.IsDefault && (m.MealType == "lunch" || m.MealType == "dinner")));
    baseline += 100_000 * Math.Max(0, expectedSlots - configuredSlots);
    if (baseline <= 0) baseline = 100_000 * expectedSlots;
    var factor = configuration.BasePrice / baseline;

    var revisedDays = new List<TimelineInput>();
    foreach (var day in days)
    {
        var dayMeals = new List<MealInput>();
        foreach (var mealType in new[] { "lunch", "dinner" })
        {
            if (mealType == "dinner" && day.DayNumber == days.Length) continue;
            var existing = (day.Meals ?? []).Where(m => m.MealType == mealType).ToArray();
            var primary = existing.FirstOrDefault(m => m.IsDefault) ?? existing.FirstOrDefault();
            if (primary is null)
            {
                var usedDefaults = days.SelectMany(d => d.Meals ?? []).Where(m => m.IsDefault)
                    .Select(m => m.RestaurantName).ToHashSet(StringComparer.OrdinalIgnoreCase);
                var candidate = pool.OrderBy(p => p.Price).First(p => !usedDefaults.Contains(p.Name));
                primary = ToMeal(candidate, mealType, true, 0, Time(mealType), tour.AgencyId,
                    $"Bữa {(mealType == "lunch" ? "trưa" : "tối")} tại {candidate.Name}.");
            }
            primary = primary with { IsDefault = true, PriceDifference = 0, Time = Time(mealType),
                Id = primary.Id ?? $"refresh-{tour.Id}-{day.DayNumber}-{mealType}-0" };
            var primaryPrice = ReferencePrice(primary, pool);
            var selected = new List<MealInput> { primary };
            var candidates = pool.Where(p => !p.Name.Equals(primary.RestaurantName, StringComparison.OrdinalIgnoreCase))
                .OrderBy(p => Math.Abs(p.Price - primaryPrice))
                .ThenBy(p => p.Name).ToList();
            // Rotate nearby restaurants across days; mix directory and provider when available.
            var providerCandidate = candidates.Where(p => p.Source != primary.SupplierSource)
                .Skip((day.DayNumber - 1) % Math.Max(1, candidates.Count(p => p.Source != primary.SupplierSource)))
                .FirstOrDefault() ?? candidates[0];
            var secondCandidate = candidates.Where(p => !p.Name.Equals(providerCandidate.Name, StringComparison.OrdinalIgnoreCase))
                .Skip((tour.Id + day.DayNumber + (mealType == "dinner" ? 1 : 0)) % 3).FirstOrDefault()
                ?? candidates.First(p => !p.Name.Equals(providerCandidate.Name, StringComparison.OrdinalIgnoreCase));
            foreach (var candidate in new[] { providerCandidate, secondCandidate })
            {
                var old = existing.FirstOrDefault(m => m.RestaurantName.Equals(candidate.Name, StringComparison.OrdinalIgnoreCase));
                var rawDifference = (candidate.Price - primaryPrice) * factor;
                var difference = Math.Round(rawDifference / 1000m, 0, MidpointRounding.AwayFromZero) * 1000m;
                if (difference == 0 && candidate.Price != primaryPrice)
                    difference = candidate.Price > primaryPrice ? 1000m : -1000m;
                selected.Add(ToMeal(candidate, mealType, false, difference, Time(mealType), tour.AgencyId,
                    old?.Description ?? $"Lựa chọn {(mealType == "lunch" ? "bữa trưa" : "bữa tối")} tại {candidate.Name}.")
                    with { Id = old?.Id ?? $"refresh-{tour.Id}-{day.DayNumber}-{mealType}-{selected.Count}" });
            }
            if (selected.Select(m => m.RestaurantName).Distinct(StringComparer.OrdinalIgnoreCase).Count() != 3)
                throw new InvalidOperationException($"Duplicate restaurant: {tour.Id}/{day.DayNumber}/{mealType}");
            dayMeals.AddRange(selected);
            mealSlotCount++;
            optionCount += selected.Count;
        }
        var activities = (day.Activities ?? []).ToArray();
        if (tour.Id == 116)
            activities = activities.Select(a => a with { EstimatedTime = a.Name.Contains("Khởi hành", StringComparison.OrdinalIgnoreCase) ? new TimeSpan(0, 30, 0) :
                a.Name.Contains("Dùng bữa", StringComparison.OrdinalIgnoreCase) ? new TimeSpan(7, 0, 0) :
                a.Name.Contains("Tới TP.HCM", StringComparison.OrdinalIgnoreCase) ? new TimeSpan(22, 0, 0) :
                a.Name.Contains("Hồ Xuân Hương", StringComparison.OrdinalIgnoreCase) ? new TimeSpan(9, 0, 0) : a.EstimatedTime }).ToArray();
        if (tour.Id == 101)
            activities = activities.Select(a => a with { Name = a.Name switch
            {
                "Đón đoàn tại Phú Quốc và dạo Dương Đông" => "Dạo trung tâm Dương Đông, Phú Quốc",
                "Trở về Dương Đông kết thúc tour" => "Trở về trung tâm Dương Đông",
                "Kết thúc tour tại An Giang" => "Kết thúc tour tại Phú Quốc, An Giang",
                _ => a.Name
            } }).ToArray();
        var revisedDay = day with { Activities = activities, Meals = dayMeals.ToArray() };
        revisedDay = revisedDay with { Description = DescribeDay(tour, revisedDay, days.Length) };
        if (revisedDay.Description?.Length > 10000) throw new InvalidOperationException($"Description too long: {tour.Id}");
        revisedDays.Add(revisedDay);
    }
    var departure = tour.Id == 114 ? "TP. Hồ Chí Minh" :
        tour.Id == 101 ? "Phú Quốc, An Giang" : configuration.DepartureLocation;
    var revised = configuration with { Timelines = revisedDays.ToArray(), DepartureLocation = departure };
    var cheapestTotal = revised.BasePrice + revisedDays.Sum(d =>
        d.Meals!.GroupBy(m => m.MealType).Sum(g => g.Min(m => m.PriceDifference)));
    if (cheapestTotal < 0) throw new InvalidOperationException($"Negative selectable tour price: {tour.Id}");
    changes.Add((tour, revised));
    Console.WriteLine($"{tour.Id}: {tour.Name} | {revisedDays.Count} days | {revisedDays.Sum(d => d.Meals!.Length)} meal options");
}
Console.WriteLine($"Prepared {changes.Count} tours, {mealSlotCount} lunch/dinner slots, {optionCount} selectable options.");
Console.WriteLine("Request #60 -> Cancelled; bookings #268–271 -> Cancelled; admin password -> updated.");
if (args.Contains("--sample", StringComparer.OrdinalIgnoreCase))
    foreach (var sample in changes.Where(c => c.Tour.Id is 75 or 101 or 114 or 116))
    {
        Console.WriteLine($"\n=== TOUR {sample.Tour.Id}: {sample.Tour.Name} ===");
        foreach (var day in sample.Configuration.Timelines!)
        {
            Console.WriteLine($"Ngày {day.DayNumber}: {day.Title}\n{day.Description}");
            foreach (var mealGroup in day.Meals!.GroupBy(m => m.MealType))
                Console.WriteLine($"{mealGroup.Key}: {string.Join(" | ", mealGroup.Select(m => $"{m.RestaurantName} ({m.PriceDifference:+0;-0;0})"))}");
        }
    }
if (!apply) { Console.WriteLine("Dry run only. Pass --apply to commit."); return; }

await using var transaction = await db.Database.BeginTransactionAsync();
var now = DateTime.UtcNow;
request.Status = CustomRequestStatus.Cancelled;
request.ClosedAt ??= now;
request.CloseReason ??= "Hủy theo yêu cầu của khách hàng";
request.UpdatedAt = now;
foreach (var booking in bookings)
{
    booking.Status = BookingStatus.Cancelled;
    booking.CancelledAt ??= now;
    booking.CancelReason ??= "Hủy theo yêu cầu của khách hàng";
    booking.UpdatedAt = now;
}
admin.PasswordHash = new PasswordHasher<User>().HashPassword(admin, "admin");
admin.PasswordChangedAt = now;
admin.UpdatedAt = now;
foreach (var (tour, configuration) in changes)
{
    tour.ConfigurationData = JsonSerializer.Serialize(configuration, json);
    tour.DepartureLocation = configuration.DepartureLocation;
    tour.UpdatedAt = now;
    foreach (var revisedDay in configuration.Timelines!)
    {
        var entity = tour.Timelines.Single(d => d.DayNumber == revisedDay.DayNumber);
        entity.Description = revisedDay.Description;
        db.TourMeals.RemoveRange(entity.Meals.ToArray());
        foreach (var meal in revisedDay.Meals!)
            db.TourMeals.Add(new TourMeal
            {
                TourTimelineId = entity.Id, AgencyId = tour.AgencyId, MealType = meal.MealType,
                RestaurantName = meal.RestaurantName, Description = meal.Description,
                IsDefault = meal.IsDefault, PriceDifference = meal.PriceDifference,
                ServiceId = meal.ServiceId, AgencySupplierId = meal.AgencySupplierId,
                SupplierSource = meal.SupplierSource,
                SupplierSnapshot = meal.Supplier is null ? null : JsonSerializer.Serialize(meal.Supplier, json),
                Time = new DateTime(2000, 1, 1).Add(meal.Time ?? Time(meal.MealType)),
                CreatedAt = now, UpdatedAt = now
            });
        if (tour.Id == 116)
            foreach (var activity in revisedDay.Activities ?? [])
            {
                var location = entity.Attractions.FirstOrDefault(a => a.Name == activity.Name);
                if (location is not null && activity.EstimatedTime is not null)
                    location.Time = new DateTime(2000, 1, 1).Add(activity.EstimatedTime.Value);
            }
        if (tour.Id == 101)
            foreach (var activity in revisedDay.Activities ?? [])
            {
                var location = entity.Attractions.FirstOrDefault(a =>
                    a.Time?.TimeOfDay == activity.EstimatedTime && a.Name != activity.Name);
                if (location is not null) location.Name = activity.Name;
            }
    }
}
await db.SaveChangesAsync();
await transaction.CommitAsync();
Console.WriteLine("Committed to localhost/TripOps.");

static string Province(Tour tour) => tour.Destination switch
{
    var x when x?.Contains("Lâm Đồng") == true || x?.Contains("Đà Lạt") == true => "Lâm Đồng",
    var x when x?.Contains("Lào Cai") == true || x?.Contains("Sa Pa") == true => "Lào Cai",
    var x when x?.Contains("Chí Minh") == true => "TP. Hồ Chí Minh",
    _ => tour.Destination ?? ""
};

static TimeSpan Time(string mealType) => mealType == "dinner" ? new TimeSpan(18, 30, 0) : new TimeSpan(12, 0, 0);

static decimal ReferencePrice(MealInput meal, List<Restaurant> pool) =>
    pool.FirstOrDefault(p => (meal.ServiceId is not null && p.ServiceId == meal.ServiceId) ||
        (meal.AgencySupplierId is not null && p.SupplierId == meal.AgencySupplierId) ||
        p.Name.Equals(meal.RestaurantName, StringComparison.OrdinalIgnoreCase))?.Price
    ?? meal.Supplier?.ReferencePrice ?? 100_000;

static MealInput ToMeal(Restaurant option, string type, bool isDefault, decimal difference,
    TimeSpan time, string agencyId, string description) => new(type, option.Name, description,
    isDefault, difference, option.ServiceId, time, option.Source, option.SupplierId, option.Supplier,
    null, agencyId);

static string DescribeDay(Tour tour, TimelineInput day, int totalDays)
{
    var place = tour.Id == 101 ? "Phú Quốc, An Giang" : tour.Destination ?? "địa phương";
    var departure = tour.Id == 101 ? "Phú Quốc, An Giang" : tour.DepartureLocation ?? place;
    var fromHcm = tour.Id is 114 or 116;
    var final = day.DayNumber == totalDays;
    var lines = new List<(TimeSpan At, string Text)>();
    void Add(int h, int m, string text) => lines.Add((new TimeSpan(h, m, 0), text));
    if (day.DayNumber == 1 && fromHcm)
    {
        Add(0, 0, "Tập trung tại Bến xe Miền Đông mới, TP.HCM; điểm danh và lên xe.");
        Add(0, 30, "Khởi hành đi Đà Lạt bằng xe giường nằm; dừng nghỉ dọc đường.");
        Add(7, 30, "Đến Đà Lạt, gửi hành lý tại nơi lưu trú và ăn sáng.");
    }
    else if (day.DayNumber == 1)
    {
        Add(7, 0, $"Tập trung tại điểm hẹn trung tâm {departure}; điểm danh và gặp hướng dẫn viên.");
        Add(7, 30, $"Khởi hành theo hành trình {day.Title}; ăn sáng và di chuyển đến điểm tham quan đầu tiên.");
    }
    else
    {
        Add(7, 0, "Ăn sáng tại nơi lưu trú, chuẩn bị hành lý và lịch trình trong ngày.");
        Add(8, 0, final ? "Trả phòng, đưa hành lý lên xe và khởi hành tham quan." : "Rời nơi lưu trú, bắt đầu tham quan theo lịch trình.");
    }
    foreach (var activity in day.Activities ?? [])
    {
        if (activity.EstimatedTime is not { } at) continue;
        if (fromHcm && (activity.Name.Contains("Khởi hành", StringComparison.OrdinalIgnoreCase) ||
            activity.Name.Contains("Dùng bữa", StringComparison.OrdinalIgnoreCase) ||
            activity.Name.Contains("Tới TP.HCM", StringComparison.OrdinalIgnoreCase))) continue;
        if (activity.Name.Contains("ăn sáng", StringComparison.OrdinalIgnoreCase) ||
            activity.Name.Contains("trả phòng", StringComparison.OrdinalIgnoreCase) ||
            activity.Name.Contains("tập trung", StringComparison.OrdinalIgnoreCase) ||
            activity.Name.Contains("đón đoàn", StringComparison.OrdinalIgnoreCase)) continue;
        if (final && activity.Name.Contains("kết thúc", StringComparison.OrdinalIgnoreCase) &&
            (day.Activities ?? []).Any(other => other.EstimatedTime > activity.EstimatedTime &&
                other.Name.Contains("kết thúc", StringComparison.OrdinalIgnoreCase))) continue;
        if (at < new TimeSpan(7, 30, 0) && !fromHcm) continue;
        Add(at.Hours, at.Minutes, activity.Name.TrimEnd('.'));
    }
    foreach (var type in new[] { "lunch", "dinner" })
    {
        var meal = (day.Meals ?? []).FirstOrDefault(m => m.MealType == type && m.IsDefault);
        if (meal is null) continue;
        var at = meal.Time ?? Time(type);
        Add(at.Hours, at.Minutes, $"Ăn {(type == "lunch" ? "trưa" : "tối")} tại nhà hàng đã chọn (mặc định: {meal.RestaurantName}; có thể đổi nhà hàng bên dưới).");
    }
    if (day.DayNumber == 1)
    {
        Add(13, 30, "Nghỉ ngơi sau bữa trưa.");
        if (tour.Id == 116) Add(10, 30, "Tham quan quảng trường Lâm Viên, chụp ảnh và dạo trung tâm Đà Lạt.");
        if (!(day.Activities ?? []).Any(a => a.Name.Contains("nhận phòng", StringComparison.OrdinalIgnoreCase) || a.Name.Contains("Check-in", StringComparison.OrdinalIgnoreCase)))
            Add(fromHcm ? 14 : 16, fromHcm ? 0 : 30, "Nhận phòng tại khách sạn đã chọn, nghỉ ngơi.");
    }
    else if (!final) Add(13, 30, "Nghỉ ngơi và chuẩn bị cho buổi chiều.");
    if (!final)
    {
        var evening = place.Contains("Hà Nội") ? "phố cổ và Hồ Gươm" :
            place.Contains("Quảng Ninh") ? "khu Bãi Cháy" : place.Contains("Sa Pa") ? "thị trấn Sa Pa" :
            place.Contains("Huế") ? "bờ sông Hương" : place.Contains("Đà Nẵng") ? "bờ sông Hàn" :
            place.Contains("Khánh Hòa") ? "bờ biển Nha Trang" : place.Contains("Đà Lạt") || place.Contains("Lâm Đồng") ? "chợ đêm Đà Lạt" :
            place.Contains("Chí Minh") ? "phố đi bộ Nguyễn Huệ" : place.Contains("Cần Thơ") ? "bến Ninh Kiều" :
            place.Contains("An Giang") && tour.Name?.Contains("Phú Quốc") == true ? "chợ đêm Phú Quốc" :
            $"trung tâm {place}";
        Add(19, 30, $"Tự do dạo {evening}, trải nghiệm ẩm thực địa phương và mua sắm.");
        Add(21, 0, "Về khách sạn, nghỉ đêm.");
    }
    else if (fromHcm)
    {
        Add(13, 15, "Nghỉ ngơi và mua đặc sản Đà Lạt.");
        Add(14, 30, "Lên xe khởi hành về TP.HCM; dừng nghỉ dọc đường.");
        Add(22, 0, "Dự kiến đến Bến xe Miền Đông mới, TP.HCM; kết thúc tour (có thể trễ do giao thông).");
    }
    else
    {
        Add(13, 30, "Nghỉ ngơi, mua đặc sản địa phương và tập trung lên xe.");
        var existingEnd = (day.Activities ?? []).Where(a => a.Name.Contains("kết thúc", StringComparison.OrdinalIgnoreCase))
            .Select(a => a.EstimatedTime).Where(t => t is not null).Max();
        if (existingEnd is null)
        {
            Add(15, 0, $"Khởi hành về điểm đón ban đầu tại {departure}.");
            Add(17, 0, "Dự kiến đến điểm đón, chia tay đoàn và kết thúc tour.");
        }
        else if (existingEnd.Value >= new TimeSpan(16, 0, 0))
            Add(15, 0, $"Di chuyển về điểm đón ban đầu tại {departure}.");
    }
    return string.Join("\n", lines.OrderBy(x => x.At).ThenBy(x => x.Text)
        .DistinctBy(x => (x.At, x.Text))
        .Select(x => $"{x.At:hh\\:mm} — {x.Text}"));
}

sealed record Restaurant(string Name, decimal Price, int? ServiceId, int? SupplierId,
    string Source, SupplierSnapshotInput? Supplier);
