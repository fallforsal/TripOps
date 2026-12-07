using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Ai;
using TripOps.Service.Tours;

namespace TripOps.Tests;

// Trợ lý Agency: kiểm tra tour trước khi đăng + giá tạm tính (code tính) và tra cứu booking chỉ đọc của chính Agency.
public sealed partial class TourFlowTests
{
    private static TourConfiguration ReviewTour() => new(
        "Đà Lạt 2N1Đ", Destination: "Đà Lạt", DurationDays: 2, DurationNights: 1, BasePrice: 1_000_000, MinGuests: 10, MaxGuests: 20,
        DepartureLocation: "TP. Hồ Chí Minh", ProvinceCodes: ["LAM_DONG"], Inclusions: "Xe, khách sạn, 2 bữa trưa",
        Timelines:
        [
            new TimelineInput(1, "TP.HCM – Đà Lạt",
                Activities: [new ActivityInput("Hồ Xuân Hương")],
                Meals: [new MealInput("lunch", "Meal", ServiceId: 103)],
                Accommodations: [new AccommodationInput("Hotel", "Đà Lạt", NightsCount: 1, ServiceId: 102)]),
            // Ngày cuối không có hoạt động, thiếu bữa sáng, bữa trưa ở nhà hàng ngoài TripOps.
            new TimelineInput(2, "Về TP.HCM",
                Meals: [new MealInput("lunch", "Quán Bà Tư", Supplier: new SupplierSnapshotInput(ReferencePrice: 120_000))]),
        ]);

    [Fact]
    public async Task Tour_review_lists_problems_and_estimates_price_per_group_size()
    {
        await using var app = new App(); await app.Initialize();
        await app.Inspect(async db =>
        {
            var hotel = await db.Services.SingleAsync(s => s.Id == 102);
            hotel.Price = 800_000; hotel.PriceUnit = "room_night"; hotel.Capacity = 5;
            var meal = await db.Services.SingleAsync(s => s.Id == 103);
            meal.Price = 150_000; meal.PriceUnit = "meal";
            await db.SaveChangesAsync();
        });
        var request = new TourReviewRequest(ReviewTour(), GroupSizes: [10, 20], MarginPercent: 20,
            ExtraCosts: [new TourExtraCostInput("transport", Unit: "per_group", Amount: 6_000_000), new TourExtraCostInput("guide", Excluded: true)]);

        using var scope = app.Services.CreateScope();
        var result = await scope.ServiceProvider.GetRequiredService<TourReviewService>().Review("agency", request, CancellationToken.None);

        Assert.False(result.AiConfigured);
        Assert.Null(result.Explanation);
        var codes = result.Issues.Select(i => i.Code).ToArray();
        Assert.Contains("day_empty", codes);
        Assert.Equal("error", result.Issues.First(i => i.Code == "day_empty").Severity); // ngày cuối chưa có điểm kết thúc
        Assert.Contains(result.Issues, i => i.Code == "meal_missing" && i.Day == 1 && i.Message.Contains("bữa tối"));
        Assert.DoesNotContain(result.Issues, i => i.Code == "meal_missing" && i.Day == 2); // ăn sáng tại khách sạn đêm trước
        Assert.Contains("supplier_external", codes);
        Assert.Contains(result.Issues, i => i.Code == "hotel_capacity" && i.Message.Contains("10 phòng"));
        Assert.Contains("below_cost", codes);
        Assert.DoesNotContain("nights_short", codes);
        Assert.Equal("error", result.Issues[0].Severity); // lỗi xếp trước cảnh báo

        var estimate = result.Estimate;
        Assert.True(estimate.Provisional); // còn thiếu vé tham quan, bảo hiểm
        Assert.Equal(["tickets", "insurance"], estimate.Missing.Select(m => m.Key));
        Assert.DoesNotContain(estimate.Missing, m => m.Key == "guide"); // Agency đánh dấu không bao gồm
        Assert.Equal(10m, estimate.FeePercent); // chưa có cấu hình phí sàn: mặc định 10%
        Assert.Equal(20, estimate.ReferenceGuests);

        var ten = estimate.Scenarios.Single(s => s.Guests == 10);
        // 5 phòng × 800.000 + 10 × 150.000 + 10 × 120.000 + xe 6.000.000 = 12.700.000
        Assert.Equal(12_700_000m, ten.TotalCost);
        Assert.Equal(1_270_000m, ten.CostPerGuest);
        Assert.Equal(1_694_000m, ten.SuggestedPricePerGuest); // 1.270.000 × 1,2 / 0,9 làm tròn lên nghìn
        Assert.Equal(900_000m, ten.AgencyNetPerGuest);
        Assert.True(ten.BelowCost);
        var twenty = estimate.Scenarios.Single(s => s.Guests == 20);
        Assert.Equal(19_400_000m, twenty.TotalCost);
        Assert.Equal(970_000m, twenty.CostPerGuest); // đoàn đông hơn: tiền xe chia cho nhiều khách hơn
        Assert.Contains(estimate.Items, i => i.Key == "hotel-1" && i.Quantity == 10 && i.Unit == "room_night" && i.Source == "Trên TripOps");
    }

