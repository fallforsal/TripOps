using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TripOps.Data.Enums;
using TripOps.Service.Chat;
using TripOps.Service.Tours;

namespace TripOps.Tests;

// Yêu cầu mở: khách gửi phương án AI cho mọi Agency, Agency trao đổi + báo giá, khách chọn một công ty đã báo giá trong 7 ngày.
public sealed partial class TourFlowTests
{
    private const string OpenRoot = "/api/v1/tour-design-requests/open";
    private const string AgencyOpen = "/api/v1/agency/open-requests";

    private static Task<HttpResponseMessage> SendOpen(HttpClient customer, int guests = 20) =>
        customer.PostAsJsonAsync(OpenRoot, new CreateOpenRequestInput("Khách đoàn", "customer@example.test", "0900000000",
            DateTime.UtcNow.Date.AddDays(20), guests, Complete() with { BasePrice = 1m }, BudgetPerPerson: 2000000m,
            AdditionalInfo: "Thích đi biển", BusinessName: "Công ty ABC", HotelStars: "3 sao"));

    [Fact]
    public void A_budget_that_cannot_pay_for_one_day_is_reported_with_the_amount_needed()
    {
        Assert.Equal(444000m, CustomerPlanPricing.Lowest(20, 1));
        var problem = CustomerPlanPricing.BudgetProblem(20, 100000m);
        Assert.Contains("444.000", problem);
        Assert.Null(CustomerPlanPricing.BudgetProblem(20, 444000m));
        // Số ngày gợi ý phải thật sự đủ tiền; không có số ngày nào đủ thì không gợi ý.
        Assert.Null(CustomerPlanPricing.AffordableDays(20, 100000m, 3, 500000m));
        Assert.Equal(1, CustomerPlanPricing.AffordableDays(20, 900000m, 3, 500000m));
        Assert.Equal(2, CustomerPlanPricing.AffordableDays(20, 1100000m, 3, 500000m));
    }

