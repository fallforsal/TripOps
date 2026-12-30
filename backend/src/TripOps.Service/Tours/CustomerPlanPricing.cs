using System.ComponentModel.DataAnnotations;

namespace TripOps.Service.Tours;

/// <summary>Khách nhờ AI lên phương án: điểm đến, số ngày, số khách, ngân sách mỗi khách (bắt buộc) và mong muốn.</summary>
public sealed record CustomerPlanRequest(
    [Required, StringLength(255)] string Destination,
    [Range(1, 14)] int DurationDays,
    [Range(1, 1000)] int GroupSize,
    [Range(typeof(decimal), "1", "9999999999", ParseLimitsInInvariantCulture = true, ConvertValueInInvariantCulture = true)] decimal BudgetPerPerson,
    [StringLength(2000)] string? Style = null,
    [Range(2, 5)] int HotelStars = 3,
    bool KeepDays = false);

/// <summary>Tính lại giá sau khi khách đổi điểm tham quan hay hạng khách sạn. Không tự cắt bớt gì.</summary>
public sealed record CustomerPlanPriceRequest(
    [Required] TourConfiguration Plan,
    [Range(1, 1000)] int GroupSize,
    [Range(typeof(decimal), "100000", "9999999999", ParseLimitsInInvariantCulture = true, ConvertValueInInvariantCulture = true)] decimal BudgetPerPerson,
    [Range(2, 5)] int HotelStars = 3,
    [Range(typeof(decimal), "50000", "5000000", ParseLimitsInInvariantCulture = true, ConvertValueInInvariantCulture = true)] decimal? MealPerPerson = null);

/// <summary>Giá trọn gói mỗi khách, chia theo khoản. Total = các khoản + chi phí tổ chức.</summary>
public sealed record PlanBreakdown(decimal Hotel, decimal Meals, decimal Tickets, decimal Transport, decimal Insurance,
    decimal Organization, decimal Total, string Vehicle, decimal RoomPerNight, decimal MealPerPerson, int MealCount, int Nights);

/// <summary>
/// Phương án khách thấy: chỉ có điểm tham quan và lịch từng ngày. Khách sạn, ăn uống chỉ ghi tiêu chuẩn (hạng sao, giá trung bình),
/// không ghi tên nơi nào: công ty lữ hành được khách chọn sẽ tự chọn nhà cung cấp.
/// AffordableDays: chỉ có khi vượt ngân sách; số ngày nhiều nhất mà ngân sách thật sự đủ (null = không có số ngày nào đủ).
/// </summary>
public sealed record CustomerPlanDto(TourConfiguration Plan, int GroupSize, decimal BudgetPerPerson, int HotelStars,
    PlanBreakdown Breakdown, bool WithinBudget, string[] Adjustments, int? AffordableDays = null);

/// <summary>Mức giá chuẩn dùng để tính giá tham khảo trọn gói. Hướng dẫn viên là nhân viên Agency, nằm trong chi phí tổ chức.</summary>
public static class CustomerPlanRates
{
    public const decimal InsurancePerGuest = 30000m;
    public const decimal OrganizationPercent = 20m;
    public const decimal DefaultMealPerPerson = 150000m;
    /// <summary>Hai mức ăn tiết kiệm khi cần ép vừa ngân sách: nhà hàng bình dân, rồi cơm phần.</summary>
    public const decimal StandardMeal = 150000m;
    public const decimal EconomyMeal = 120000m;
    /// <summary>Các mức bữa ăn để nâng khi còn dư ngân sách: cơm phần, bình dân, nhà hàng ngon (hải sản), nhà hàng cao cấp.</summary>
    public static readonly decimal[] MealTiers = [120000m, 150000m, 250000m, 350000m];
    /// <summary>Phương án nên dùng ít nhất 90% ngân sách khách đưa ra.</summary>
    public const decimal TargetShare = 0.9m;
    public const int GuestsPerRoom = 2;

