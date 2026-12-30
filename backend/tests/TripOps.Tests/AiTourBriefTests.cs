using System.Net.Http.Json;
using TripOps.Service.Ai;
using TripOps.Service.Tours;

namespace TripOps.Tests;

// "Mô tả thêm" khi AI soạn tour: code kiểm tra "Bắt buộc có" / "Tránh", chưa đạt thì AI sửa lại một lần.
public sealed partial class TourFlowTests
{
    private const string DaLatBrief = "Phong cách: Khám phá – văn hóa\nBắt buộc có: Hồ Xuân Hương, Ga Đà Lạt\nTránh: Langbiang, hoạt động leo dốc";

    private static string Outline(params string[] activities) => System.Text.Json.JsonSerializer.Serialize(new
    {
        name = "Đà Lạt 2N1Đ", description = "Tour Đà Lạt.", departureLocation = "TP. Hồ Chí Minh", provinceCodes = new[] { "LAM_DONG" },
        highlights = Array.Empty<string>(), inclusions = Array.Empty<string>(), exclusions = Array.Empty<string>(),
        days = new object[]
        {
            new { day = 1, title = "Đến Đà Lạt", activities = activities.Select((a, i) => new { time = $"{8 + i:00}:00", name = a }).ToArray() },
            new { day = 2, title = "Về TP.HCM", activities = new[] { new { time = "08:00", name = "Thiền viện Trúc Lâm" } } },
        },
    });

    [Fact]
    public void Brief_check_finds_missing_must_haves_and_forbidden_items_without_accents()
    {
        var tour = new TourConfiguration("T", DurationDays: 1, Timelines:
            [new TimelineInput(1, "Ngày 1", Activities: [new ActivityInput("Dạo hồ Xuân Hương"), new ActivityInput("Chinh phục đỉnh LangBiang")])]);
        var result = TourBriefCheck.Check(DaLatBrief, tour);
        Assert.Equal(["Ga Đà Lạt"], result.Missing);
        Assert.Equal(["Langbiang"], result.Forbidden);
        Assert.False(result.Ok);
        Assert.True(TourBriefCheck.Check("Ghi chú khác: khởi hành 6h", tour).Ok); // không có mục bắt buộc / cần tránh
        Assert.Contains("Ga Đà Lạt", TourBriefCheck.Feedback(result));
        // Mô tả gõ tự do vẫn được kiểm tra.
        var free = TourBriefCheck.Check("Phải đi Ga Đà Lạt và hồ Xuân Hương, tránh Langbiang, có khách ăn chay", tour);
        Assert.Equal(["Ga Đà Lạt"], free.Missing);
        Assert.Equal(["Langbiang"], free.Forbidden);
        var natural = TourBriefCheck.Check("Muốn tham quan nhà thờ Con Gà cây thông cô đơn", tour);
        Assert.Equal(["nhà thờ Con Gà", "cây thông cô đơn"], natural.Missing);
    }

    [Fact]
    public async Task Ai_preview_asks_ai_to_fix_a_draft_that_misses_a_required_place()
    {
        await using var app = new App(); await app.Initialize();
        var ai = new FakeTourAi(
            Outline("Hồ Xuân Hương", "Đỉnh Langbiang"),
            Outline("Hồ Xuân Hương", "Tham quan Ga Đà Lạt"),
            """{ "stays": [], "meals": [] }""");
        await using var configured = WithAi(app, ai);
        using var agency = await AgencyOf(configured);

        var draft = await Read<TourConfiguration>(await agency.PostAsJsonAsync(Preview, new AiDraftRequest("Đà Lạt", 2, DaLatBrief, 24)));

        var names = draft.Timelines!.SelectMany(d => d.Activities ?? []).Select(a => a.Name).ToArray();
        Assert.Contains("Tham quan Ga Đà Lạt", names);
        Assert.DoesNotContain("Đỉnh Langbiang", names);
        Assert.Equal(3, ai.Bodies.Count); // soạn, sửa lại, chọn chỗ ăn ở
        Assert.Contains("KIỂM TRA TRƯỚC KHI TRẢ LỜI", ai.Bodies[0]);
        Assert.Contains("Thiếu (mỗi mục phải là một hoạt động trong lịch trình): Ga Đà Lạt", ai.Bodies[1]);
        Assert.Contains("Phải bỏ hoàn toàn khỏi lịch trình: Langbiang", ai.Bodies[1]);
    }

    [Fact]
    public void Night_market_and_gala_set_before_dinner_are_moved_after_dinner()
    {
        ActivityInput[] activities =
        [
            new("Hồ Xuân Hương", EstimatedTime: new TimeSpan(14, 0, 0)),
            new("Dạo chợ đêm Đà Lạt", EstimatedTime: new TimeSpan(16, 30, 0)),
            new("Gala dinner của đoàn", EstimatedTime: new TimeSpan(17, 0, 0)),
            new("Tham quan Ga Đà Lạt", EstimatedTime: new TimeSpan(16, 0, 0)),
        ];
        var result = TourService.WithoutMealActivities(activities, [new MealInput("dinner", "Nhà hàng", Time: new TimeSpan(18, 30, 0))]);
        Assert.Equal(new TimeSpan(19, 30, 0), result.Single(a => a.Name == "Dạo chợ đêm Đà Lạt").EstimatedTime);
        Assert.Equal(new TimeSpan(19, 30, 0), result.Single(a => a.Name == "Gala dinner của đoàn").EstimatedTime);
        Assert.Equal(new TimeSpan(16, 0, 0), result.Single(a => a.Name == "Tham quan Ga Đà Lạt").EstimatedTime); // không phải hoạt động tối
        Assert.Equal("Tham quan Ga Đà Lạt", result[1].Name); // sắp lại theo giờ
        Assert.True(TourService.IsEveningActivity("Chợ đêm, phố đi bộ"));
        Assert.False(TourService.IsEveningActivity("Nghỉ đêm tại khách sạn"));
    }
}
