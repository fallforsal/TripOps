using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using TripOps.Service.Bookings;

namespace TripOps.Tests;

/// <summary>Phụ thu chỉ được cộng tiền sau khi khách đồng ý: các test cần khoản phụ thu đã tính tiền thì dùng Charge.</summary>
internal static class SurchargeConsent
{
    public static async Task Agree(HttpClient customer, int bookingId)
    {
        var url = $"/api/v1/bookings/{bookingId}/financial-changes";
        var rows = (await customer.GetFromJsonAsync<FinancialChangeDto[]>(url))!.Where(x => x.Status == "AwaitingCustomer").ToArray();
        Assert.NotEmpty(rows);
        foreach (var row in rows)
            Assert.Equal(HttpStatusCode.OK, (await customer.PostAsJsonAsync($"{url}/{row.Id}/customer-decision", new SurchargeDecision("approve"))).StatusCode);
    }

    public static async Task<BookingDto> Charge(HttpClient agency, HttpClient customer, int bookingId, BookingSurchargeInput input)
    {
        var root = $"/api/v1/agency/bookings/{bookingId}";
        var created = await agency.PostAsJsonAsync($"{root}/surcharges", input);
        Assert.True(created.IsSuccessStatusCode, await created.Content.ReadAsStringAsync());
        await Agree(customer, bookingId);
        return (await agency.GetFromJsonAsync<BookingDto>(root))!;
    }
}

public sealed partial class TourFlowTests
{
    private static async Task<(BookingDto Booking, FinancialChangeDto Change, BookingSurchargeInput Input)> AskSurcharge(App app, HttpClient customer, HttpClient agency)
    {
        var b = await PublishedBookingWithProviderServices(customer, agency);
        var root = $"/api/v1/agency/bookings/{b.Id}";
        b = await Read<BookingDto>(await agency.PostAsJsonAsync($"{root}/decision", new BookingDecisionRequest("approve", null)));
        var input = new BookingSurchargeInput(200000, "Nâng hạng phòng", b.TotalAmount, Guid.NewGuid());
        var asked = await Read<BookingDto>(await agency.PostAsJsonAsync($"{root}/surcharges", input));
        Assert.Equal(b.TotalAmount, asked.TotalAmount);
        Assert.DoesNotContain(asked.PaymentSchedule!, p => p.Stage == "surcharge");
        var change = Assert.Single(await Read<FinancialChangeDto[]>(await customer.GetAsync($"/api/v1/bookings/{b.Id}/financial-changes")));
        Assert.Equal("AwaitingCustomer", change.Status); Assert.NotNull(change.ExpiresAt);
        await app.Inspect(async db => Assert.True(await db.WorkflowNotifications.AnyAsync(n => n.UserId == "customer" && n.BookingId == b.Id && n.Message.Contains("đề nghị phụ thu"))));
        return (b, change, input);
    }