    /// <summary>Giá phòng/đêm khi trên TripOps chưa có khách sạn hạng đó ở điểm đến.</summary>
    public static decimal DefaultRoom(int stars) => stars switch { <= 2 => 500000m, 3 => 800000m, 4 => 1500000m, _ => 2500000m };

    /// <summary>Chọn xe theo số khách: 16 chỗ đến 12 khách, 29 chỗ đến 25 khách, 45 chỗ đến 40 khách, đông hơn thì thêm xe 45 chỗ.</summary>
    public static (string Name, decimal PerDay) Vehicle(int guests)
    {
        if (guests <= 12) return ("Xe 16 chỗ", 1500000m);
        if (guests <= 25) return ("Xe 29 chỗ", 2000000m);
        if (guests <= 40) return ("Xe 45 chỗ", 2500000m);
        var buses = (int)Math.Ceiling(guests / 40m);
        return ($"{buses} xe 45 chỗ", buses * 2500000m);
    }
}

public static class CustomerPlanPricing
{
    private static decimal Up(decimal value) => Math.Ceiling(value / 1000m) * 1000m;

    /// <summary>Giá phòng trung bình theo hạng sao từ khách sạn trên TripOps ở điểm đến; chưa có thì dùng mức chuẩn.</summary>
    public static IReadOnlyDictionary<int, decimal> RoomRates(IEnumerable<AiServiceCandidate> candidates)
    {
        var hotels = candidates.Where(c => c.Type == "hotel" && c.Source == TourService.PlatformSource && c.PriceFrom is > 0).ToList();
        return Enumerable.Range(2, 4).ToDictionary(stars => stars, stars =>
        {
            var prices = hotels.Where(h => (h.StarRating ?? 3) == stars).Select(h => h.PriceTo is > 0 && h.PriceTo >= h.PriceFrom ? (h.PriceFrom!.Value + h.PriceTo.Value) / 2 : h.PriceFrom!.Value).ToList();
            return prices.Count > 0 ? Median(prices) : CustomerPlanRates.DefaultRoom(stars);
        });
    }

    public static decimal MealRate(IEnumerable<AiServiceCandidate> candidates)
    {
        var prices = candidates.Where(c => c.Type == "restaurant" && c.Source == TourService.PlatformSource && c.PriceFrom is > 0)
            .Select(c => c.PriceTo is > 0 && c.PriceTo >= c.PriceFrom ? (c.PriceFrom!.Value + c.PriceTo.Value) / 2 : c.PriceFrom!.Value).ToList();
        return prices.Count > 0 ? Median(prices) : CustomerPlanRates.DefaultMealPerPerson;
    }

    /// <summary>Trung vị: vài nhà hàng hải sản đắt không kéo giá bữa ăn chuẩn lên.</summary>
    private static decimal Median(List<decimal> values)
    {
        values.Sort();
        var mid = values.Count / 2;
        return Math.Round(values.Count % 2 == 1 ? values[mid] : (values[mid - 1] + values[mid]) / 2, 0);
    }

    /// <summary>Bữa trưa mỗi ngày, bữa tối mọi ngày trừ ngày cuối (tour 1 ngày có cả trưa và tối). Bữa sáng đã gồm trong giá phòng.</summary>
    public static int MealCount(int days) => days <= 1 ? 2 : days + days - 1;

    public static decimal Tickets(TourConfiguration plan) =>
        (plan.Timelines ?? []).SelectMany(d => d.Activities ?? []).Where(a => a.TicketPriceKind == "estimated").Sum(a => a.TicketPricePerPerson ?? 0);

    public static PlanBreakdown Price(TourConfiguration plan, int guests, decimal roomPerNight, decimal mealPerPerson)
    {
        var days = Math.Max(1, plan.DurationDays);
        return Price(days, Math.Clamp(plan.DurationNights, 0, days), Tickets(plan), guests, roomPerNight, mealPerPerson);
    }

