using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Ai;

namespace TripOps.Tests;

// Chatbot hiểu câu hỏi theo ý nghĩa (vùng cao ≠ Cao Lãnh), trả lời được câu hỏi xếp hạng (rẻ nhất, đánh giá cao, đặt nhiều),
// tổng số tour và tour cho khách tự chọn khách sạn / nhà hàng.
public sealed partial class BookingFlowTests
{
    private static Tour RankTour(int id, string name, string destination, decimal price, params string[] provinces) => new()
    {
        Id = id, Code = $"RANK-{id}", AgencyId = "agency1", Name = name, Destination = destination, BasePrice = price, DurationDays = 2,
        Status = TourStatus.Completed, Visibility = TourVisibility.Public,
        Provinces = provinces.Select(p => new TourProvince { ProvinceCode = p }).ToList(),
    };

    [Theory]
    [InlineData("cac tour ve vung cao", "vùng cao", "LAO_CAI")]
    [InlineData("tour vung nui 3 ngay", "vùng núi", "HA_GIANG")]
    [InlineData("tour vung cao nguyen", "Tây Nguyên", "LAM_DONG")]
    [InlineData("di cao nguyen", "Tây Nguyên", "GIA_LAI")]
    public void Highland_words_are_understood_by_meaning(string folded, string label, string member)
    {
        var region = VietnamRegions.Detect(folded)!.Value;
        Assert.Contains(label, region.Labels);
        Assert.Contains(member, region.Codes);
        Assert.DoesNotContain("DONG_THAP", region.Codes); // Cao Lãnh không thuộc "vùng cao"
    }

    [Fact]
    public void Highland_and_cao_nguyen_are_different_regions()
    {
        var highland = VietnamRegions.Detect("vung cao")!.Value.Codes;
        var plateau = VietnamRegions.Detect("cao nguyen")!.Value.Codes;
        Assert.DoesNotContain("LAM_DONG", highland);
        Assert.DoesNotContain("LAO_CAI", plateau);
        Assert.Equal("Tây Nguyên", VietnamRegions.RegionOf(["LAM_DONG"]));
        Assert.Equal("Miền Tây", VietnamRegions.RegionOf(["DONG_THAP"]));
        Assert.Null(VietnamRegions.RegionOf(["DONG_THAP", "LAO_CAI"]));
    }

    [Fact]
    public async Task Search_for_highland_never_returns_cao_lanh_tours()
    {
        using var app = new App(); await app.Initialize();
        await Change(app, db => db.Tours.AddRange(
            RankTour(921, "Cao Lãnh đất sen 2 ngày 1 đêm", "Cao Lãnh", 1_390_000, "DONG_THAP"),
            RankTour(922, "Cao Lãnh & Đồng Tháp Mười 2 ngày 1 đêm", "Đồng Tháp", 1_590_000, "DONG_THAP")));
        var finder = app.Services.CreateScope().ServiceProvider.GetRequiredService<PublicTourFinder>();

        var none = await finder.Find(new TourSearchCriteria("các tour về vùng cao", null, null, null, 8), CancellationToken.None);
        Assert.Empty(none.Tours);
        Assert.Contains("vùng cao", none.Places); // chatbot nói "chưa có tour vùng cao", không gợi ý tour Cao Lãnh

        // Từ lẻ "cao" không được khớp vào giữa địa danh Cao Lãnh khi tìm theo từ khóa.
        var keyword = await finder.Find(new TourSearchCriteria("tour cao", null, null, null, 8), CancellationToken.None);
        Assert.DoesNotContain(keyword.Tours, t => t.Id is 921 or 922);

        await Change(app, db => db.Tours.Add(RankTour(923, "Sapa mùa lúa chín", "Lào Cai", 2_500_000, "LAO_CAI")));
        var found = await finder.Find(new TourSearchCriteria("vùng cao", null, null, null, 8), CancellationToken.None);
        Assert.Equal([923], found.Tours.Select(t => t.Id));

        // Hỏi đúng địa danh Cao Lãnh thì vẫn ra tour Cao Lãnh.
        var caoLanh = await finder.Find(new TourSearchCriteria("tour Cao Lãnh", null, null, null, 8), CancellationToken.None);
        Assert.Contains(caoLanh.Tours, t => t.Id == 921);

        var reply = await Read<AiChatResponse>(await app.CreateClient().PostAsJsonAsync("/api/v1/ai/guest-chat", Ask("Các tour về vùng cao?")));
        Assert.Equal([923], reply.Tours.Select(t => t.Id));
    }

