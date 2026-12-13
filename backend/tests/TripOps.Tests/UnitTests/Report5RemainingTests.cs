using System.Collections.Concurrent;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Bookings;
using TripOps.Service.Notifications;
using TripOps.Service.Payments;
using TripOps.Service.Settlements;

namespace TripOps.Tests;

public sealed partial class BookingFlowTests
{
    private static async Task SetDepositDeadline(App app, int bookingId, DateTime dueAt)
    {
        await InDb(app, async db =>
        {
            var deposit = await db.PaymentRequests.SingleAsync(p => p.BookingId == bookingId && p.Stage == "deposit");
            deposit.DueAt = dueAt;
            deposit.DueDate = dueAt.Date;
        });
    }

    private static async Task AssertOverdueSignRejected(Func<Task> action)
    {
        var (status, message) = await Rejects(action);
        Assert.Equal(409, status);
        Assert.StartsWith("Đơn đã quá hạn đợt cọc (", message);
        Assert.EndsWith("), không thể xác nhận đặt tour nữa. Vui lòng liên hệ công ty lữ hành.", message);
    }

    [Fact]
    public async Task F25_UTCID08_scheduled_fee_does_not_change_approval_fee()
    {
        using var app = await UtApp();
        await InDb(app, db =>
        {
            db.SystemCommissionConfigs.Add(new SystemCommissionConfig
            {
                Percentage = 15, AppliedFrom = DateTime.UtcNow.AddDays(3), CreatedBy = "admin1"
            });
            return Task.CompletedTask;
        });
        var booking = await Book(app);
        await Decide(app, booking.Id, "approve");
        Assert.Equal(BookingStatus.Confirmed, await BookingState(app, booking.Id));
        Assert.Equal(10m, await InDb(app, db => db.BookingAgencies
            .Where(a => a.BookingId == booking.Id).Select(a => a.FeePercent).SingleAsync()));
        Assert.True(await InDb(app, db => db.PaymentRequests.AnyAsync(p => p.BookingId == booking.Id)));
        Assert.True(await InDb(app, db => db.BookingContracts.AnyAsync(c => c.BookingId == booking.Id)));
    }

    [Fact]
    public async Task F26_UTCID07_overdue_unpaid_booking_cannot_start_sign_session()
    {
        using var app = await UtApp();
        var booking = await Approved(app);
        await SetDepositDeadline(app, booking.Id, DateTime.UtcNow.AddMinutes(-1));
        await AssertOverdueSignRejected(() => StartSign(app, booking.Id));
    }

    [Fact]
    public async Task F27_UTCID08_overdue_unpaid_booking_cannot_receive_sign_otp()
    {
        var (app, clock, token, bookingId) = await SignSession();
        using (app)
        {
            await SetDepositDeadline(app, bookingId, clock.Fixed!.Value.AddMinutes(-1));
            await AssertOverdueSignRejected(() => SendOtp(app, token));
        }
    }

    [Fact]
    public async Task F28_UTCID11_overdue_unpaid_booking_cannot_complete_web_sign()
    {
        var (app, clock, token, bookingId) = await SignSession();
        using (app)
        {
            var otp = (await SendOtp(app, token)).DevelopmentOtp!;
            await SetDepositDeadline(app, bookingId, clock.Fixed!.Value.AddMinutes(-1));
            await AssertOverdueSignRejected(() => Sign(app, token, otp));
        }
    }

    [Fact]
    public async Task F35_UTCID06_completion_retains_fee_locked_at_approval()
    {
        using var app = await UtApp();
        var booking = await StartedBookingForCompletion(app);
        Assert.Equal(10m, await InDb(app, db => db.BookingAgencies
            .Where(a => a.BookingId == booking.Id).Select(a => a.FeePercent).SingleAsync()));
        await InDb(app, db =>
        {
            db.SystemCommissionConfigs.Add(new SystemCommissionConfig
            {
                Percentage = 15, AppliedFrom = DateTime.UtcNow.AddMinutes(-1), CreatedBy = "admin1"
            });
            return Task.CompletedTask;
        });
        await ResolveAllAssignments(app, booking.Id);
        Assert.True(await TryCompleteTour(app, booking.Id));
        var allocation = await InDb(app, db => db.BookingAgencies.SingleAsync(a => a.BookingId == booking.Id));
        Assert.Equal(SettlementStatus.Ready, allocation.SettlementStatus);
        Assert.Equal(10m, allocation.FeePercent);
    }

    private sealed class FeeEmail : EmailSender
    {
        public ConcurrentQueue<string> Sent { get; } = new();

        public FeeEmail() : base(new SmtpOptions(), NullLogger<EmailSender>.Instance) { }

        public override bool IsConfigured => true;

        public override Task Send(string to, string subject, string htmlBody, CancellationToken ct)
        {
            Sent.Enqueue(to);
            return Task.CompletedTask;
        }
    }