    [Fact]
    public void Tour_review_uses_the_current_platform_fee_and_flags_a_well_priced_tour_as_final()
    {
        var tour = ReviewTour() with { BasePrice = 3_000_000 };
        var days = tour.Timelines!;
        var hotels = days.SelectMany(d => (d.Accommodations ?? []).Select(a => (d.DayNumber, a))).ToArray();
        var meals = days.SelectMany(d => (d.Meals ?? []).Select(m => (d.DayNumber, m))).ToArray();
        var services = new Dictionary<int, Data.Entities.Service>
        {
            [102] = new() { Id = 102, Price = 800_000, PriceUnit = "night", Status = ServiceStatus.Approved },
            [103] = new() { Id = 103, Price = 150_000, PriceUnit = "meal", Status = ServiceStatus.Approved },
        };
        TourExtraCostInput[] extras =
        [
            new("transport", Amount: 6_000_000), new("tickets", Unit: "per_person", Amount: 100_000),
            new("guide", Unit: "per_group_day", Amount: 800_000), new("insurance", Unit: "per_person_day", Amount: 20_000),
        ];
        var estimate = TourReviewService.Estimate(tour, days, hotels, meals, services, new Dictionary<int, AgencySupplier>(), extras, [10], 20, 8);

        Assert.False(estimate.Provisional);
        Assert.Empty(estimate.Missing);
        var s = Assert.Single(estimate.Scenarios);
        // 4.000.000 + 1.500.000 + 1.200.000 + 6.000.000 + 1.000.000 vé + 1.600.000 HDV (2 ngày) + 400.000 bảo hiểm (10 khách × 2 ngày)
        Assert.Equal(15_700_000m, s.TotalCost);
        Assert.Equal(2_760_000m, s.AgencyNetPerGuest); // phí sàn 8%
        Assert.False(s.BelowCost);
        Assert.Contains(estimate.Items, i => i.Key == "hotel-1" && i.Note!.Contains("night"));
        Assert.Contains(estimate.Assumptions, a => a.Contains("8%"));
    }

