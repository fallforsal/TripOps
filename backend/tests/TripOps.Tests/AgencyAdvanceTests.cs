using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TripOps.Data;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Bookings;
using TripOps.Service.Settlements;

namespace TripOps.Tests;

// Ứng trước cho Agency: 20% sau 72 giờ, lên 40% khi phí hủy đạt 40%, quyết toán cuối trừ phần đã ứng; Agency tự hủy thì thành công nợ.
public sealed partial class BookingFlowTests
{
    /// <summary>Đơn 10.000.000đ khởi hành sau <paramref name="days"/> ngày, khách đã đặt cọc 5.000.000đ lúc clock.Fixed.</summary>
    private static async Task<(HttpClient Admin, HttpClient Agency, BookingDto Booking)> DepositedBooking(App app, TestClock clock, int days)
    {
        var customer = await app.Client("customer1@example.test");
        var agency = await app.Client("agency1@example.test");
        var booking = await Read<BookingDto>(await customer.PostAsJsonAsync("/api/v1/bookings",
            TenMillion() with { StartDate = clock.Fixed!.Value.Date.AddDays(days) }));
        (await agency.PostAsJsonAsync($"/api/v1/agency/bookings/{booking.Id}/decision", new BookingDecisionRequest("approve", null))).EnsureSuccessStatusCode();
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<TripOpsDbContext>();
            var row = await db.Bookings.SingleAsync(b => b.Id == booking.Id);
            row.Status = BookingStatus.Deposited;
            row.PaymentStatus = PaymentStatus.PartiallyPaid;
            db.PaymentTransactions.Add(new PaymentTransaction
            {
                BookingId = booking.Id, TransactionCode = $"TEST-DEP-{booking.Id}", PaymentMethod = "DEMO",
                Amount = 5000000m, Status = PaymentTransactionStatus.Success, PaidAt = clock.Fixed.Value
            });
            await db.SaveChangesAsync();
        }
        await Read<AgencyPayoutAccountDto>(await agency.PutAsJsonAsync("/api/v1/agency/payout-account",
            new PayoutAccountInput("Vietcombank", "0123 456 789", "Nguyễn Văn Đức")));
        return (await app.Client("admin1@example.test"), agency, booking);
    }

    private static async Task<AdvancePlanDto> Advance(HttpClient client, int bookingId, string path = "/api/v1/admin/settlements/advances") =>
        (await client.GetFromJsonAsync<List<AdvancePlanDto>>(path))!.Single(p => p.BookingId == bookingId);

    [Fact]
    public async Task Agency_gets_20_percent_after_72_hours_then_40_percent_and_the_final_settlement_subtracts_it()
    {
        var payout = new FakePayout();
        var start = Now();
        var clock = new TestClock { Fixed = start };
        using var app = SettlementApp(payout, clock); await app.Initialize();
        var (admin, agency, booking) = await DepositedBooking(app, clock, days: 40);

        // Trong 72 giờ khách được hủy miễn phí: chưa ứng.
        var waiting = await Advance(admin, booking.Id);
        Assert.Equal(0m, waiting.Due);
        Assert.Contains(waiting.Blockers, b => b.Contains("72 giờ"));
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync(
            $"/api/v1/admin/settlements/advances/{waiting.BookingAgencyId}/manual", new AdvanceManualRequest("FT-ADV-0", null))).StatusCode);

        // Hết 72 giờ, còn 36 ngày → phí hủy 20% → ứng 20% của 9.000.000đ (đã trừ phí sàn 10%).
        clock.Fixed = start.AddDays(4);
        var first = await Advance(admin, booking.Id);
        Assert.Equal((10000000m, 10m, 9000000m, 20m, 20m), (first.ShareAmount, first.FeePercent, first.NetShare, first.CancellationFeePercent, first.TargetPercent));
        Assert.Equal(1800000m, first.Due);
        Assert.Empty(first.Blockers);
        Assert.Equal(DateTime.SpecifyKind(booking.StartDate.Date.AddDays(-29).AddHours(-7), DateTimeKind.Utc), first.NextAt);
        var recorded = await Read<AdvancePlanDto>(await admin.PostAsJsonAsync(
            $"/api/v1/admin/settlements/advances/{first.BookingAgencyId}/manual", new AdvanceManualRequest("FT-ADV-1", "Ứng đợt 1")));
        Assert.Equal((1800000m, 0m), (recorded.Advanced, recorded.Due));
        Assert.Contains(recorded.Blockers, b => b.Contains("Đã ứng đủ mức 20%"));
        Assert.Equal(("Paid", "MANUAL", 1), (recorded.Advances.Single().Status, recorded.Advances.Single().Method, recorded.Advances.Single().Stage));

        // Còn 29 ngày → phí hủy 40% → lượt tự động ứng thêm 1.800.000đ qua payOS (tổng 40%).
        clock.Fixed = booking.StartDate.Date.AddDays(-29).AddHours(-6);
        var run = await Read<SettlementRunResult>(await admin.PostAsync("/api/v1/admin/settlements/run", null));
        Assert.Equal(1, run.Started);
        var order = Assert.Single(payout.ByKey.Values);
        Assert.Equal((1800000L, $"ADV-{first.BookingAgencyId}-2-1"), (order.Amount, order.ReferenceId));
        Assert.Contains((await Advance(admin, booking.Id)).Blockers, b => b.Contains("chờ payOS"));
        payout.Complete(order.ReferenceId, "FT-ADV-2");
        run = await Read<SettlementRunResult>(await admin.PostAsync("/api/v1/admin/settlements/run", null));
        Assert.Equal(0, run.Started);
        var mine = await Advance(agency, booking.Id, "/api/v1/agency/advances");
        Assert.Equal((3600000m, 40m), (mine.Advanced, mine.TargetPercent));
        Assert.Equal(["Paid", "Paid"], mine.Advances.Select(a => a.Status));

        // Tour kết thúc, khách trả đủ: quyết toán 9.000.000đ − 3.600.000đ đã ứng = 5.400.000đ.
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<TripOpsDbContext>();
            var row = await db.Bookings.SingleAsync(b => b.Id == booking.Id);
            row.Status = BookingStatus.Completed;
            await scope.ServiceProvider.GetRequiredService<AgencySettlementService>().MarkTourCompleted(row, default);
            await db.SaveChangesAsync();
        }
        await PayInFull(app, booking.Id);
        var settlement = await Settlement(admin, booking.Id);
        Assert.Equal((10000000m, 1000000m, 3600000m, 5400000m), (settlement.GrossAmount, settlement.PlatformFee, settlement.AdvancePaid, settlement.NetPayout));
        Assert.Contains((await Advance(admin, booking.Id)).Blockers, b => b.Contains("Tour đã khởi hành"));
    }

    [Fact]
    public async Task Advance_of_a_tour_the_agency_cancels_becomes_debt_taken_from_the_next_settlement()
    {
        var payout = new FakePayout();
        var start = Now();
        var clock = new TestClock { Fixed = start };
        using var app = SettlementApp(payout, clock); await app.Initialize();
        var (admin, _, cancelled) = await DepositedBooking(app, clock, days: 40);
        clock.Fixed = start.AddDays(4);
        var plan = await Advance(admin, cancelled.Id);
        await Read<AdvancePlanDto>(await admin.PostAsJsonAsync(
            $"/api/v1/admin/settlements/advances/{plan.BookingAgencyId}/manual", new AdvanceManualRequest("FT-ADV-1", null)));

        // Agency tự hủy: khách được hoàn đủ 5.000.000đ, 1.800.000đ đã ứng thành công nợ.
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<TripOpsDbContext>();
            var row = await db.Bookings.SingleAsync(b => b.Id == cancelled.Id);
            row.Status = BookingStatus.Cancelled;
            db.RefundRequests.Add(new RefundRequest
            {
                BookingId = cancelled.Id, RequestedBy = "agency1", Reason = BookingService.ReasonAgencyCancelled,
                OriginalPaidAmount = 5000000m, ApprovedRefundAmount = 5000000m, Status = RefundStatus.Completed
            });
            await db.SaveChangesAsync();
        }

        // Đơn hủy đã nhận tiền ứng vẫn hiện (để thấy công nợ); đơn hủy chưa ứng đồng nào thì không hiện.
        Assert.Contains((await admin.GetFromJsonAsync<List<AdvancePlanDto>>("/api/v1/admin/settlements/advances"))!, p => p.BookingId == cancelled.Id);

        // Còn nợ thì đơn khác của Agency chưa được ứng.
        var (_, _, blocked) = await DepositedBooking(app, clock, days: 40);
        clock.Fixed = clock.Fixed!.Value.AddDays(4);
        var held = await Advance(admin, blocked.Id);
        Assert.Equal((1800000m, 0m), (held.AgencyDebt, held.Due));
        Assert.Contains(held.Blockers, b => b.Contains("công nợ"));

        clock.Fixed = Now();
        var (_, _, other) = await CompletedTour(app, paid: true);
        var settlement = await Settlement(admin, other.Id);
        Assert.Equal((9000000m, 1800000m, 7200000m), (settlement.GrossAmount - settlement.PlatformFee, settlement.DebtDeduction, settlement.NetPayout));
        var paid = await Read<SettlementDto>(await admin.PostAsJsonAsync($"/api/v1/admin/settlements/{settlement.Id}/manual",
            new SettlementManualRequest("FT-SETTLE-1", null, null)));
        Assert.Equal((7200000m, 1800000m), (paid.NetPayout, paid.DebtDeduction));

        // Nợ đã trừ hết: đơn đang chờ lại được ứng.
        clock.Fixed = start.AddDays(8);
        var fresh = await Advance(admin, blocked.Id);
        Assert.Equal(0m, fresh.AgencyDebt);
        Assert.Equal(1800000m, fresh.Due);
    }

    [Fact]
    public async Task Cancelled_booking_without_an_advance_is_not_listed()
    {
        var clock = new TestClock { Fixed = Now() };
        using var app = SettlementApp(new FakePayout(), clock); await app.Initialize();
        var (admin, agency, booking) = await DepositedBooking(app, clock, days: 40);
        Assert.Contains((await agency.GetFromJsonAsync<List<AdvancePlanDto>>("/api/v1/agency/advances"))!, p => p.BookingId == booking.Id);
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<TripOpsDbContext>();
            (await db.Bookings.SingleAsync(b => b.Id == booking.Id)).Status = BookingStatus.Cancelled;
            await db.SaveChangesAsync();
        }
        Assert.DoesNotContain((await agency.GetFromJsonAsync<List<AdvancePlanDto>>("/api/v1/agency/advances"))!, p => p.BookingId == booking.Id);
        Assert.DoesNotContain((await admin.GetFromJsonAsync<List<AdvancePlanDto>>("/api/v1/admin/settlements/advances"))!, p => p.BookingId == booking.Id);
    }
}