    [Fact]
    public async Task Ai_plan_and_open_request_reject_a_budget_below_the_one_day_minimum()
    {
        await using var app = new App(withCloudinary: true); await app.Initialize();
        using var customer = await app.Login("customer");
        var plan = await customer.PostAsJsonAsync($"{OpenRoot}/ai-plan", new CustomerPlanRequest("Đà Lạt", 1, 20, 100000m, KeepDays: true));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, plan.StatusCode);
        Assert.Contains("444.000", System.Text.RegularExpressions.Regex.Unescape(await plan.Content.ReadAsStringAsync()));
        var send = await customer.PostAsJsonAsync(OpenRoot, new CreateOpenRequestInput("Customer", "customer@example.test", "0900000000",
            DateTime.UtcNow.Date.AddDays(20), 20, Complete(), BudgetPerPerson: 100000m));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, send.StatusCode);
        Assert.Contains("444.000", System.Text.RegularExpressions.Regex.Unescape(await send.Content.ReadAsStringAsync()));
    }

    [Fact]
    public async Task Open_request_is_seen_by_every_agency_and_customer_chooses_one_quoted_agency()
    {
        await using var app = new App(withCloudinary: true); await app.Initialize();
        using var customer = await app.Login("customer"); using var agency = await app.Login("agency"); using var other = await app.Login("other");

        var request = await Read<DesignRequestDto>(await SendOpen(customer), HttpStatusCode.Created);
        Assert.Equal("open", request.Status);
        Assert.Equal("", request.AgencyId);
        Assert.NotNull(request.OpenUntil);
        Assert.InRange(request.OpenUntil!.Value, DateTime.UtcNow.AddDays(OpenTourRequestService.OpenDays).AddMinutes(-5), DateTime.UtcNow.AddDays(OpenTourRequestService.OpenDays).AddMinutes(5));
        Assert.Equal(request.DepartureDate.AddDays(1), request.ReturnDate);

        // Mọi Agency đã duyệt đều thấy; không lộ email, số điện thoại của khách.
        foreach (var client in new[] { agency, other })
        {
            var seen = Assert.Single(await Read<OpenRequestDto[]>(await client.GetAsync(AgencyOpen)), r => r.Id == request.Id);
            Assert.Equal(("new", 20, "Công ty ABC"), (seen.State, seen.NumberOfPeople, seen.BusinessName));
            Assert.True(seen.ReferencePricePerGuest > 1m, "Giá tham khảo phải do hệ thống tính lại.");
            Assert.Equal("3 sao", seen.HotelStars);
        }
        var raw = await (await agency.GetAsync($"{AgencyOpen}/{request.Id}")).Content.ReadAsStringAsync();
        // Phương án gửi đi không mang khách sạn, nhà hàng cụ thể: Agency được chọn tự chọn nhà cung cấp.
        Assert.DoesNotContain("Restaurant", raw);
        Assert.DoesNotContain("Premium", raw);
        Assert.DoesNotContain("0900000000", raw);
        Assert.DoesNotContain("customer@example.test", raw);
        Assert.Contains("Da Lat tour", raw);

        // Chưa nhận thì Agency chưa chat được với khách, chưa sửa lộ trình được.
        Assert.False(await CanChat(app, "agency", "customer"));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await agency.PutAsJsonAsync($"{AgencyOpen}/{request.Id}/plan", new OpenPlanInput(Complete()))).StatusCode);
        var accepted = await Read<OpenRequestDto>(await agency.PostAsync($"{AgencyOpen}/{request.Id}/accept", null));
        Assert.Equal(("accepted", "0900000000", "customer@example.test"), (accepted.State, accepted.ContactPhone, accepted.ContactEmail));
        Assert.True(await CanChat(app, "agency", "customer"));
        // Bản lộ trình của Agency lấy lộ trình AI của khách làm gốc.
        Assert.Equal("Da Lat tour", (await Read<TourConfiguration>(await agency.GetAsync($"{AgencyOpen}/{request.Id}/plan"))).Name);

        // Agency chưa gửi lộ trình + giá thì khách chưa thấy giá, chưa chọn được.
        var offers = await Read<OpenRequestOffersDto>(await customer.GetAsync($"{OpenRoot}/{request.Id}/offers"));
        var pending = Assert.Single(offers.Offers);
        Assert.False(pending.Sent);
        Assert.Null(pending.PricePerGuest);
        Assert.Null(pending.Plan);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await customer.PostAsJsonAsync($"{OpenRoot}/{request.Id}/choose", new ChooseOfferInput("agency"))).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await agency.PostAsync($"{AgencyOpen}/{request.Id}/send", null)).StatusCode);

        var saved = await Read<OpenRequestDto>(await agency.PutAsJsonAsync($"{AgencyOpen}/{request.Id}/plan",
            new OpenPlanInput(Complete() with { Name = "Lộ trình của Agency", BasePrice = 2100000m, PricingTiers = [new("Người lớn", 12, 150, 2100000m, 0)] })));
        Assert.Equal(("accepted", 2100000m), (saved.State, saved.MyPricePerGuest));
        Assert.Equal("sent", (await Read<OpenRequestDto>(await agency.PostAsync($"{AgencyOpen}/{request.Id}/send", null))).State);
        await Read<OpenRequestDto>(await other.PostAsync($"{AgencyOpen}/{request.Id}/accept", null));
        await Read<OpenRequestDto>(await other.PutAsJsonAsync($"{AgencyOpen}/{request.Id}/plan", new OpenPlanInput(Complete() with { BasePrice = 1900000m })));
        await Read<OpenRequestDto>(await other.PostAsync($"{AgencyOpen}/{request.Id}/send", null));
        offers = await Read<OpenRequestOffersDto>(await customer.GetAsync($"{OpenRoot}/{request.Id}/offers"));
        Assert.Equal(2, offers.Offers.Count);
        Assert.Equal(1900000m, offers.Offers[0].PricePerGuest);
        Assert.Equal("Lộ trình của Agency", offers.Offers.Single(o => o.AgencyId == "agency").Plan!.Name);

        var chosen = await Read<DesignRequestDto>(await customer.PostAsJsonAsync($"{OpenRoot}/{request.Id}/choose", new ChooseOfferInput("agency")));
        Assert.Equal(("designed", "agency", 1), (chosen.Status, chosen.AgencyId, chosen.SharedVersion));
        Assert.NotNull(chosen.DesignedTourId);
        Assert.Null(chosen.OpenUntil);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await customer.PostAsJsonAsync($"{OpenRoot}/{request.Id}/choose", new ChooseOfferInput("other"))).StatusCode);

        // Khách vào lại xem được ngay lộ trình đã chọn từ Agency; Agency vẫn tiếp tục chỉnh sửa được tour.
        var customerPlans = await Read<TourDto[]>(await customer.GetAsync($"/api/v1/tour-design-requests/{request.Id}/plans"));
        var sharedPlan = Assert.Single(customerPlans);
        Assert.Equal(("Lộ trình của Agency", 2100000m, 1), (sharedPlan.Configuration.Name, sharedPlan.Configuration.BasePrice, sharedPlan.Version));

        // Agency được chọn đi tiếp như yêu cầu gửi trực tiếp, lộ trình mình đã gửi làm bản gốc để thiết kế và vẫn sửa được tiếp.
        var mine = Assert.Single(await Read<DesignRequestDto[]>(await agency.GetAsync("/api/v1/agency/tour-design-requests")), r => r.Id == request.Id);
        Assert.Equal(("designed", "customer@example.test"), (mine.Status, mine.ContactEmail));
        var working = await Read<TourDto>(await agency.GetAsync($"/api/v1/agency/tour-design-requests/{request.Id}/versions/1"));
        var edited = await Read<TourDto>(await agency.PutAsJsonAsync($"/api/v1/agency/tour-design-requests/{request.Id}/tour",
            new SaveDesignTourInput(working.Revision, Complete() with { Name = "Lộ trình đã chỉnh", BasePrice = 2250000m, PricingTiers = [new("Người lớn", 12, 150, 2250000m, 0)] }, Complete: true, CreateNewVersion: false, Version: 1)));
        Assert.Equal(("Lộ trình đã chỉnh", 2250000m), (edited.Configuration.Name, edited.Configuration.BasePrice));
        var source = await Read<TourConfiguration>(await agency.GetAsync($"/api/v1/agency/tour-design-requests/{request.Id}/source"));
        Assert.Equal("Lộ trình của Agency", source.Name);
        Assert.Equal("selected", (await Read<OpenRequestDto>(await agency.GetAsync($"{AgencyOpen}/{request.Id}"))).State);

        // Upload ảnh local kèm lộ trình trên yêu cầu mở.
        var extra = await Read<DesignRequestDto>(await SendOpen(customer), HttpStatusCode.Created);
        await Read<OpenRequestDto>(await agency.PostAsync($"{AgencyOpen}/{extra.Id}/accept", null));
        using var form = new MultipartFormDataContent();
        var withUpload = Complete() with { Name = "Tour có ảnh upload", Images = ["upload:0"], OwnedImages = null };
        form.Add(new StringContent(System.Text.Json.JsonSerializer.Serialize(new OpenPlanInput(withUpload), new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web))), "payload");
        var png = new ByteArrayContent([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
        png.Headers.ContentType = new("image/png");
        form.Add(png, "images", "photo.png");
        var uploadedPlan = await Read<OpenRequestDto>(await agency.PutAsync($"{AgencyOpen}/{extra.Id}/plan-with-images", form));
        Assert.Equal("accepted", uploadedPlan.State);
        var savedWithImage = await Read<TourConfiguration>(await agency.GetAsync($"{AgencyOpen}/{extra.Id}/plan"));
        Assert.Single(savedWithImage.Images!, url => url.StartsWith("https://", StringComparison.Ordinal));

        // Agency còn lại thấy "khách chọn công ty khác", không sửa lộ trình hay chat thêm được.
        Assert.Equal("lost", Assert.Single(await Read<OpenRequestDto[]>(await other.GetAsync(AgencyOpen)), r => r.Id == request.Id).State);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await other.PutAsJsonAsync($"{AgencyOpen}/{request.Id}/plan", new OpenPlanInput(Complete()))).StatusCode);
        Assert.Empty(await Read<DesignRequestDto[]>(await other.GetAsync("/api/v1/agency/tour-design-requests")));
        Assert.False(await CanChat(app, "other", "customer"));
        await app.Inspect(async db => Assert.Contains(await db.WorkflowNotifications.Where(n => n.UserId == "other").Select(n => n.Message).ToListAsync(),
            m => m.Contains("chọn công ty khác")));
    }

    [Fact]
    public async Task Open_request_closes_after_a_week_and_can_be_cancelled()
    {
        await using var app = new App(withCloudinary: true); await app.Initialize();
        using var customer = await app.Login("customer"); using var agency = await app.Login("agency");
        var expired = await Read<DesignRequestDto>(await SendOpen(customer), HttpStatusCode.Created);
        await Read<OpenRequestDto>(await agency.PostAsync($"{AgencyOpen}/{expired.Id}/accept", null));
        await app.Inspect(async db =>
        {
            var row = await db.TourDesignRequests.SingleAsync(r => r.Id == expired.Id);
            row.CreatedAt = DateTime.UtcNow.AddDays(-OpenTourRequestService.OpenDays).AddMinutes(-1);
            await db.SaveChangesAsync();
        });
        var mine = Assert.Single(await Read<DesignRequestDto[]>(await customer.GetAsync("/api/v1/tour-design-requests")));
        Assert.Equal(("closed", OpenTourRequestService.ExpiredReason), (mine.Status, mine.CloseReason));
        Assert.Equal("expired", Assert.Single(await Read<OpenRequestDto[]>(await agency.GetAsync(AgencyOpen))).State);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await agency.PutAsJsonAsync($"{AgencyOpen}/{expired.Id}/plan", new OpenPlanInput(Complete()))).StatusCode);

        var cancelled = await Read<DesignRequestDto>(await SendOpen(customer), HttpStatusCode.Created);
        await Read<OpenRequestDto>(await agency.PostAsync($"{AgencyOpen}/{cancelled.Id}/accept", null));
        // "Bỏ qua": yêu cầu không hiện với Agency đó nữa, Agency khác vẫn thấy.
        using var other = await app.Login("other");
        Assert.Equal(HttpStatusCode.NoContent, (await other.PostAsync($"{AgencyOpen}/{cancelled.Id}/skip", null)).StatusCode);
        Assert.DoesNotContain(await Read<OpenRequestDto[]>(await other.GetAsync(AgencyOpen)), r => r.Id == cancelled.Id);
        Assert.Contains(await Read<OpenRequestDto[]>(await agency.GetAsync(AgencyOpen)), r => r.Id == cancelled.Id);
        Assert.Equal("cancelled", (await Read<DesignRequestDto>(await customer.PostAsync($"/api/v1/tour-design-requests/{cancelled.Id}/cancel", null))).Status);
        Assert.Equal("cancelled", (await Read<OpenRequestDto>(await agency.GetAsync($"{AgencyOpen}/{cancelled.Id}"))).State);

        // Ngày đi quá gần thì các công ty không kịp báo giá.
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await customer.PostAsJsonAsync(OpenRoot, new CreateOpenRequestInput("Khách", "customer@example.test",
            "0900000000", DateTime.UtcNow.Date.AddDays(2), 4, Complete(), BudgetPerPerson: 2000000m))).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await customer.PostAsJsonAsync(OpenRoot, new CreateOpenRequestInput("Khách", "customer@example.test",
            "0900000000", DateTime.UtcNow.Date.AddDays(20), 4, Complete()))).StatusCode);
    }

    [Fact]
    public async Task Open_request_agency_can_save_multiple_versions_and_choose_version_to_send()
    {
        await using var app = new App(withCloudinary: true); await app.Initialize();
        using var customer = await app.Login("customer"); using var agency = await app.Login("agency");
        var req = await Read<DesignRequestDto>(await SendOpen(customer), HttpStatusCode.Created);
        var accepted = await Read<OpenRequestDto>(await agency.PostAsync($"{AgencyOpen}/{req.Id}/accept", null));
        Assert.Equal(1, accepted.MyCurrentVersion);
        Assert.Single(accepted.MyVersions!);

        var v1 = await Read<OpenRequestDto>(await agency.PutAsJsonAsync($"{AgencyOpen}/{req.Id}/plan",
            new OpenPlanInput(Complete() with { Name = "Phương án Tiêu chuẩn v1", BasePrice = 1800000m, PricingTiers = [new("Người lớn", 12, 150, 1800000m, 0)] }, Version: 1, CreateNewVersion: false)));
        Assert.Equal((1, 1800000m), (v1.MyCurrentVersion, v1.MyPricePerGuest));
        var sentV1 = await Read<OpenRequestDto>(await agency.PostAsync($"{AgencyOpen}/{req.Id}/send?version=1", null));
        Assert.Equal(("sent", 1, 1), (sentV1.State, sentV1.MySharedVersion, sentV1.MyCurrentVersion));

        var v2 = await Read<OpenRequestDto>(await agency.PutAsJsonAsync($"{AgencyOpen}/{req.Id}/plan",
            new OpenPlanInput(Complete() with { Name = "Phương án Cao cấp v2", BasePrice = 2400000m, PricingTiers = [new("Người lớn", 12, 150, 2400000m, 0)] }, Version: 1, CreateNewVersion: true)));
        Assert.Equal((2, 1, 2, 1800000m), (v2.MyCurrentVersion, v2.MySharedVersion, v2.MyVersions!.Count, v2.MyPricePerGuest));
        Assert.Equal("Phương án Tiêu chuẩn v1", (await Read<TourConfiguration>(await agency.GetAsync($"{AgencyOpen}/{req.Id}/plan?version=1"))).Name);
        Assert.Equal("Phương án Cao cấp v2", (await Read<TourConfiguration>(await agency.GetAsync($"{AgencyOpen}/{req.Id}/plan?version=2"))).Name);

        // Trước khi gửi v2, khách vẫn thấy v1.
        var beforeOffers = await Read<OpenRequestOffersDto>(await customer.GetAsync($"{OpenRoot}/{req.Id}/offers"));
        Assert.Equal(("Phương án Tiêu chuẩn v1", 1800000m), (beforeOffers.Offers[0].Plan!.Name, beforeOffers.Offers[0].PricePerGuest));

        // Agency chọn gửi v2 cho khách.
        var sentV2 = await Read<OpenRequestDto>(await agency.PostAsync($"{AgencyOpen}/{req.Id}/send?version=2", null));
        Assert.Equal((2, 2, 2400000m), (sentV2.MySharedVersion, sentV2.MyCurrentVersion, sentV2.MyPricePerGuest));
        var afterOffers = await Read<OpenRequestOffersDto>(await customer.GetAsync($"{OpenRoot}/{req.Id}/offers"));
        Assert.Equal(("Phương án Cao cấp v2", 2400000m), (afterOffers.Offers[0].Plan!.Name, afterOffers.Offers[0].PricePerGuest));

        // Khách chọn công ty -> Tour tạo ra lấy đúng bản v2 đã gửi.
        var chosen = await Read<DesignRequestDto>(await customer.PostAsJsonAsync($"{OpenRoot}/{req.Id}/choose", new ChooseOfferInput("agency")));
        Assert.Equal("designed", chosen.Status);
        var customerPlans = await Read<TourDto[]>(await customer.GetAsync($"/api/v1/tour-design-requests/{req.Id}/plans"));
        Assert.Equal(("Phương án Cao cấp v2", 2400000m), (Assert.Single(customerPlans).Configuration.Name, customerPlans[0].Configuration.BasePrice));
    }

    [Fact]
    public void Attraction_location_from_ai_is_only_trusted_when_it_is_clear()
    {
        static AiAttractionCheck Parse(string json) => TripOps.Service.Ai.OpenAiItineraryDraftGenerator.ParseAttractionCheck(
            System.Text.Json.Nodes.JsonNode.Parse(json)!.AsObject(), "Nhà thờ Con Gà");

        var far = Parse("""{"ticketPriceKind":"free","location":"elsewhere","area":"Đà Lạt"}""");
        Assert.Equal(("elsewhere", "Đà Lạt"), (far.Location, far.Area));
        Assert.Equal("in_area", Parse("""{"ticketPriceKind":"free","location":"in_area"}""").Location);
        // "elsewhere" mà không ghi nơi nào, hoặc giá trị lạ → coi như AI không chắc.
        Assert.Equal("unknown", Parse("""{"ticketPriceKind":"free","location":"elsewhere"}""").Location);
        Assert.Equal("unknown", Parse("""{"ticketPriceKind":"free","location":"maybe"}""").Location);
        Assert.Equal("unknown", Parse("""{"ticketPriceKind":"free"}""").Location);
    }

    [Fact]
    public void Alternative_attraction_from_ai_must_be_new()
    {
        var request = new AiAlternativeAttractionRequest("Phan Thiết", "Bàu Trắng", ["Đồi cát bay Mũi Né", "Làng chài Mũi Né"]);
        static System.Text.Json.Nodes.JsonObject J(string json) => System.Text.Json.Nodes.JsonNode.Parse(json)!.AsObject();
        var parse = TripOps.Service.Ai.OpenAiItineraryDraftGenerator.ParseAlternative;

        var ok = parse(J("""{"name":"Tham quan Tháp Chàm Poshanu","ticketPriceKind":"estimated","ticketPricePerPerson":15000}"""), request);
        Assert.Equal("Tháp Chàm Poshanu", ok!.Name);
        Assert.Equal(15000m, ok.TicketPricePerPerson);
        Assert.Null(parse(J("""{"name":"Bàu Trắng"}"""), request));          // chính điểm khách không muốn
        Assert.Null(parse(J("""{"name":"Đồi Cát Bay"}"""), request));        // đã có trong lộ trình
        Assert.Null(parse(J("""{"name":null}"""), request));
    }

    [Fact]
    public void Plan_price_is_a_full_package_and_is_squeezed_into_the_budget()
    {
        var plan = new TourConfiguration("Nha Trang", Destination: "Nha Trang", DurationDays: 3, DurationNights: 2, Timelines:
        [
            new(1, "Biển", Activities: [new("Tháp Bà Ponagar", TicketPriceKind: "estimated", TicketPricePerPerson: 30000m), new("Biển Trần Phú", TicketPriceKind: "free")]),
            new(2, "Đảo", Activities: [new("Vinpearl", TicketPriceKind: "estimated", TicketPricePerPerson: 470000m)]),
            new(3, "Về", Meals: [new("lunch", "Nhà hàng X")], Accommodations: [new("Khách sạn Y", "Nha Trang")]),
        ]);
        var rooms = CustomerPlanPricing.RoomRates([]);
        // 20 khách, 3 ngày 2 đêm, khách sạn 3 sao: phòng 800.000đ/2 khách × 2 đêm, 5 bữa × 150.000đ, vé 500.000đ, xe 29 chỗ 2tr × 3 ngày / 20, bảo hiểm 30.000đ.
        var full = CustomerPlanPricing.Price(plan, 20, rooms[3], CustomerPlanPricing.MealRate([]));
        Assert.Equal((800000m, 750000m, 500000m, 300000m, 30000m, "Xe 29 chỗ"), (full.Hotel, full.Meals, full.Tickets, full.Transport, full.Insurance, full.Vehicle));
        Assert.Equal(2856000m, full.Total);
        Assert.Equal(full.Total, full.Hotel + full.Meals + full.Tickets + full.Transport + full.Insurance + full.Organization);

        // Ngân sách 2tr, giữ 3 ngày: khách sạn 2 sao → bữa ăn tiết kiệm 120.000đ → bỏ điểm vé đắt nhất (Vinpearl) → 1.752.000đ.
        var fit = CustomerPlanPricing.Fit(plan, 20, 2000000m, 3, rooms, 150000m);
        Assert.True(fit.Within);
        Assert.Equal((2, 120000m, 1752000m), (fit.Stars, fit.Meal, fit.Breakdown.Total));
        Assert.Equal(3, fit.Adjustments.Count);
        Assert.Equal(3, fit.Plan.DurationDays);
        Assert.DoesNotContain(fit.Plan.Timelines!.SelectMany(d => d.Activities ?? []), a => a.Name == "Vinpearl");
        Assert.Contains(fit.Plan.Timelines!.SelectMany(d => d.Activities ?? []), a => a.Name == "Tháp Bà Ponagar");

        // Nhà hàng trên sàn đắt (trung vị 280.000đ) thì trước hết chuyển sang nhà hàng bình dân.
        var pricey = CustomerPlanPricing.Fit(plan, 20, 3000000m, 3, rooms, 280000m);
        Assert.Equal((3, 150000m), (pricey.Stars, pricey.Meal));
        Assert.Equal(280000m, CustomerPlanPricing.MealRate([
            new("P1", "P", 1, "restaurant", "A", null, PriceFrom: 120000m), new("P2", "P", 2, "restaurant", "B", null, PriceFrom: 280000m),
            new("P3", "P", 3, "restaurant", "C", null, PriceFrom: 900000m)]));

        // Ngân sách 3tr cho 2 ngày 1 đêm: còn dư nhiều thì nâng bữa ăn, khách sạn tới sát ngân sách (bước nâng kế tiếp sẽ vượt thì dừng).
        var short2 = plan with { DurationDays = 2, DurationNights = 1, Timelines = plan.Timelines!.Take(2).ToArray() };
        var low = CustomerPlanPricing.Fit(short2, 20, 3000000m, 3, rooms, 150000m);
        Assert.True(low.Within);
        var filled = CustomerPlanPricing.Fill(low.Plan, 20, 3000000m, low.Stars, rooms, low.Meal, low.Adjustments);
        Assert.InRange(filled.Breakdown.Total, 2600000m, 3000000m);
        Assert.True(filled.Stars > 3 || filled.Meal > 150000m);
        Assert.Single(filled.Adjustments, a => a.StartsWith("Bữa ăn"));

        // Khách không thấy khách sạn, nhà hàng cụ thể.
        Assert.All(CustomerPlanPricing.AttractionsOnly(plan).Timelines!, d => { Assert.Empty(d.Meals!); Assert.Empty(d.Accommodations!); });
        Assert.Equal(("Xe 16 chỗ", "2 xe 45 chỗ"), (CustomerPlanRates.Vehicle(12).Name, CustomerPlanRates.Vehicle(41).Name));
    }

    private static async Task<bool> CanChat(App app, string from, string to)
    {
        using var scope = app.Services.CreateScope();
        var policy = new ChatContactPolicy(scope.ServiceProvider.GetRequiredService<TripOps.Data.TripOpsDbContext>());
        return await (await policy.Allowed(from, CancellationToken.None)).AnyAsync(u => u.Id == to);
    }
}