    [Fact]
    public async Task Search_sorts_by_price_rating_and_popularity_from_system_data()
    {
        using var app = new App(); await app.Initialize();
        await Change(app, db => db.Tours.AddRange(
            RankTour(931, "Đà Lạt hồ Xuân Hương 2N1Đ", "Đà Lạt", 1_800_000, "LAM_DONG"),
            RankTour(932, "Đà Lạt săn mây 3N2Đ", "Đà Lạt", 2_900_000, "LAM_DONG"),
            RankTour(933, "Biển Nha Trang 3N2Đ", "Nha Trang", 900_000, "KHANH_HOA")));
        var finder = app.Services.CreateScope().ServiceProvider.GetRequiredService<PublicTourFinder>();

        var cheapest = await finder.Find(new TourSearchCriteria(null, null, null, null, 3, TourSort.PriceAsc), CancellationToken.None);
        Assert.Equal(933, cheapest.Tours[0].Id);
        Assert.Equal(TourSort.PriceAsc, cheapest.SortBy);
        var dalatCheapest = await finder.Find(new TourSearchCriteria("Đà Lạt", null, null, null, 1, TourSort.PriceAsc), CancellationToken.None);
        Assert.Equal([931], dalatCheapest.Tours.Select(t => t.Id));

        // Chưa có đánh giá / lượt đặt: không xếp hạng bừa.
        var noRating = await finder.Find(new TourSearchCriteria(null, null, null, null, 3, TourSort.Rating), CancellationToken.None);
        Assert.True(noRating.NoRankingData);
        Assert.Empty(noRating.Tours);

        await Change(app, db =>
        {
            Booking Book(int id, int tourId, BookingStatus status) => new()
            {
                Id = id, BookingCode = $"BK-RANK-{id}", CustomerId = "customer1", TourId = tourId, StartDate = DateTime.UtcNow.AddDays(20),
                ContactName = "Khách", ContactPhone = "0900000000", ContactEmail = "customer1@example.test", TotalAmount = 1_000_000, Status = status,
            };
            db.Bookings.AddRange(
                Book(9301, 932, BookingStatus.Completed), Book(9302, 932, BookingStatus.Deposited), Book(9303, 931, BookingStatus.Completed),
                Book(9304, 933, BookingStatus.Cancelled), Book(9305, 933, BookingStatus.Rejected), Book(9306, 932, BookingStatus.Completed));
            db.Feedbacks.AddRange(
                new Feedback { BookingId = 9301, CustomerId = "customer1", AgencyId = "agency1", Rating = 4, AgencyRating = 4 },
                new Feedback { BookingId = 9303, CustomerId = "customer1", AgencyId = "agency1", Rating = 5, AgencyRating = 5 },
                new Feedback { BookingId = 9304, CustomerId = "customer1", AgencyId = "agency1", Rating = 1, AgencyRating = 1, Status = FeedbackStatus.Hidden });
        });

        var popular = await finder.Find(new TourSearchCriteria(null, null, null, null, 3, TourSort.Popular), CancellationToken.None);
        Assert.Equal([932, 931], popular.Tours.Select(t => t.Id)); // chỉ tính đơn đã hoàn thành
        Assert.Equal(1, popular.Stats[932].PopularityRank);
        Assert.Equal(2, popular.Stats[932].BookingCount); // đơn đã cọc nhưng chưa hoàn thành không tính
        Assert.Equal(1, popular.Stats[931].BookingCount);

        var rated = await finder.Find(new TourSearchCriteria(null, null, null, null, 3, TourSort.Rating), CancellationToken.None);
        Assert.Equal([931, 932], rated.Tours.Select(t => t.Id)); // đánh giá bị ẩn không tính
        Assert.Equal(5.0m, rated.Stats[931].Rating);
        Assert.Equal(1, rated.Stats[931].ReviewCount);

        var client = app.CreateClient();
        var cheap = await Read<AiChatResponse>(await client.PostAsJsonAsync("/api/v1/ai/guest-chat", Ask("Tour rẻ nhất hiện nay là tour nào?")));
        Assert.Equal(933, cheap.Tours[0].Id);
        var most = await Read<AiChatResponse>(await client.PostAsJsonAsync("/api/v1/ai/guest-chat", Ask("Tour nào đang được đặt nhiều nhất trên web?")));
        Assert.Equal(932, most.Tours[0].Id);
        Assert.DoesNotContain("chưa có thông tin", most.Reply);
        var best = await Read<AiChatResponse>(await client.PostAsJsonAsync("/api/v1/ai/guest-chat", Ask("Tour nào có đánh giá cao nhất?")));
        Assert.True(best.Tours.Count > 0, best.Reply);
        Assert.Equal(931, best.Tours[0].Id);
        Assert.Contains("5.0★", best.Reply);
    }