    [Fact]
    public async Task Surcharge_is_charged_once_and_only_after_the_customer_agrees()
    {
        await using var app = new App(); await app.Initialize();
        using var customer = await app.Login("customer"); using var agency = await app.Login("agency");
        var (b, change, input) = await AskSurcharge(app, customer, agency);
        var url = $"/api/v1/bookings/{b.Id}/financial-changes/{change.Id}";
        // Gửi lại cùng mã không tạo thêm đề nghị; Agency không thể tự đồng ý thay khách.
        await Read<BookingDto>(await agency.PostAsJsonAsync($"/api/v1/agency/bookings/{b.Id}/surcharges", input));
        Assert.Single(await Read<FinancialChangeDto[]>(await agency.GetAsync($"/api/v1/bookings/{b.Id}/financial-changes")));
        Assert.Equal(HttpStatusCode.Forbidden, (await agency.PostAsJsonAsync($"{url}/customer-decision", new SurchargeDecision("approve"))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await agency.PostAsJsonAsync($"{url}/decision", new FinancialChangeDecision("approve", b.TotalAmount))).StatusCode);

        var agreed = await Read<BookingDto>(await customer.PostAsJsonAsync($"{url}/customer-decision", new SurchargeDecision("approve")));
        Assert.Equal(b.TotalAmount + 200000, agreed.TotalAmount);
        var fee = Assert.Single(agreed.PaymentSchedule!, p => p.Stage == "surcharge");
        Assert.Equal("Pending", fee.Status); Assert.Equal(200000, fee.Outstanding);
        Assert.Equal(HttpStatusCode.Conflict, (await customer.PostAsJsonAsync($"{url}/customer-decision", new SurchargeDecision("approve"))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await agency.PostAsync($"{url}/withdraw", null)).StatusCode);
        Assert.Equal(b.TotalAmount + 200000, (await Read<BookingDto>(await customer.GetAsync($"/api/v1/bookings/{b.Id}"))).TotalAmount);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Negative_surcharge_reduces_the_booking_at_once_and_refunds_what_was_overpaid(bool paidInFull)
    {
        await using var app = new App(); await app.Initialize();
        using var customer = await app.Login("customer"); using var agency = await app.Login("agency");
        var b = await PublishedBookingWithProviderServices(customer, agency);
        var root = $"/api/v1/agency/bookings/{b.Id}";
        b = await Read<BookingDto>(await agency.PostAsJsonAsync($"{root}/decision", new BookingDecisionRequest("approve", null)));
        var original = b.TotalAmount;
        if (paidInFull)
        {
            await app.Inspect(async db => { (await db.BookingContracts.SingleAsync(c => c.Id == b.Contract!.Id)).Status = "Verified"; await db.SaveChangesAsync(); });
            for (var i = 0; b.PaymentSchedule!.Any(p => p.Status == "Pending"); i++)
                b = await Read<BookingDto>(await customer.PostAsJsonAsync($"/api/v1/bookings/{b.Id}/deposit",
                    new BookingDepositRequest(b.PaymentSchedule!.First(p => p.Status == "Pending").Outstanding, $"reduce-{i}", null)));
        }
        var input = new BookingSurchargeInput(-1000, "Đổi khách sạn thấp hơn", original, Guid.NewGuid());
        await Read<BookingDto>(await agency.PostAsJsonAsync($"{root}/surcharges", input));
        // Gửi lại cùng mã thì không giảm hai lần.
        b = await Read<BookingDto>(await agency.PostAsJsonAsync($"{root}/surcharges", input));
        Assert.Equal(original - 1000, b.TotalAmount); Assert.Equal(original, b.BaseTourAmount);
        Assert.DoesNotContain(b.PaymentSchedule!, p => p.Stage == "surcharge");
        Assert.Equal(paidInFull ? 0 : original - 1000, b.PaymentSchedule!.Sum(p => p.Outstanding));
        var change = Assert.Single(await Read<FinancialChangeDto[]>(await customer.GetAsync($"/api/v1/bookings/{b.Id}/financial-changes")));
        Assert.Equal("Approved", change.Status); Assert.Equal(-1000, change.Amount);
        Assert.Equal(paidInFull ? 1000 : 0, change.RefundAmount);
    }

    [Theory]
    [InlineData("reject", "CustomerRejected")]
    [InlineData("withdraw", "Withdrawn")]
    [InlineData("expire", "Expired")]
    public async Task Surcharge_that_is_declined_withdrawn_or_expired_never_changes_the_booking(string action, string status)
    {
        await using var app = new App(); await app.Initialize();
        using var customer = await app.Login("customer"); using var agency = await app.Login("agency");
        var (b, change, _) = await AskSurcharge(app, customer, agency);
        var list = $"/api/v1/bookings/{b.Id}/financial-changes";
        if (action == "reject")
            await Read<BookingDto>(await customer.PostAsJsonAsync($"{list}/{change.Id}/customer-decision", new SurchargeDecision("reject", "Không cần nâng phòng")));
        else if (action == "withdraw")
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await customer.PostAsync($"{list}/{change.Id}/withdraw", null)).StatusCode);
            Assert.Equal("Withdrawn", Assert.Single(await Read<FinancialChangeDto[]>(await agency.PostAsync($"{list}/{change.Id}/withdraw", null))).Status);
        }
        else
            await app.Inspect(async db => { (await db.BookingFinancialChanges.SingleAsync(x => x.Id == change.Id)).CreatedAt = DateTime.UtcNow.AddHours(-49); await db.SaveChangesAsync(); });

        Assert.Equal(status, Assert.Single(await Read<FinancialChangeDto[]>(await customer.GetAsync(list))).Status);
        Assert.Equal(HttpStatusCode.Conflict, (await customer.PostAsJsonAsync($"{list}/{change.Id}/customer-decision", new SurchargeDecision("approve"))).StatusCode);
        var current = await Read<BookingDto>(await customer.GetAsync($"/api/v1/bookings/{b.Id}"));
        Assert.Equal(b.TotalAmount, current.TotalAmount); Assert.Equal(b.Status, current.Status);
        Assert.DoesNotContain(current.PaymentSchedule!, p => p.Stage == "surcharge");
    }
}
