using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TripOps.Data;
using TripOps.Data.Enums;
using TripOps.Service.Bookings;
using TripOps.Service.Settlements;

namespace TripOps.Tests;

// Ứng trước cho đơn gấp, hoàn tiền ứng khi khách / Agency hủy, ký quỹ và xử lý vi phạm của Agency.
public sealed partial class BookingFlowTests
{
    private static CustomerCancellationRequest CancelRequest() =>
        new("CUSTOMER_REQUEST", "Đổi kế hoạch", "Vietcombank", "0123456789", "Nguyen Van A");

    private static async Task<AgencyLiabilityDto> Liabilities(HttpClient client, string? agencyId = null) =>
        (await client.GetFromJsonAsync<AgencyLiabilityDto>(agencyId is null ? "/api/v1/agency/liabilities" : $"/api/v1/admin/agency-liabilities/{agencyId}"))!;

    /// <summary>Ứng 1.800.000đ (20% của 9.000.000đ) cho đơn khởi hành sau 40 ngày, lúc hết 72 giờ.</summary>
    private static async Task<(HttpClient Admin, HttpClient Agency, BookingDto Booking, DateTime Start)> AdvancedBooking(App app, TestClock clock)
    {
        var start = clock.Fixed!.Value;
        var (admin, agency, booking) = await DepositedBooking(app, clock, days: 40);
        clock.Fixed = start.AddDays(4);
        var plan = await Advance(admin, booking.Id);
        await Read<AdvancePlanDto>(await admin.PostAsJsonAsync(
            $"/api/v1/admin/settlements/advances/{plan.BookingAgencyId}/manual", new AdvanceManualRequest("FT-ADV-1", null)));
        return (admin, agency, booking, start);
    }

    [Fact]
    public async Task Rush_booking_under_15_days_gets_the_40_percent_advance_right_after_the_customer_pays()
    {
        var clock = new TestClock { Fixed = Now() };
        using var app = SettlementApp(new FakePayout(), clock); await app.Initialize();
        var (admin, _, booking) = await DepositedBooking(app, clock, days: 10);

        // Còn 10 ngày: khách không có quyền hủy miễn phí, phí hủy 60% → ứng ngay 40% của 9.000.000đ, không chờ 72 giờ.
        var plan = await Advance(admin, booking.Id);
        Assert.DoesNotContain(plan.Blockers, b => b.Contains("72 giờ"));
        Assert.Equal((40m, 3600000m, true), (plan.TargetPercent, plan.Due, plan.Urgent));
        Assert.Equal(booking.Id, (await admin.GetFromJsonAsync<List<AdvancePlanDto>>("/api/v1/admin/settlements/advances"))![0].BookingId);

        // Đơn còn trên 15 ngày vẫn chờ 72 giờ khách được hủy miễn phí.
        var (_, _, normal) = await DepositedBooking(app, clock, days: 40);
        var waiting = await Advance(admin, normal.Id);
        Assert.Contains(waiting.Blockers, b => b.Contains("72 giờ"));
        Assert.False(waiting.Urgent);
    }

    [Fact]
    public async Task Customer_cancelling_makes_the_agency_repay_the_advance_before_its_cancellation_share_is_settled()
    {
        var clock = new TestClock { Fixed = Now() };
        using var app = SettlementApp(new FakePayout(), clock); await app.Initialize();
        var (admin, agency, booking, _) = await AdvancedBooking(app, clock);
        var customer = await app.Client("customer1@example.test");

        // Còn 36 ngày: khách mất 20% = 2.000.000đ, được hoàn 3.000.000đ. Agency đang giữ 1.800.000đ tiền ứng.
        await Read<BookingDto>(await customer.PostAsJsonAsync($"/api/v1/bookings/{booking.Id}/cancellation-requests", CancelRequest()));
        var owed = Assert.Single((await Liabilities(agency)).Repayments);
        Assert.Equal(("customer_cancel", 1800000m, "pending"), (owed.Kind, owed.Amount, owed.Status));
        Assert.Equal(clock.Fixed!.Value.AddDays(7), owed.DueAt);

        var refund = Assert.Single((await admin.GetFromJsonAsync<List<AdminRefundDto>>("/api/v1/admin/refunds?status=Pending"))!, r => r.BookingId == booking.Id);
        await Read<AdminRefundDto>(await admin.PostAsJsonAsync($"/api/v1/admin/refunds/{refund.Id}/approve", new RefundApprovalRequest(3000000, "FT-REF-1", null)));

        // Chưa hoàn tiền ứng: chưa quyết toán.
        var blocked = await Settlement(admin, booking.Id);
        Assert.Equal((2000000m, 200000m, 0m), (blocked.GrossAmount, blocked.PlatformFee, blocked.NetPayout));
        Assert.Contains(blocked.PayoutBlockers, b => b.Contains("chưa hoàn"));

        // Agency hoàn đủ 1.800.000đ → quyết toán 2.000.000đ − 10% = 1.800.000đ.
        var after = await Read<AgencyLiabilityDto>(await admin.PostAsJsonAsync($"/api/v1/admin/agency-liabilities/repayments/{owed.Id}/manual",
            new LiabilityManualInput("FT-HU-1")));
        Assert.Equal("paid", after.Repayments.Single().Status);
        var settlement = await Settlement(admin, booking.Id);
        Assert.Equal((0m, 1800000m), (settlement.AdvancePaid, settlement.NetPayout));
        Assert.DoesNotContain(settlement.PayoutBlockers, b => b.Contains("chưa hoàn"));
        Assert.Equal(0m, after.Debt);
    }