    [Fact]
    public async Task Agency_booking_tools_only_read_bookings_of_the_signed_in_agency()
    {
        await using var app = new App(); await app.Initialize();
        await app.Inspect(async db =>
        {
            var mine = new Tour { AgencyId = "agency", Code = "MINE-1", Name = "Tour của tôi" };
            var theirs = new Tour { AgencyId = "other", Code = "THEIRS-1", Name = "Tour Agency khác" };
            db.Tours.AddRange(mine, theirs);
            await db.SaveChangesAsync();
            Booking Make(Tour tour, string code, DateTime start) => new()
            {
                BookingCode = code, TourId = tour.Id, CustomerId = "customer", StartDate = start, ContactName = "Khách",
                ContactPhone = "0901234567", ContactEmail = "customer@example.test", Status = BookingStatus.Confirmed,
                PaymentStatus = PaymentStatus.PartiallyPaid, TotalAmount = 10_000_000,
                BookingAgencies = [new BookingAgency { AgencyId = tour.AgencyId, IsHost = true }],
                Participants = [new BookingParticipant { AgencyId = tour.AgencyId, FullName = "Khách A", ParticipantIndex = 1, IsPrimary = true }],
                PaymentRequests = [new PaymentRequest { Stage = "balance", Description = "Phần còn lại", Amount = 5_000_000,
                    DueAt = new DateTime(2026, 12, 13, 3, 0, 0, DateTimeKind.Utc), Status = PaymentRequestStatus.Pending }],
            };
            db.Bookings.AddRange(Make(mine, "BK-MINE-1", new DateTime(2026, 12, 20)), Make(theirs, "BK-THEIRS-1", new DateTime(2026, 12, 21)));
            await db.SaveChangesAsync();
        });

        using var scope = app.Services.CreateScope();
        var tools = scope.ServiceProvider.GetRequiredService<AgencyBookingTools>();
        var list = await tools.Run("agency", "list_my_bookings", """{"departure_from":"2026-12-01","unpaid_only":true,"without_guide_only":true}""", CancellationToken.None);
        Assert.Contains("BK-MINE-1", list);
        Assert.DoesNotContain("BK-THEIRS-1", list);
        Assert.Contains("phần còn lại", list);
        Assert.Contains("2026-12-13 10:00", list); // hạn thanh toán đổi sang giờ Việt Nam
        Assert.DoesNotContain("0901234567", list); // không trả số điện thoại khách

        var detail = await tools.Run("agency", "get_my_booking", """{"booking_code":"BK-MINE-1"}""", CancellationToken.None);
        Assert.Contains("Tour của tôi", detail);
        var other = await tools.Run("agency", "get_my_booking", """{"booking_code":"BK-THEIRS-1"}""", CancellationToken.None);
        Assert.Contains("Không tìm thấy", other); // booking của Agency khác: không đọc được
        Assert.Contains("không tồn tại", await tools.Run("agency", "delete_booking", "{}", CancellationToken.None));
    }

    [Fact]
    public async Task Agency_assistant_answers_booking_questions_through_the_read_only_tool()
    {
        await using var app = new App(); await app.Initialize();
        await app.Inspect(async db =>
        {
            var tour = new Tour { AgencyId = "agency", Code = "MINE-2", Name = "Tour Nha Trang" };
            db.Tours.Add(tour); await db.SaveChangesAsync();
            db.Bookings.Add(new Booking { BookingCode = "BK-CHAT-1", TourId = tour.Id, CustomerId = "customer", StartDate = new DateTime(2026, 12, 24),
                ContactName = "Khách", ContactPhone = "0901234567", ContactEmail = "customer@example.test", Status = BookingStatus.Pending, TotalAmount = 1 });
            await db.SaveChangesAsync();
        });
        var ai = new ToolCallingAi();
        await using var configured = WithAi(app, ai);
        using var agency = await AgencyOf(configured);

        var answer = await Read<AiChatResponse>(await agency.PostAsJsonAsync("/api/v1/agency/ai/chat",
            new AgencyChatRequest([new AiChatMessage("user", "Có booking nào chờ duyệt không?")])));

        Assert.Equal("Có 1 booking chờ duyệt: BK-CHAT-1.", answer.Reply);
        Assert.Equal(2, ai.Bodies.Count);
        var tools = JsonDocument.Parse(ai.Bodies[0]).RootElement.GetProperty("tools").EnumerateArray()
            .Select(t => t.GetProperty("function").GetProperty("name").GetString()).ToArray();
        Assert.Equal(new string?[] { "list_my_bookings", "get_my_booking", "review_tour" }, tools); // không có công cụ ghi dữ liệu
        Assert.Contains("BK-CHAT-1", ai.Bodies[1]); // kết quả công cụ gửi lại cho model
        Assert.Contains("Hôm nay (giờ Việt Nam)", ai.Bodies[0]);
    }