    private static PlanBreakdown Price(int days, int nights, decimal tickets, int guests, decimal roomPerNight, decimal mealPerPerson)
    {
        guests = Math.Max(1, guests);
        var hotel = nights * roomPerNight / Math.Min(guests, CustomerPlanRates.GuestsPerRoom);
        var meals = MealCount(days) * mealPerPerson;
        var (vehicle, perDay) = CustomerPlanRates.Vehicle(guests);
        var transport = perDay * days / guests;
        var insurance = CustomerPlanRates.InsurancePerGuest;
        var cost = hotel + meals + tickets + transport + insurance;
        var total = Up(cost * (1 + CustomerPlanRates.OrganizationPercent / 100m));
        hotel = Up(hotel); meals = Up(meals); tickets = Up(tickets); transport = Up(transport);
        // Phần chi phí tổ chức lấy phần còn lại để các khoản cộng lại đúng bằng tổng khách thấy.
        var organization = total - hotel - meals - tickets - transport - insurance;
        return new(hotel, meals, tickets, transport, insurance, organization, total, vehicle, roomPerNight, mealPerPerson, MealCount(days), nights);
    }

    /// <summary>Giá thấp nhất mỗi khách khi đi ngần ấy ngày: khách sạn 2 sao, cơm phần, không có điểm thu vé.</summary>
    public static decimal Lowest(int guests, int days, decimal? twoStarRoom = null) =>
        Price(days, days - 1, 0m, guests, twoStarRoom ?? CustomerPlanRates.DefaultRoom(2), CustomerPlanRates.EconomyMeal).Total;

    /// <summary>Số ngày nhiều nhất (ít hơn số ngày đang chọn) mà ngân sách đủ; null = không có số ngày nào đủ.</summary>
    public static int? AffordableDays(int guests, decimal budget, int days, decimal twoStarRoom)
    {
        for (var d = days - 1; d >= 1; d--)
            if (Lowest(guests, d, twoStarRoom) <= budget) return d;
        return null;
    }

    /// <summary>Ngân sách không đủ cả tour 1 ngày thì báo ngay mức cần có, không nhờ AI lên lộ trình; đủ thì trả null.</summary>
    public static string? BudgetProblem(int guests, decimal budget)
    {
        var lowest = Lowest(guests, 1);
        return budget >= lowest ? null
            : $"Ngân sách {TourReviewService.Vnd(budget)}/khách chưa đủ để đi tour. Đoàn {guests} khách đi 1 ngày cần ít nhất {TourReviewService.Vnd(lowest)}/khách, đi nhiều ngày hơn thì cao hơn. Vui lòng tăng ngân sách.";
    }

    /// <summary>
    /// Ép phương án vừa ngân sách, giữ nguyên số ngày: ăn nhà hàng bình dân (~150.000đ/bữa), hạ hạng khách sạn (tối thiểu 2 sao),
    /// ăn cơm phần (~120.000đ/bữa), rồi bỏ dần điểm có vé đắt nhất. Vẫn vượt thì Within = false.
    /// </summary>
    public static (TourConfiguration Plan, int Stars, decimal Meal, PlanBreakdown Breakdown, bool Within, List<string> Adjustments) Fit(
        TourConfiguration plan, int guests, decimal budget, int stars, IReadOnlyDictionary<int, decimal> rooms, decimal meal)
    {
        var adjustments = new List<string>();
        var price = Price(plan, guests, rooms[stars], meal);
        while (price.Total > budget)
        {
            if (meal > CustomerPlanRates.StandardMeal)
            {
                meal = CustomerPlanRates.StandardMeal;
                adjustments.Add($"Ăn nhà hàng bình dân (~{TourReviewService.Vnd(meal)}/bữa)");
            }
            else if (stars > 2)
            {
                stars--;
                adjustments.Add($"Khách sạn {stars} sao");
            }
            else if (meal > CustomerPlanRates.EconomyMeal)
            {
                meal = CustomerPlanRates.EconomyMeal;
                adjustments.RemoveAll(a => a.StartsWith("Ăn nhà hàng bình dân"));
                adjustments.Add($"Bữa ăn tiết kiệm (~{TourReviewService.Vnd(meal)}/bữa)");
            }
            else
            {
                var paid = (plan.Timelines ?? []).SelectMany(d => (d.Activities ?? []).Select(a => (Day: d.DayNumber, Activity: a)))
                    .Where(x => x.Activity.TicketPriceKind == "estimated" && x.Activity.TicketPricePerPerson > 0)
                    .OrderByDescending(x => x.Activity.TicketPricePerPerson).FirstOrDefault();
                if (paid.Activity is null) break;
                plan = RemoveActivity(plan, paid.Day, paid.Activity.Name);
                adjustments.Add($"Bỏ {paid.Activity.Name} (vé ~{TourReviewService.Vnd(paid.Activity.TicketPricePerPerson ?? 0)}/khách)");
            }
            price = Price(plan, guests, rooms[stars], meal);
        }
        return (plan, stars, meal, price, price.Total <= budget, adjustments);
    }