    [Fact]
    public async Task Catalogue_overview_and_selectable_services_come_from_public_tours()
    {
        using var app = new App(); await app.Initialize();
        await Change(app, db =>
        {
            var choose = RankTour(941, "Đà Lạt hồ Xuân Hương & Trại Mát 2N1Đ", "Đà Lạt", 2_000_000, "LAM_DONG");
            choose.Accommodations =
            [
                new TourAccommodation { DestinationName = "Đà Lạt", HotelName = "Khách sạn A", IsDefault = true, PriceDifference = 0, NightsCount = 1 },
                new TourAccommodation { DestinationName = "Đà Lạt", HotelName = "Khách sạn B", IsDefault = false, PriceDifference = 300_000, NightsCount = 1 },
            ];
            var fixedTour = RankTour(942, "Đà Lạt săn mây 2N1Đ", "Đà Lạt", 1_700_000, "LAM_DONG");
            fixedTour.Accommodations = [new TourAccommodation { DestinationName = "Đà Lạt", HotelName = "Khách sạn C", IsDefault = true, NightsCount = 1 }];
            db.Tours.AddRange(choose, fixedTour);
        });
        var finder = app.Services.CreateScope().ServiceProvider.GetRequiredService<PublicTourFinder>();

        var selectable = await finder.Find(new TourSearchCriteria("Đà Lạt", null, null, null, 5, SelectableHotel: true), CancellationToken.None);
        Assert.Equal([941], selectable.Tours.Select(t => t.Id));

        var overview = await finder.Overview(CancellationToken.None);
        Assert.Equal(3, overview.Total); // tour Đà Nẵng có sẵn + 2 tour Đà Lạt
        Assert.Equal(1, overview.WithSelectableHotel);
        Assert.Contains(overview.ByRegion, r => r.Region == "Tây Nguyên" && r.Count == 2);

        var client = app.CreateClient();
        var count = await Read<AiChatResponse>(await client.PostAsJsonAsync("/api/v1/ai/guest-chat", Ask("Hiện có bao nhiêu tour đang mở bán?")));
        Assert.Contains("3 tour đang mở bán", count.Reply);
        var hotel = await Read<AiChatResponse>(await client.PostAsJsonAsync("/api/v1/ai/guest-chat", Ask("Tour Đà Lạt nào có khách sạn để khách tự chọn?")));
        Assert.Equal([941], hotel.Tours.Select(t => t.Id));
    }

    [Fact]
    public void Guest_prompt_explains_meaning_rankings_and_catalogue_tool()
    {
        var prompt = typeof(GuestAssistantService).GetField("SystemPrompt", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!.GetValue(null) as string;
        Assert.Contains("Hiểu câu hỏi theo Ý NGHĨA", prompt);
        Assert.Contains("sort_by", prompt);
        Assert.Contains("get_catalog_summary", prompt);
        Assert.Contains("has_selectable_hotel", prompt);
        Assert.Contains("hỏi lại ĐÚNG MỘT câu", prompt);
    }
}