    [Fact]
    public async Task Agency_cancelling_an_advanced_tour_must_repay_first_and_the_request_lapses_after_48_hours()
    {
        var clock = new TestClock { Fixed = Now() };
        using var app = SettlementApp(new FakePayout(), clock); await app.Initialize();
        var (admin, agency, booking, _) = await AdvancedBooking(app, clock);

        // Agency xin hủy: đơn chưa bị hủy, phải hoàn 1.800.000đ trong 48 giờ.
        var still = await Read<BookingDto>(await agency.PostAsJsonAsync($"/api/v1/agency/bookings/{booking.Id}/cancel", new BookingCancellationRequest("Không đủ xe")));
        Assert.Equal("Deposited", still.Status);
        var request = Assert.Single((await Liabilities(agency)).Repayments);
        Assert.Equal(("agency_cancel", 1800000m, "pending", "Không đủ xe"), (request.Kind, request.Amount, request.Status, request.CancelReason));
        Assert.Contains((await Advance(admin, booking.Id)).Blockers, b => b.Contains("xin hủy"));

        // Hết 48 giờ chưa hoàn: yêu cầu hủy mất hiệu lực, đơn vẫn còn.
        clock.Fixed = clock.Fixed!.Value.AddHours(49);
        var run = await Read<AgencyLiabilityRunDto>(await admin.PostAsync("/api/v1/admin/agency-liabilities/run", null));
        Assert.Equal(1, run.Expired);
        Assert.Equal("expired", (await Liabilities(agency)).Repayments.Single().Status);
        Assert.Equal("Deposited", (await Read<BookingDto>(await agency.GetAsync($"/api/v1/agency/bookings/{booking.Id}"))).Status);

        // Agency xác nhận vẫn tổ chức tour.
        var withdrawn = await Read<AgencyLiabilityDto>(await agency.PostAsync($"/api/v1/agency/liabilities/repayments/{request.Id}/withdraw", null));
        Assert.Equal("withdrawn", withdrawn.Repayments.Single().Status);

        // Xin hủy lại và lần này hoàn đủ tiền ứng: đơn bị hủy, khách được hoàn 100% (5.000.000đ).
        await Read<BookingDto>(await agency.PostAsJsonAsync($"/api/v1/agency/bookings/{booking.Id}/cancel", new BookingCancellationRequest("Thời tiết xấu")));
        var second = (await Liabilities(agency)).Repayments.Single(r => r.Status == "pending");
        await Read<AgencyLiabilityDto>(await admin.PostAsJsonAsync($"/api/v1/admin/agency-liabilities/repayments/{second.Id}/manual", new LiabilityManualInput("FT-HU-2")));
        Assert.Equal("Cancelled", (await Read<BookingDto>(await agency.GetAsync($"/api/v1/agency/bookings/{booking.Id}"))).Status);
        var refund = Assert.Single((await admin.GetFromJsonAsync<List<AdminRefundDto>>("/api/v1/admin/refunds?status=Pending"))!, r => r.BookingId == booking.Id);
        Assert.Equal(5000000m, refund.SuggestedRefund);
        Assert.Equal(0m, (await Liabilities(agency)).Debt);
    }

