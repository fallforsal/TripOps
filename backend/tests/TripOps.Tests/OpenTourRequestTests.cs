using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TripOps.Data.Enums;
using TripOps.Service.Chat;
using TripOps.Service.Tours;

namespace TripOps.Tests;

// Yêu cầu mở: khách gửi phương án AI cho mọi Agency, Agency trao đổi + báo giá, khách chọn một công ty đã báo giá trong 3 ngày.
public sealed partial class TourFlowTests
{
    private const string OpenRoot = "/api/v1/tour-design-requests/open";
    private const string AgencyOpen = "/api/v1/agency/open-requests";

    private static Task<HttpResponseMessage> SendOpen(HttpClient customer, int guests = 20) =>
        customer.PostAsJsonAsync(OpenRoot, new CreateOpenRequestInput("Khách đoàn", "customer@example.test", "0900000000",
            DateTime.UtcNow.Date.AddDays(20), guests, Complete() with { BasePrice = 1m }, BudgetPerPerson: 2000000m,
            AdditionalInfo: "Thích đi biển", BusinessName: "Công ty ABC"));

    [Fact]
    public async Task Open_request_is_seen_by_every_agency_and_customer_chooses_one_quoted_agency()
    {
        await using var app = new App(); await app.Initialize();
        using var customer = await app.Login("customer"); using var agency = await app.Login("agency"); using var other = await app.Login("other");

        var request = await Read<DesignRequestDto>(await SendOpen(customer), HttpStatusCode.Created);
        Assert.Equal("open", request.Status);
        Assert.Equal("", request.AgencyId);
        Assert.NotNull(request.OpenUntil);
        Assert.InRange(request.OpenUntil!.Value, DateTime.UtcNow.AddDays(3).AddMinutes(-5), DateTime.UtcNow.AddDays(3).AddMinutes(5));
        Assert.Equal(request.DepartureDate.AddDays(1), request.ReturnDate);

        // Mọi Agency đã duyệt đều thấy; không lộ email, số điện thoại của khách.
        foreach (var client in new[] { agency, other })
        {
            var seen = Assert.Single(await Read<OpenRequestDto[]>(await client.GetAsync(AgencyOpen)), r => r.Id == request.Id);
            Assert.Equal(("new", 20, "Công ty ABC"), (seen.State, seen.NumberOfPeople, seen.BusinessName));
            Assert.True(seen.ReferencePricePerGuest is null or > 1m, "Giá tham khảo phải do hệ thống tính lại.");
        }
        var raw = await (await agency.GetAsync($"{AgencyOpen}/{request.Id}")).Content.ReadAsStringAsync();
        Assert.DoesNotContain("0900000000", raw);
        Assert.DoesNotContain("customer@example.test", raw);
        Assert.Contains("Da Lat tour", raw);

        // Chưa trao đổi thì Agency chưa chat được với khách.
        Assert.False(await CanChat(app, "agency", "customer"));
        var joined = await Read<OpenRequestDto>(await agency.PostAsync($"{AgencyOpen}/{request.Id}/join", null));
        Assert.Equal("talking", joined.State);
        Assert.True(await CanChat(app, "agency", "customer"));

        // Báo giá sơ bộ là bắt buộc trước khi khách chọn.
        var offers = await Read<OpenRequestOffersDto>(await customer.GetAsync($"{OpenRoot}/{request.Id}/offers"));
        Assert.Null(Assert.Single(offers.Offers).PricePerGuest);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await customer.PostAsJsonAsync($"{OpenRoot}/{request.Id}/choose", new ChooseOfferInput("agency"))).StatusCode);

        var quoted = await Read<OpenRequestDto>(await agency.PutAsJsonAsync($"{AgencyOpen}/{request.Id}/quote", new OpenQuoteInput(2100000m, "Gồm xe 45 chỗ")));
        Assert.Equal(("quoted", 2100000m), (quoted.State, quoted.MyPricePerGuest));
        await Read<OpenRequestDto>(await other.PutAsJsonAsync($"{AgencyOpen}/{request.Id}/quote", new OpenQuoteInput(1900000m)));
        offers = await Read<OpenRequestOffersDto>(await customer.GetAsync($"{OpenRoot}/{request.Id}/offers"));
        Assert.Equal(2, offers.Offers.Count);
        Assert.Equal(1900000m, offers.Offers[0].PricePerGuest);

        var chosen = await Read<DesignRequestDto>(await customer.PostAsJsonAsync($"{OpenRoot}/{request.Id}/choose", new ChooseOfferInput("agency")));
        Assert.Equal(("reviewing", "agency"), (chosen.Status, chosen.AgencyId));
        Assert.Null(chosen.OpenUntil);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await customer.PostAsJsonAsync($"{OpenRoot}/{request.Id}/choose", new ChooseOfferInput("other"))).StatusCode);

        // Agency được chọn đi tiếp như yêu cầu gửi trực tiếp, phương án AI làm bản gốc để thiết kế.
        var mine = Assert.Single(await Read<DesignRequestDto[]>(await agency.GetAsync("/api/v1/agency/tour-design-requests")), r => r.Id == request.Id);
        Assert.Equal("customer@example.test", mine.ContactEmail);
        var source = await Read<TourConfiguration>(await agency.GetAsync($"/api/v1/agency/tour-design-requests/{request.Id}/source"));
        Assert.Equal("Da Lat tour", source.Name);
        Assert.Equal("selected", (await Read<OpenRequestDto>(await agency.GetAsync($"{AgencyOpen}/{request.Id}"))).State);

        // Agency còn lại thấy "khách chọn công ty khác", không báo giá hay chat thêm được.
        Assert.Equal("lost", Assert.Single(await Read<OpenRequestDto[]>(await other.GetAsync(AgencyOpen)), r => r.Id == request.Id).State);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await other.PutAsJsonAsync($"{AgencyOpen}/{request.Id}/quote", new OpenQuoteInput(1500000m))).StatusCode);
        Assert.Empty(await Read<DesignRequestDto[]>(await other.GetAsync("/api/v1/agency/tour-design-requests")));
        Assert.False(await CanChat(app, "other", "customer"));
        await app.Inspect(async db => Assert.Contains(await db.WorkflowNotifications.Where(n => n.UserId == "other").Select(n => n.Message).ToListAsync(),
            m => m.Contains("chọn công ty khác")));
    }

    [Fact]
    public async Task Open_request_closes_after_three_days_and_can_be_cancelled()
    {
        await using var app = new App(); await app.Initialize();
        using var customer = await app.Login("customer"); using var agency = await app.Login("agency");
        var expired = await Read<DesignRequestDto>(await SendOpen(customer), HttpStatusCode.Created);
        await Read<OpenRequestDto>(await agency.PostAsync($"{AgencyOpen}/{expired.Id}/join", null));
        await app.Inspect(async db =>
        {
            var row = await db.TourDesignRequests.SingleAsync(r => r.Id == expired.Id);
            row.CreatedAt = DateTime.UtcNow.AddDays(-3).AddMinutes(-1);
            await db.SaveChangesAsync();
        });
        var mine = Assert.Single(await Read<DesignRequestDto[]>(await customer.GetAsync("/api/v1/tour-design-requests")));
        Assert.Equal(("closed", OpenTourRequestService.ExpiredReason), (mine.Status, mine.CloseReason));
        Assert.Equal("expired", Assert.Single(await Read<OpenRequestDto[]>(await agency.GetAsync(AgencyOpen))).State);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await agency.PutAsJsonAsync($"{AgencyOpen}/{expired.Id}/quote", new OpenQuoteInput(1500000m))).StatusCode);

        var cancelled = await Read<DesignRequestDto>(await SendOpen(customer), HttpStatusCode.Created);
        await Read<OpenRequestDto>(await agency.PostAsync($"{AgencyOpen}/{cancelled.Id}/join", null));
        Assert.Equal("cancelled", (await Read<DesignRequestDto>(await customer.PostAsync($"/api/v1/tour-design-requests/{cancelled.Id}/cancel", null))).Status);
        Assert.Equal("cancelled", (await Read<OpenRequestDto>(await agency.GetAsync($"{AgencyOpen}/{cancelled.Id}"))).State);

        // Ngày đi quá gần thì các công ty không kịp báo giá.
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await customer.PostAsJsonAsync(OpenRoot, new CreateOpenRequestInput("Khách", "customer@example.test",
            "0900000000", DateTime.UtcNow.Date.AddDays(2), 4, Complete()))).StatusCode);
    }

    private static async Task<bool> CanChat(App app, string from, string to)
    {
        using var scope = app.Services.CreateScope();
        var policy = new ChatContactPolicy(scope.ServiceProvider.GetRequiredService<TripOps.Data.TripOpsDbContext>());
        return await (await policy.Allowed(from, CancellationToken.None)).AnyAsync(u => u.Id == to);
    }
}