    /// <summary>
    /// Khách đưa ngân sách thì phương án phải loanh quanh mức đó: còn dư nhiều thì nâng dần bữa ăn, hạng khách sạn
    /// (mỗi bước chỉ nhận khi vẫn không vượt ngân sách) cho tới khi dùng được khoảng 90% ngân sách.
    /// </summary>
    public static (int Stars, decimal Meal, PlanBreakdown Breakdown, List<string> Adjustments) Fill(
        TourConfiguration plan, int guests, decimal budget, int stars, IReadOnlyDictionary<int, decimal> rooms, decimal meal, List<string> adjustments)
    {
        var price = Price(plan, guests, rooms[stars], meal);
        var changed = true;
        while (changed && price.Total < budget * CustomerPlanRates.TargetShare)
        {
            changed = false;
            var nextMeal = CustomerPlanRates.MealTiers.FirstOrDefault(m => m > meal);
            if (nextMeal > 0 && Price(plan, guests, rooms[stars], nextMeal) is { } withMeal && withMeal.Total <= budget)
            {
                meal = nextMeal; price = withMeal; changed = true;
                adjustments.RemoveAll(a => a.StartsWith("Ăn ") || a.StartsWith("Bữa "));
                adjustments.Add($"Bữa ăn nhà hàng {(meal >= 350000m ? "cao cấp" : meal >= 250000m ? "ngon, có hải sản" : "bình dân")} (~{TourReviewService.Vnd(meal)}/bữa)");
            }
            if (price.Total < budget * CustomerPlanRates.TargetShare && stars < 5 && Price(plan, guests, rooms[stars + 1], meal) is { } withRoom && withRoom.Total <= budget)
            {
                stars++; price = withRoom; changed = true;
                adjustments.RemoveAll(a => a.StartsWith("Khách sạn"));
                adjustments.Add($"Khách sạn {stars} sao");
            }
        }
        return (stars, meal, price, adjustments);
    }

    public static TourConfiguration RemoveActivity(TourConfiguration plan, int day, string name) => plan with
    {
        Timelines = (plan.Timelines ?? []).Select(d => d.DayNumber != day ? d : d with
        {
            Activities = (d.Activities ?? []).Where(a => a.Name != name).Select((a, i) => a with { OrderIndex = i }).ToArray()
        }).ToArray()
    };

    /// <summary>Bỏ khách sạn, nhà hàng cụ thể khỏi phương án khách xem: chỉ giữ điểm tham quan và lịch trình.</summary>
    public static TourConfiguration AttractionsOnly(TourConfiguration plan) => plan with
    {
        CoHosts = null, AgencyPricing = null,
        Timelines = (plan.Timelines ?? []).Select(d => d with { Meals = [], Accommodations = [], AgencyId = null,
            Activities = (d.Activities ?? []).Select(a => a with { AgencyId = null }).ToArray() }).ToArray()
    };
}