    [Fact]
    public async Task Agency_abandoning_a_tour_is_banned_and_its_deposit_covers_the_unreturned_advance()
    {
        var clock = new TestClock { Fixed = Now() };
        using var app = SettlementApp(new FakePayout(), clock); await app.Initialize();
        var (admin, agency, booking, _) = await AdvancedBooking(app, clock);
        var agencyId = booking.AgencyId!;
        await Read<AgencyLiabilityDto>(await admin.PostAsJsonAsync($"/api/v1/admin/agency-liabilities/{agencyId}/deposits",
            new LiabilityManualInput("FT-KQ-1", 1000000m)));
        Assert.Equal(1000000m, (await Liabilities(admin, agencyId)).DepositBalance);

        await Read<BookingDto>(await agency.PostAsJsonAsync($"/api/v1/agency/bookings/{booking.Id}/cancel", new BookingCancellationRequest("Hết xe")));
        var request = Assert.Single((await Liabilities(agency)).Repayments);
        // Còn trong hạn 48 giờ thì chưa xử lý vi phạm được.
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync($"/api/v1/admin/agency-liabilities/repayments/{request.Id}/enforce",
            new LiabilityEnforceInput("Bỏ tour"))).StatusCode);

        // Hết hạn, không hoàn, không xác nhận tổ chức; còn 2 ngày trước khởi hành → nghi bỏ tour.
        clock.Fixed = booking.StartDate.Date.AddDays(-2);
        var run = await Read<AgencyLiabilityRunDto>(await admin.PostAsync("/api/v1/admin/agency-liabilities/run", null));
        Assert.Equal((1, 1), (run.Expired, run.AbandonFlagged));
        var row = Assert.Single((await admin.GetFromJsonAsync<List<AgencyLiabilityRowDto>>("/api/v1/admin/agency-liabilities"))!, r => r.AgencyId == agencyId);
        Assert.Equal(1, row.AbandonRisks);

        // Admin xử lý: đơn bị hủy (khách được hoàn đủ 5.000.000đ), Agency bị khóa, 1.000.000đ ký quỹ bù vào 1.800.000đ tiền ứng chưa thu hồi.
        var enforced = await Read<AgencyLiabilityDto>(await admin.PostAsJsonAsync($"/api/v1/admin/agency-liabilities/repayments/{request.Id}/enforce",
            new LiabilityEnforceInput("Bỏ tour đã nhận ứng")));
        Assert.Equal(("Banned", 0m, 800000m), (enforced.AccountStatus, enforced.DepositBalance, enforced.Debt));
        Assert.Contains(enforced.Deposits, d => d is { Kind: "seize", Amount: 1000000m, Status: "paid" });
        Assert.Equal("defaulted", enforced.Repayments.Single().Status);
        var refund = Assert.Single((await admin.GetFromJsonAsync<List<AdminRefundDto>>("/api/v1/admin/refunds?status=Pending"))!, r => r.BookingId == booking.Id);
        Assert.Equal(5000000m, refund.SuggestedRefund);
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<TripOpsDbContext>();
        Assert.Equal(BookingStatus.Cancelled, (await db.Bookings.SingleAsync(b => b.Id == booking.Id)).Status);
    }

    [Fact]
    public async Task Agency_without_enough_deposit_has_its_tours_hidden_until_it_pays()
    {
        var clock = new TestClock { Fixed = Now() };
        using var app = SettlementApp(new FakePayout(), clock); await app.Initialize();
        var (admin, agency, booking) = await DepositedBooking(app, clock, days: 40);
        var guest = app.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await guest.GetAsync($"/api/v1/tours/{booking.TourId}")).StatusCode);

        // Admin đặt mức ký quỹ 2.000.000đ: chưa nộp thì tour không mở bán.
        var set = await Read<AgencyLiabilityDto>(await admin.PutAsJsonAsync($"/api/v1/admin/agency-liabilities/{booking.AgencyId}/deposit-required",
            new DepositRequiredInput(2000000m)));
        Assert.Equal((2000000m, 2000000m, false), (set.DepositRequired, set.DepositShortfall, set.DepositOk));
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync($"/api/v1/tours/{booking.TourId}")).StatusCode);

        // Nộp đủ (Admin ghi nhận chuyển khoản tay) → tour mở bán lại.
        var paid = await Read<AgencyLiabilityDto>(await admin.PostAsJsonAsync($"/api/v1/admin/agency-liabilities/{booking.AgencyId}/deposits",
            new LiabilityManualInput("FT-KQ-2")));
        Assert.Equal((2000000m, true), (paid.DepositBalance, paid.DepositOk));
        Assert.Equal(HttpStatusCode.OK, (await guest.GetAsync($"/api/v1/tours/{booking.TourId}")).StatusCode);

        // Còn booking chưa xong thì chưa rút ký quỹ được.
        var mine = await Liabilities(agency);
        Assert.False(mine.CanRequestRefund);
        Assert.Contains(mine.RefundBlockers, b => b.Contains("booking"));
        Assert.Equal(HttpStatusCode.Conflict, (await agency.PostAsJsonAsync("/api/v1/agency/liabilities/deposit/refund-request", new DepositRefundInput())).StatusCode);
    }
}