    [Fact]
    public async Task Agency_chat_reviews_the_drafted_tour_and_reprices_with_costs_from_the_conversation()
    {
        await using var app = new App(); await app.Initialize();
        await app.Inspect(async db =>
        {
            var hotel = await db.Services.SingleAsync(s => s.Id == 102);
            hotel.Price = 800_000; hotel.PriceUnit = "room_night";
            var meal = await db.Services.SingleAsync(s => s.Id == 103);
            meal.Price = 150_000; meal.PriceUnit = "meal";
            await db.SaveChangesAsync();
        });
        var ai = new ToolCallingAi("review_tour",
            """{"group_sizes":[10,20],"extra_costs":[{"key":"transport","unit":"per_group","amount":6000000},{"key":"guide","excluded":true}]}""",
            "Giá tạm tính: đoàn 10 khách 1.270.000đ/khách.");
        await using var configured = WithAi(app, ai);
        using var agency = await AgencyOf(configured);

        var answer = await Read<AiChatResponse>(await agency.PostAsJsonAsync("/api/v1/agency/ai/chat", new AgencyChatRequest(
            [new AiChatMessage("user", "Kiểm tra và tính giá tour này, xe 6 triệu cả đoàn, không có HDV")], ReviewTour())));

        Assert.Equal("Giá tạm tính: đoàn 10 khách 1.270.000đ/khách.", answer.Reply);
        var tool = JsonDocument.Parse(ai.Bodies[1]).RootElement.GetProperty("messages").EnumerateArray()
            .Single(m => m.GetProperty("role").GetString() == "tool").GetProperty("content").GetString()!;
        using var result = JsonDocument.Parse(tool);
        var root = result.RootElement;
        Assert.True(root.GetProperty("provisional").GetBoolean()); // còn thiếu vé, bảo hiểm
        Assert.Equal(1_270_000m, root.GetProperty("scenarios")[0].GetProperty("cost_per_guest_vnd").GetDecimal()); // code tính, không phải AI
        Assert.Contains("Vé tham quan", root.GetProperty("missing").EnumerateArray().Select(m => m.GetString()));
        Assert.Contains(root.GetProperty("issues").EnumerateArray(), i => i.GetProperty("severity").GetString() == "error");
    }

    [Fact]
    public async Task Agency_tour_review_tool_finds_own_tours_by_code_only()
    {
        await using var app = new App(); await app.Initialize();
        using var agency = await app.Login("agency");
        var created = await Read<TourDto>(await agency.PostAsJsonAsync("/api/v1/agency/tours", ReviewTour() with { Code = "REVIEW-OWN" }), HttpStatusCode.Created);
        using var other = await app.Login("other");
        (await other.PostAsJsonAsync("/api/v1/agency/tours", ReviewTour() with { Code = "REVIEW-OTHER", Name = "Tour của Agency khác" })).EnsureSuccessStatusCode();

        using var scope = app.Services.CreateScope();
        var tool = scope.ServiceProvider.GetRequiredService<AgencyTourReviewTool>();
        var own = await tool.Run("agency", null, """{"tour":"REVIEW-OWN"}""", CancellationToken.None);
        Assert.Contains("\"code\":\"REVIEW-OWN\"", own);
        Assert.Contains("scenarios", own);
        Assert.Contains("Không tìm thấy", await tool.Run("agency", null, """{"tour":"REVIEW-OTHER"}""", CancellationToken.None));
        Assert.Contains("Chưa biết tour nào", await tool.Run("agency", null, "{}", CancellationToken.None));
        Assert.Equal("REVIEW-OWN", created.Code);
    }

    /// <summary>Lần 1 gọi list_my_bookings, lần 2 trả lời bằng chữ.</summary>
    private sealed class ToolCallingAi(string tool = "list_my_bookings", string arguments = """{"status":"Pending"}""",
        string reply = "Có 1 booking chờ duyệt: BK-CHAT-1.") : HttpMessageHandler
    {
        public List<string> Bodies { get; } = [];
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Bodies.Add(await request.Content!.ReadAsStringAsync(ct));
            var call = new { id = "call_1", type = "function", function = new { name = tool, arguments } };
            var message = Bodies.Count == 1
                ? JsonSerializer.Serialize(new { role = "assistant", content = (string?)null, tool_calls = new[] { call } })
                : JsonSerializer.Serialize(new { role = "assistant", content = reply });
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"choices\":[{\"index\":0,\"message\":" + message + "}]}", Encoding.UTF8, "application/json"),
            };
        }
    }
}