    private static async Task<(App App, TestClock Clock, FeeEmail Email)> FeeScenario(bool withPending = false)
    {
        var clock = new TestClock { Fixed = DateTime.UtcNow };
        var email = new FeeEmail();
        var app = await UtApp(builder =>
        {
            WithClock(clock)(builder);
            builder.ConfigureServices(services => services.AddSingleton<EmailSender>(email));
        });
        await AddUser(app, "agency3", UserRole.TravelAgency, status: UserStatus.Inactive);
        if (withPending)
            await InDb(app, db =>
            {
                db.SystemCommissionConfigs.Add(new SystemCommissionConfig
                {
                    Percentage = 15, AppliedFrom = clock.Fixed!.Value.AddDays(3), CreatedBy = "admin1"
                });
                return Task.CompletedTask;
            });
        return (app, clock, email);
    }

    private static Task<PlatformFeeDto> SaveFee(App app, decimal percent) =>
        Use<AgencySettlementService, PlatformFeeDto>(app, service =>
            service.SavePlatformFee("admin1", new PlatformFeeInput(percent), default));

    private static async Task AssertFeeNoticeSent(App app, FeeEmail email)
    {
        var recipients = await InDb(app, db => db.WorkflowNotifications
            .Select(n => n.UserId).OrderBy(id => id).ToArrayAsync());
        Assert.Equal(["agency1", "agency2"], recipients);
        Assert.True(SpinWait.SpinUntil(() => email.Sent.Count == 2, TimeSpan.FromSeconds(5)));
        Assert.Equal(["agency1@example.test", "agency2@example.test"], email.Sent.OrderBy(x => x).ToArray());
    }

    private static async Task AssertScheduledFee(App app, TestClock clock, FeeEmail email, decimal percent)
    {
        var result = await SaveFee(app, percent);
        Assert.Equal(10m, result.CommissionPercent);
        Assert.Equal(percent, result.UpcomingPercent);
        Assert.Equal(clock.Fixed!.Value.AddDays(3), result.UpcomingFrom);
        var row = await InDb(app, db => db.SystemCommissionConfigs.SingleAsync());
        Assert.Equal((percent, true), (row.Percentage, row.IsActive));
        await AssertFeeNoticeSent(app, email);
    }

    [Fact]
    public async Task F53_UTCID01_new_fee_is_scheduled_for_three_days_later_and_agencies_notified()
    {
        var (app, clock, email) = await FeeScenario();
        using (app) await AssertScheduledFee(app, clock, email, 15m);
    }

    [Fact]
    public async Task F53_UTCID02_entering_current_fee_cancels_pending_change()
    {
        var (app, _, email) = await FeeScenario(withPending: true);
        using (app)
        {
            var result = await SaveFee(app, 10m);
            Assert.Equal(10m, result.CommissionPercent);
            Assert.Null(result.UpcomingPercent);
            Assert.Null(result.UpcomingFrom);
            Assert.False((await InDb(app, db => db.SystemCommissionConfigs.SingleAsync())).IsActive);
            await AssertFeeNoticeSent(app, email);
        }
    }

    [Fact]
    public async Task F53_UTCID03_entering_already_scheduled_fee_does_not_save_or_notify()
    {
        var (app, _, email) = await FeeScenario(withPending: true);
        using (app)
        {
            var result = await SaveFee(app, 15m);
            Assert.Equal((10m, 15m), (result.CommissionPercent, result.UpcomingPercent));
            Assert.Single(await InDb(app, db => db.SystemCommissionConfigs.ToListAsync()));
            Assert.Empty(await InDb(app, db => db.WorkflowNotifications.ToListAsync()));
            Assert.Empty(email.Sent);
        }
    }

    [Fact]
    public async Task F53_UTCID04_zero_percent_is_valid()
    {
        var (app, clock, email) = await FeeScenario();
        using (app) await AssertScheduledFee(app, clock, email, 0m);
    }

    [Fact]
    public async Task F53_UTCID05_hundred_percent_is_valid()
    {
        var (app, clock, email) = await FeeScenario();
        using (app) await AssertScheduledFee(app, clock, email, 100m);
    }

    private static async Task AssertInvalidFeeRejected(decimal percent)
    {
        var (app, _, email) = await FeeScenario();
        using (app)
        {
            Assert.Equal((422, "Phí sàn phải từ 0 đến 100%."), await Rejects(() => SaveFee(app, percent)));
            Assert.Empty(await InDb(app, db => db.SystemCommissionConfigs.ToListAsync()));
            Assert.Empty(await InDb(app, db => db.WorkflowNotifications.ToListAsync()));
            Assert.Empty(email.Sent);
        }
    }

    [Fact]
    public Task F53_UTCID06_fee_above_hundred_is_rejected() => AssertInvalidFeeRejected(101m);

    [Fact]
    public Task F53_UTCID07_negative_fee_is_rejected() => AssertInvalidFeeRejected(-1m);

    private static async Task<(App App, TestClock Clock, int BookingId)> OverdueScenario(
        bool approved = true, bool pastDue = true, bool paid = false, bool openLink = false, bool assignGuide = false)
    {
        var clock = new TestClock { Fixed = DateTime.UtcNow };
        var app = await UtApp(WithClock(clock));
        var booking = approved ? await Approved(app) : await Book(app);
        await InDb(app, async db =>
        {
            if (approved)
            {
                var request = await db.PaymentRequests.SingleAsync(p => p.BookingId == booking.Id && p.Stage == "deposit");
                request.DueAt = clock.Fixed!.Value.AddMinutes(pastDue ? -1 : 1);
                request.DueDate = request.DueAt.Value.Date;
            }
            if (paid)
                db.PaymentTransactions.Add(new PaymentTransaction
                {
                    BookingId = booking.Id, TransactionCode = "UNIT-PAID-001", Amount = 1000000m,
                    PaymentMethod = "MANUAL", Status = PaymentTransactionStatus.Success
                });
            if (openLink)
                db.PaymentTransactions.Add(new PaymentTransaction
                {
                    BookingId = booking.Id, TransactionCode = "UNIT-LINK-001", Amount = 1000000m,
                    PaymentMethod = "PAYOS", Status = PaymentTransactionStatus.Pending,
                    ExpiresAt = clock.Fixed!.Value.AddMinutes(15), CheckoutUrl = "https://example.test/pay"
                });
            if (assignGuide)
                db.BookingAssignedGuides.Add(new BookingAssignedGuide
                {
                    BookingId = booking.Id, GuideId = "guide1", AgencyId = "agency1"
                });
        });
        return (app, clock, booking.Id);
    }

    private static Task<int> CancelOverdue(App app) =>
        Use<BookingService, int>(app, service => service.CancelOverdueUnpaid(default));

    private static async Task AssertUnchangedAfterOverdueRun(App app, int bookingId, BookingStatus status)
    {
        Assert.Equal(0, await CancelOverdue(app));
        var booking = await InDb(app, db => db.Bookings.SingleAsync(b => b.Id == bookingId));
        Assert.Equal(status, booking.Status);
        Assert.Null(booking.CancelReason);
    }

    [Fact]
    public async Task F54_UTCID01_overdue_unpaid_booking_is_cancelled_and_parties_notified()
    {
        var (app, _, bookingId) = await OverdueScenario(assignGuide: true);
        using (app)
        {
            Assert.Equal(1, await CancelOverdue(app));
            var booking = await InDb(app, db => db.Bookings.SingleAsync(b => b.Id == bookingId));
            Assert.Equal(BookingStatus.Cancelled, booking.Status);
            Assert.StartsWith("Quá hạn đợt cọc (", booking.CancelReason);
            Assert.EndsWith(") mà chưa thanh toán", booking.CancelReason);
            Assert.Equal(0, await InDb(app, db => db.PaymentRequests.CountAsync(p =>
                p.BookingId == bookingId && (p.Status == PaymentRequestStatus.Pending || p.Status == PaymentRequestStatus.Overdue))));
            Assert.True(await InDb(app, db => db.WorkflowNotifications.AnyAsync(n => n.UserId == "customer1" && n.Message.Contains("đã tự hủy"))));
            Assert.True(await InDb(app, db => db.WorkflowNotifications.AnyAsync(n => n.UserId == "agency1" && n.Message.Contains("đã tự hủy"))));
            Assert.True(await InDb(app, db => db.WorkflowNotifications.AnyAsync(n => n.UserId == "guide1" && n.Message.Contains("đã bị hủy"))));
        }
    }

    [Fact]
    public async Task F54_UTCID02_booking_with_money_paid_is_not_auto_cancelled()
    {
        var (app, _, bookingId) = await OverdueScenario(paid: true);
        using (app) await AssertUnchangedAfterOverdueRun(app, bookingId, BookingStatus.Confirmed);
    }

    [Fact]
    public async Task F54_UTCID03_open_payos_link_prevents_auto_cancellation()
    {
        var (app, _, bookingId) = await OverdueScenario(openLink: true);
        using (app) await AssertUnchangedAfterOverdueRun(app, bookingId, BookingStatus.Confirmed);
    }

    [Fact]
    public async Task F54_UTCID04_not_yet_due_booking_is_not_auto_cancelled()
    {
        var (app, _, bookingId) = await OverdueScenario(pastDue: false);
        using (app) await AssertUnchangedAfterOverdueRun(app, bookingId, BookingStatus.Confirmed);
    }

    [Fact]
    public async Task F54_UTCID05_pending_booking_is_not_auto_cancelled()
    {
        var (app, _, bookingId) = await OverdueScenario(approved: false);
        using (app) await AssertUnchangedAfterOverdueRun(app, bookingId, BookingStatus.Pending);
    }
}
