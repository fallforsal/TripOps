using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Bookings;
using TripOps.Service.Settlements;
using TripOps.Service.Tours;

namespace TripOps.Tests;

// Unit test Report5 cho các luồng mới:
//  - yêu cầu thiết kế mở: khách gửi mọi Agency (F-20), Agency nhận (F-21), gửi lộ trình và giá (F-46), khách chọn (F-47);
//  - ứng trước (F-48), ký quỹ (F-49, F-55), hoàn tiền ứng (F-56, F-57), xử lý vi phạm (F-58), quét hạn (F-59).
// Tên test: F{mã function}_UTCID{số}_{mô tả} — khớp cột UTCID trong file Report5_Unit_Test.
public sealed partial class TourFlowTests
{
    private static async Task<T> Open<T>(App app, Func<OpenTourRequestService, Task<T>> action)
    {
        using var scope = app.Services.CreateScope();
        return await action(scope.ServiceProvider.GetRequiredService<OpenTourRequestService>());
    }

    private static async Task<(int Status, string Message)> OpenRejects<T>(App app, Func<OpenTourRequestService, Task<T>> action)
    {
        try { await Open(app, action); }
        catch (Exception e) when (e.GetType().GetProperty("Status")?.GetValue(e) is int status) { return (status, e.Message); }
        throw new Xunit.Sdk.XunitException("Expected a business exception but the call succeeded.");
    }

    private static async Task<App> OpenApp() { var app = new App(withCloudinary: true); await app.Initialize(); return app; }

    private static CreateOpenRequestInput OpenInput(int days = 20, decimal? budget = 2000000m, TourConfiguration? plan = null, string? province = null) =>
        new("Khách đoàn", "customer@example.test", "0900000000", DateTime.UtcNow.Date.AddDays(days), 20, plan ?? Complete(),
            BudgetPerPerson: budget, DepartureProvinceCode: province, HotelStars: "3 sao");

    private static async Task<int> OpenRequest(App app) => (await Open(app, s => s.Create("customer", OpenInput(), default))).Id;

    private static async Task<int> AcceptedOffer(App app, string agency = "agency")
    {
        var id = await OpenRequest(app);
        await Open(app, s => s.Accept(agency, id, default));
        return id;
    }

    private static Task<OpenRequestDto> PriceOffer(App app, int id, decimal price = 2100000m, string agency = "agency") =>
        Open(app, s => s.SavePlan(agency, id, new OpenPlanInput(Complete() with { BasePrice = price }), default));

    private static async Task<int> SentOffer(App app)
    {
        var id = await AcceptedOffer(app);
        await PriceOffer(app, id);
        await Open(app, s => s.Send("agency", id, default));
        return id;
    }

    private static Task SetDeposit(App app, decimal required, decimal balance) => app.Inspect(async db =>
    {
        var profile = await db.BusinessProfiles.SingleAsync(p => p.UserId == "agency");
        (profile.DepositRequired, profile.DepositBalance) = (required, balance);
        await db.SaveChangesAsync();
    });

    private static Task CloseRequest(App app, int id) => app.Inspect(async db =>
    {
        (await db.TourDesignRequests.SingleAsync(r => r.Id == id)).Status = CustomRequestStatus.Closed;
        await db.SaveChangesAsync();
    });

    // ============================================================ F-20 OpenTourRequestService.Create

    [Fact]
    public async Task F20_UTCID01_customer_sends_open_request_to_every_approved_agency()
    {
        await using var app = await OpenApp();
        var request = await Open(app, s => s.Create("customer", OpenInput(), default));
        Assert.Equal(("open", ""), (request.Status, request.AgencyId));
        await app.Inspect(async db => Assert.Equal(new[] { "agency", "other" },
            await db.WorkflowNotifications.Where(n => n.RequestId == request.Id).Select(n => n.UserId).OrderBy(u => u).ToArrayAsync()));
    }

    [Fact]
    public async Task F20_UTCID02_agency_account_cannot_send_a_request()
    {
        await using var app = await OpenApp();
        Assert.Equal((403, "Cần tài khoản khách hàng."), await OpenRejects(app, s => s.Create("agency", OpenInput(), default)));
    }

    [Fact]
    public async Task F20_UTCID03_departure_in_7_days_is_too_soon()
    {
        await using var app = await OpenApp();
        Assert.Equal((422, "Ngày khởi hành phải sau ít nhất 8 ngày để các công ty kịp báo giá."),
            await OpenRejects(app, s => s.Create("customer", OpenInput(days: 7), default)));
    }

    [Fact]
    public async Task F20_UTCID04_departure_in_exactly_8_days_is_accepted()
    {
        await using var app = await OpenApp();
        Assert.Equal("open", (await Open(app, s => s.Create("customer", OpenInput(days: 8), default))).Status);
    }

    [Fact]
    public async Task F20_UTCID05_plan_without_itinerary_is_rejected()
    {
        await using var app = await OpenApp();
        Assert.Equal((422, "Phương án chưa có lịch trình."),
            await OpenRejects(app, s => s.Create("customer", OpenInput(plan: Complete() with { Timelines = [] }), default)));
    }

    [Fact]
    public async Task F20_UTCID06_unknown_departure_province_is_rejected()
    {
        await using var app = await OpenApp();
        Assert.Equal((422, "Tỉnh/thành khởi hành không hợp lệ."),
            await OpenRejects(app, s => s.Create("customer", OpenInput(province: "XYZ"), default)));
    }

    [Fact]
    public async Task F20_UTCID07_plan_longer_than_14_days_is_rejected()
    {
        await using var app = await OpenApp();
        Assert.Equal((422, "Số ngày của phương án không hợp lệ."),
            await OpenRejects(app, s => s.Create("customer", OpenInput(plan: Complete() with { DurationDays = 15 }), default)));
    }

    [Fact]
    public async Task F20_UTCID08_budget_below_100000_is_rejected()
    {
        await using var app = await OpenApp();
        Assert.Equal((422, "Vui lòng cho biết ngân sách mỗi khách."),
            await OpenRejects(app, s => s.Create("customer", OpenInput(budget: 99999m), default)));
    }

    [Fact]
    public async Task F20_UTCID09_fourth_open_request_is_rejected()
    {
        await using var app = await OpenApp();
        for (var i = 0; i < 3; i++) await OpenRequest(app);
        Assert.Equal((422, "Bạn đang có 3 yêu cầu mở. Hãy chọn công ty hoặc hủy bớt trước khi gửi thêm."),
            await OpenRejects(app, s => s.Create("customer", OpenInput(), default)));
    }

    // ============================================================ F-21 OpenTourRequestService.Accept

    [Fact]
    public async Task F21_UTCID01_agency_accepts_and_sees_the_customer_contact()
    {
        await using var app = await OpenApp();
        var id = await OpenRequest(app);
        var accepted = await Open(app, s => s.Accept("agency", id, default));
        Assert.Equal(("accepted", "0900000000", "customer@example.test"), (accepted.State, accepted.ContactPhone, accepted.ContactEmail));
    }

    [Fact]
    public async Task F21_UTCID02_missing_request_is_not_found()
    {
        await using var app = await OpenApp();
        Assert.Equal((404, "Không tìm thấy yêu cầu."), await OpenRejects(app, s => s.Accept("agency", 9999, default)));
    }

    [Fact]
    public async Task F21_UTCID03_agency_waiting_for_approval_is_refused()
    {
        await using var app = await OpenApp();
        var id = await OpenRequest(app);
        Assert.Equal(403, (await OpenRejects(app, s => s.Accept("pending", id, default))).Status);
    }

    [Fact]
    public async Task F21_UTCID04_closed_request_cannot_be_accepted()
    {
        await using var app = await OpenApp();
        var id = await OpenRequest(app);
        await CloseRequest(app, id);
        Assert.Equal((422, "Yêu cầu đã đóng."), await OpenRejects(app, s => s.Accept("agency", id, default)));
    }

    [Fact]
    public async Task F21_UTCID05_deposit_one_dong_short_is_refused()
    {
        await using var app = await OpenApp();
        var id = await OpenRequest(app);
        await SetDeposit(app, 5000000m, 4999999m);
        var (status, message) = await OpenRejects(app, s => s.Accept("agency", id, default));
        Assert.Equal(409, status);
        Assert.StartsWith("Bạn cần nộp đủ ký quỹ", message);
    }

    [Fact]
    public async Task F21_UTCID06_deposit_exactly_at_the_required_level_is_enough()
    {
        await using var app = await OpenApp();
        var id = await OpenRequest(app);
        await SetDeposit(app, 5000000m, 5000000m);
        Assert.Equal("accepted", (await Open(app, s => s.Accept("agency", id, default))).State);
    }

    [Fact]
    public async Task F21_UTCID07_accepting_twice_keeps_one_offer()
    {
        await using var app = await OpenApp();
        var id = await AcceptedOffer(app);
        Assert.Equal("accepted", (await Open(app, s => s.Accept("agency", id, default))).State);
        await app.Inspect(async db => Assert.Equal(1, await db.TourRequestOffers.CountAsync(o => o.TourDesignRequestId == id)));
    }

    [Fact]
    public async Task F21_UTCID08_request_older_than_7_days_is_closed()
    {
        await using var app = await OpenApp();
        var id = await OpenRequest(app);
        await app.Inspect(async db =>
        {
            (await db.TourDesignRequests.SingleAsync(r => r.Id == id)).CreatedAt = DateTime.UtcNow.AddDays(-7).AddMinutes(-1);
            await db.SaveChangesAsync();
        });
        Assert.Equal((422, "Yêu cầu đã đóng."), await OpenRejects(app, s => s.Accept("agency", id, default)));
    }

    // ============================================================ F-46 OpenTourRequestService.Send

    [Fact]
    public async Task F46_UTCID01_agency_sends_itinerary_and_price_to_the_customer()
    {
        await using var app = await OpenApp();
        var id = await AcceptedOffer(app);
        await PriceOffer(app, id);
        var sent = await Open(app, s => s.Send("agency", id, default));
        Assert.Equal(("sent", 2100000m), (sent.State, sent.MyPricePerGuest));
        await app.Inspect(async db => Assert.Contains(await db.WorkflowNotifications.Where(n => n.UserId == "customer").Select(n => n.Message).ToListAsync(),
            m => m.Contains("đã gửi lộ trình cho yêu cầu") && m.Contains("(bản 1)")));
    }

    [Fact]
    public async Task F46_UTCID02_missing_request_is_not_found()
    {
        await using var app = await OpenApp();
        Assert.Equal((404, "Không tìm thấy yêu cầu."), await OpenRejects(app, s => s.Send("agency", 9999, default)));
    }

    [Fact]
    public async Task F46_UTCID03_agency_must_accept_first()
    {
        await using var app = await OpenApp();
        var id = await OpenRequest(app);
        Assert.Equal((422, "Bấm \"Nhận\" yêu cầu trước khi gửi."), await OpenRejects(app, s => s.Send("agency", id, default)));
    }

    [Fact]
    public async Task F46_UTCID04_offer_without_price_cannot_be_sent()
    {
        await using var app = await OpenApp();
        var id = await AcceptedOffer(app);
        Assert.Equal((422, "Phiên bản v1 chưa có giá mỗi khách. Hãy mở lộ trình, điền giá ở tab Bảng giá rồi lưu trước khi gửi."),
            await OpenRejects(app, s => s.Send("agency", id, default)));
    }

    [Fact]
    public async Task F46_UTCID05_unknown_version_is_not_found()
    {
        await using var app = await OpenApp();
        var id = await AcceptedOffer(app);
        await PriceOffer(app, id);
        Assert.Equal((404, "Không tìm thấy phiên bản v9."), await OpenRejects(app, s => s.Send("agency", id, default, 9)));
    }

    [Fact]
    public async Task F46_UTCID06_closed_request_cannot_receive_an_offer()
    {
        await using var app = await OpenApp();
        var id = await AcceptedOffer(app);
        await PriceOffer(app, id);
        await CloseRequest(app, id);
        Assert.Equal((422, "Yêu cầu đã đóng."), await OpenRejects(app, s => s.Send("agency", id, default)));
    }

    [Fact]
    public async Task F46_UTCID07_agency_can_send_a_new_price_again()
    {
        await using var app = await OpenApp();
        var id = await SentOffer(app);
        await PriceOffer(app, id, 1950000m);
        Assert.Equal(1950000m, (await Open(app, s => s.Send("agency", id, default))).MyPricePerGuest);
        await app.Inspect(async db => Assert.Contains(await db.WorkflowNotifications.Where(n => n.UserId == "customer").Select(n => n.Message).ToListAsync(),
            m => m.Contains("đã gửi lại lộ trình cho yêu cầu") && m.Contains("(bản 1)")));
    }

    // ============================================================ F-47 OpenTourRequestService.Choose

    private static Task<DesignRequestDto> ChooseAgency(App app, int id, string agency = "agency", string actor = "customer") =>
        Open(app, s => s.Choose(actor, id, new ChooseOfferInput(agency), default));

    [Fact]
    public async Task F47_UTCID01_customer_chooses_one_agency_and_the_others_are_declined()
    {
        await using var app = await OpenApp();
        var id = await SentOffer(app);
        await Open(app, s => s.Accept("other", id, default));
        var chosen = await ChooseAgency(app, id);
        Assert.Equal("agency", chosen.AgencyId);
        Assert.NotNull(chosen.DesignedTourId);
        await app.Inspect(async db => Assert.Equal(new[] { ("agency", "selected"), ("other", "declined") },
            (await db.TourRequestOffers.Where(o => o.TourDesignRequestId == id).OrderBy(o => o.AgencyId).ToListAsync()).Select(o => (o.AgencyId, o.Status))));
    }

    [Fact]
    public async Task F47_UTCID02_missing_request_is_not_found()
    {
        await using var app = await OpenApp();
        Assert.Equal((404, "Không tìm thấy yêu cầu."), await OpenRejects(app, s => s.Choose("customer", 9999, new ChooseOfferInput("agency"), default)));
    }

    [Fact]
    public async Task F47_UTCID03_agency_that_did_not_join_cannot_be_chosen()
    {
        await using var app = await OpenApp();
        var id = await SentOffer(app);
        Assert.Equal((422, "Công ty này chưa tham gia yêu cầu."), await OpenRejects(app, s => s.Choose("customer", id, new ChooseOfferInput("other"), default)));
    }

    [Fact]
    public async Task F47_UTCID04_agency_without_a_sent_offer_cannot_be_chosen()
    {
        await using var app = await OpenApp();
        var id = await AcceptedOffer(app);
        await PriceOffer(app, id);
        Assert.Equal((422, "Chỉ chọn được công ty đã gửi lộ trình và giá."), await OpenRejects(app, s => s.Choose("customer", id, new ChooseOfferInput("agency"), default)));
    }

    [Fact]
    public async Task F47_UTCID05_banned_agency_cannot_be_chosen()
    {
        await using var app = await OpenApp();
        var id = await SentOffer(app);
        await app.Inspect(async db => { (await db.Users.SingleAsync(u => u.Id == "agency")).Status = UserStatus.Banned; await db.SaveChangesAsync(); });
        Assert.Equal((422, "Công ty này hiện không nhận yêu cầu."), await OpenRejects(app, s => s.Choose("customer", id, new ChooseOfferInput("agency"), default)));
    }

    [Fact]
    public async Task F47_UTCID06_customer_can_choose_only_once()
    {
        await using var app = await OpenApp();
        var id = await SentOffer(app);
        await ChooseAgency(app, id);
        Assert.Equal((422, "Yêu cầu đã đóng hoặc bạn đã chọn công ty."), await OpenRejects(app, s => s.Choose("customer", id, new ChooseOfferInput("agency"), default)));
    }

    [Fact]
    public async Task F47_UTCID07_agency_account_cannot_choose()
    {
        await using var app = await OpenApp();
        var id = await SentOffer(app);
        Assert.Equal((403, "Cần tài khoản khách hàng."), await OpenRejects(app, s => s.Choose("agency", id, new ChooseOfferInput("agency"), default)));
    }
}

public sealed partial class BookingFlowTests
{
    private const string Ag = "agency1";

    private static async Task<(App App, TestClock Clock)> MoneyApp()
    {
        var clock = new TestClock { Fixed = Now() };
        var app = SettlementApp(new FakePayout(), clock);
        await app.Initialize();
        return (app, clock);
    }

    private static Task<int> ShareId(App app, int bookingId) => InDb(app, db => db.BookingAgencies.Where(a => a.BookingId == bookingId).Select(a => a.Id).SingleAsync());

    private static Task<AdvancePlanDto> RecordAdvance(App app, int shareId, string code = "FT-ADV-1") =>
        Use<AgencySettlementService, AdvancePlanDto>(app, s => s.AdvanceRecordManual("admin1", shareId, new AdvanceManualRequest(code, null), default));

    private static Task<AgencyLiabilityDto> Liab(App app, Func<AgencyLiabilityService, Task<AgencyLiabilityDto>> action) =>
        Use<AgencyLiabilityService, AgencyLiabilityDto>(app, action);

    private static Task<AgencyLiabilityDto> PayDeposit(App app, decimal? amount, string code = "FT-KQ-1") =>
        Liab(app, s => s.RecordDeposit("admin1", Ag, new LiabilityManualInput(code, amount), default));

    private static Task<AgencyLiabilityRunDto> RunCheck(App app) => Use<AgencyLiabilityService, AgencyLiabilityRunDto>(app, s => s.Run(default));

    /// <summary>Đơn 10.000.000đ khởi hành sau 40 ngày, Agency đã được ứng 1.800.000đ, rồi khách hoặc Agency hủy: trả về khoản phải hoàn.</summary>
    private static async Task<(int BookingId, int RepaymentId, DateTime DueAt)> Owed(App app, TestClock clock, bool byAgency)
    {
        var (_, _, booking, _) = await AdvancedBooking(app, clock);
        if (byAgency) await Use<BookingService, BookingDto>(app, s => s.AgencyCancel(Ag, booking.Id, new BookingCancellationRequest("Không đủ xe"), default));
        else await Use<BookingService, BookingDto>(app, s => s.RequestCustomerCancellation("customer1", booking.Id, CancelRequest(), default));
        var row = await InDb(app, db => db.AgencyRepayments.SingleAsync(r => r.BookingId == booking.Id));
        return (booking.Id, row.Id, row.DueAt);
    }

    private static Task<string> RepaymentState(App app, int id) => InDb(app, db => db.AgencyRepayments.Where(r => r.Id == id).Select(r => r.Status).SingleAsync());

    // ============================================================ F-37 (bổ sung) Agency hủy khi đang giữ tiền ứng

    [Fact]
    public async Task F37_UTCID08_agency_holding_an_advance_must_repay_within_48_hours_first()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: true);
        Assert.Equal(BookingStatus.Deposited, await BookingState(app, owed.BookingId));
        var row = await InDb(app, db => db.AgencyRepayments.SingleAsync(r => r.Id == owed.RepaymentId));
        Assert.Equal(("agency_cancel", "pending", 1800000m, clock.Fixed!.Value.AddHours(48)), (row.Kind, row.Status, row.Amount, row.DueAt));
    }

    // ============================================================ F-48 AgencySettlementService.AdvanceRecordManual

    [Fact]
    public async Task F48_UTCID01_after_72_hours_the_agency_gets_20_percent()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var (_, _, booking) = await DepositedBooking(app, clock, days: 40);
        clock.Fixed = clock.Fixed!.Value.AddHours(73);
        var plan = await RecordAdvance(app, await ShareId(app, booking.Id));
        Assert.Equal((1800000m, 0m), (plan.Advanced, plan.Due));
    }

    [Fact]
    public async Task F48_UTCID02_rush_tour_gets_40_percent_immediately()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var (_, _, booking) = await DepositedBooking(app, clock, days: 10);
        Assert.Equal(3600000m, (await RecordAdvance(app, await ShareId(app, booking.Id))).Advanced);
    }

    [Fact]
    public async Task F48_UTCID03_departure_in_14_days_is_still_a_rush_tour()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        clock.Fixed = clock.Fixed!.Value.Date.AddHours(3);
        var (_, _, booking) = await DepositedBooking(app, clock, days: 14);
        Assert.Equal(3600000m, (await RecordAdvance(app, await ShareId(app, booking.Id))).Advanced);
    }

    [Fact]
    public async Task F48_UTCID04_departure_in_15_days_waits_for_72_hours()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        clock.Fixed = clock.Fixed!.Value.Date.AddHours(3);
        var (_, _, booking) = await DepositedBooking(app, clock, days: 15);
        var share = await ShareId(app, booking.Id);
        var (status, message) = await Rejects(() => RecordAdvance(app, share));
        Assert.Equal(409, status);
        Assert.StartsWith("Chưa hết 72 giờ khách được hủy miễn phí", message);
    }

    [Fact]
    public async Task F48_UTCID05_same_level_cannot_be_advanced_twice()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var (_, _, booking, _) = await AdvancedBooking(app, clock);
        var share = await ShareId(app, booking.Id);
        Assert.Equal((409, "Đã ứng đủ mức 20% hiện tại."), await Rejects(() => RecordAdvance(app, share, "FT-ADV-2")));
    }

    [Fact]
    public async Task F48_UTCID06_missing_agency_share_is_not_found()
    {
        var (app, _) = await MoneyApp();
        using var __ = app;
        Assert.Equal(404, (await Rejects(() => RecordAdvance(app, 9999))).Status);
    }

    [Fact]
    public async Task F48_UTCID07_unpaid_booking_gets_no_advance()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var (_, _, booking) = await DepositedBooking(app, clock, days: 40);
        await SetBookingStatus(app, booking.Id, BookingStatus.Pending);
        var share = await ShareId(app, booking.Id);
        Assert.Equal((409, "Khách chưa đặt cọc."), await Rejects(() => RecordAdvance(app, share)));
    }

    // ============================================================ F-49 AgencyLiabilityService.RecordDeposit

    private static Task Require(App app, decimal amount) =>
        Liab(app, s => s.SetRequired("admin1", Ag, new DepositRequiredInput(amount), default));

    [Fact]
    public async Task F49_UTCID01_blank_amount_records_exactly_the_missing_part()
    {
        var (app, _) = await MoneyApp();
        using var __ = app;
        await Require(app, 5000000m);
        var paid = await PayDeposit(app, null);
        Assert.Equal((5000000m, 0m, true), (paid.DepositBalance, paid.DepositShortfall, paid.DepositOk));
    }

    [Fact]
    public async Task F49_UTCID02_one_dong_short_is_not_enough()
    {
        var (app, _) = await MoneyApp();
        using var __ = app;
        await Require(app, 5000000m);
        var paid = await PayDeposit(app, 4999999m);
        Assert.Equal((4999999m, 1m, false), (paid.DepositBalance, paid.DepositShortfall, paid.DepositOk));
    }

    [Fact]
    public async Task F49_UTCID03_several_deposits_are_added_up()
    {
        var (app, _) = await MoneyApp();
        using var __ = app;
        await Require(app, 5000000m);
        await PayDeposit(app, 2000000m);
        var paid = await PayDeposit(app, 3000000m, "FT-KQ-2");
        Assert.Equal((5000000m, true, 2), (paid.DepositBalance, paid.DepositOk, paid.Deposits.Count));
    }

    [Fact]
    public async Task F49_UTCID04_blank_amount_when_nothing_is_missing_is_rejected()
    {
        var (app, _) = await MoneyApp();
        using var __ = app;
        Assert.Equal((422, "Nhập số tiền Agency đã nộp."), await Rejects(() => PayDeposit(app, null)));
    }

    [Fact]
    public async Task F49_UTCID05_account_without_business_profile_is_not_found()
    {
        var (app, _) = await MoneyApp();
        using var __ = app;
        Assert.Equal((404, "Agency chưa có hồ sơ doanh nghiệp."), await Rejects(() =>
            Liab(app, s => s.RecordDeposit("admin1", "customer1", new LiabilityManualInput("FT-KQ-1", 1000000m), default))));
    }

    // ============================================================ F-55 AgencyLiabilityService.RequestDepositRefund

    private static Task<AgencyLiabilityDto> AskRefund(App app, string agency = Ag) =>
        Liab(app, s => s.RequestDepositRefund(agency, new DepositRefundInput("Ngừng hoạt động"), default));

    [Fact]
    public async Task F55_UTCID01_agency_without_bookings_or_debt_can_request_the_whole_balance()
    {
        var (app, _) = await MoneyApp();
        using var __ = app;
        await PayDeposit(app, 5000000m);
        var asked = await AskRefund(app);
        Assert.Equal(0m, asked.DepositBalance);
        Assert.Contains(asked.Deposits, d => d is { Kind: "refund", Amount: 5000000m, Status: "pending" });
    }

    [Fact]
    public async Task F55_UTCID02_no_balance_is_rejected()
    {
        var (app, _) = await MoneyApp();
        using var __ = app;
        Assert.Equal((409, "Không còn số dư ký quỹ để rút."), await Rejects(() => AskRefund(app)));
    }

    [Fact]
    public async Task F55_UTCID03_open_booking_blocks_the_request()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        await PayDeposit(app, 5000000m);
        await DepositedBooking(app, clock, days: 40);
        Assert.Equal((409, "Còn 1 booking chưa hoàn thành hoặc chưa hủy."), await Rejects(() => AskRefund(app)));
    }

    [Fact]
    public async Task F55_UTCID04_second_request_while_one_is_waiting_is_rejected()
    {
        var (app, _) = await MoneyApp();
        using var __ = app;
        await PayDeposit(app, 5000000m);
        await AskRefund(app);
        await PayDeposit(app, 1000000m, "FT-KQ-2");
        Assert.Equal((409, "Đã có yêu cầu rút ký quỹ đang chờ Admin chuyển trả."), await Rejects(() => AskRefund(app)));
    }

    [Fact]
    public async Task F55_UTCID05_unreturned_advance_blocks_the_request()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        await PayDeposit(app, 5000000m);
        await Owed(app, clock, byAgency: false);
        var (status, message) = await Rejects(() => AskRefund(app));
        Assert.Equal(409, status);
        Assert.Contains("Còn khoản phải hoàn tiền ứng chưa trả.", message);
    }

    [Fact]
    public async Task F55_UTCID06_customer_account_is_not_an_agency()
    {
        var (app, _) = await MoneyApp();
        using var __ = app;
        Assert.Equal((404, "Không tìm thấy Agency."), await Rejects(() => AskRefund(app, "customer1")));
    }

    // ============================================================ F-56 AgencyLiabilityService.RecordRepayment

    private static Task<AgencyLiabilityDto> Repay(App app, int id, string code = "FT-HU-1") =>
        Liab(app, s => s.RecordRepayment("admin1", id, new LiabilityManualInput(code), default));

    [Fact]
    public async Task F56_UTCID01_repayment_after_a_customer_cancellation_clears_the_debt()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: false);
        var after = await Repay(app, owed.RepaymentId);
        var row = Assert.Single(after.Repayments);
        Assert.Equal(("paid", "MANUAL", "FT-HU-1", 0m), (row.Status, row.PaidMethod, row.BankReferenceCode, after.Debt));
    }

    [Fact]
    public async Task F56_UTCID02_repayment_of_an_agency_cancellation_cancels_the_booking_with_full_refund()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: true);
        await Repay(app, owed.RepaymentId);
        var booking = await InDb(app, db => db.Bookings.SingleAsync(b => b.Id == owed.BookingId));
        Assert.Equal((BookingStatus.Cancelled, "Agency hủy: Không đủ xe"), (booking.Status!.Value, booking.CancelReason));
        Assert.Equal(0m, (await InDb(app, db => db.RefundRequests.SingleAsync(r => r.BookingId == owed.BookingId))).RefundFee);
    }

    [Fact]
    public async Task F56_UTCID03_late_repayment_after_48_hours_is_still_recorded_by_admin()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: true);
        clock.Fixed = owed.DueAt.AddHours(1);
        await RunCheck(app);
        Assert.Equal("expired", await RepaymentState(app, owed.RepaymentId));
        await Repay(app, owed.RepaymentId);
        Assert.Equal(("paid", BookingStatus.Cancelled), (await RepaymentState(app, owed.RepaymentId), await BookingState(app, owed.BookingId)));
    }

    [Fact]
    public async Task F56_UTCID04_recording_twice_keeps_the_first_transaction_code()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: false);
        await Repay(app, owed.RepaymentId);
        Assert.Equal("FT-HU-1", Assert.Single((await Repay(app, owed.RepaymentId, "FT-HU-2")).Repayments).BankReferenceCode);
    }

    [Fact]
    public async Task F56_UTCID05_withdrawn_request_cannot_be_paid()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: true);
        await Withdraw(app, owed.RepaymentId);
        Assert.Equal((409, "Khoản này không còn chờ thanh toán."), await Rejects(() => Repay(app, owed.RepaymentId)));
    }

    [Fact]
    public async Task F56_UTCID06_missing_repayment_is_not_found()
    {
        var (app, _) = await MoneyApp();
        using var __ = app;
        Assert.Equal((404, "Không tìm thấy khoản phải hoàn."), await Rejects(() => Repay(app, 9999)));
    }

    // ============================================================ F-57 AgencyLiabilityService.WithdrawCancel

    private static Task<AgencyLiabilityDto> Withdraw(App app, int id, string agency = Ag) =>
        Liab(app, s => s.WithdrawCancel(agency, id, default));

    [Fact]
    public async Task F57_UTCID01_agency_withdraws_while_the_request_is_pending()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: true);
        Assert.Equal("withdrawn", Assert.Single((await Withdraw(app, owed.RepaymentId)).Repayments).Status);
        Assert.Equal(BookingStatus.Deposited, await BookingState(app, owed.BookingId));
    }

    [Fact]
    public async Task F57_UTCID02_agency_confirms_the_tour_after_the_request_expired()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: true);
        clock.Fixed = owed.DueAt.AddHours(1);
        await RunCheck(app);
        Assert.Equal("withdrawn", Assert.Single((await Withdraw(app, owed.RepaymentId)).Repayments).Status);
    }

    [Fact]
    public async Task F57_UTCID03_another_agency_cannot_withdraw_it()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: true);
        Assert.Equal((404, "Không tìm thấy yêu cầu hủy."), await Rejects(() => Withdraw(app, owed.RepaymentId, "agency2")));
    }

    [Fact]
    public async Task F57_UTCID04_customer_cancellation_cannot_be_withdrawn_by_the_agency()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: false);
        Assert.Equal((409, "Yêu cầu hủy này không còn rút được."), await Rejects(() => Withdraw(app, owed.RepaymentId)));
    }

    [Fact]
    public async Task F57_UTCID05_request_already_withdrawn_is_rejected()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: true);
        await Withdraw(app, owed.RepaymentId);
        Assert.Equal((409, "Yêu cầu hủy này không còn rút được."), await Rejects(() => Withdraw(app, owed.RepaymentId)));
    }

    // ============================================================ F-58 AgencyLiabilityService.Enforce

    private static Task<AgencyLiabilityDto> EnforceOn(App app, int id) => Liab(app, s => s.Enforce("admin1", id, "Không hoàn tiền ứng", default));

    [Fact]
    public async Task F58_UTCID01_overdue_agency_is_banned_but_the_deposit_is_kept_when_its_fee_share_covers_the_advance()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        await PayDeposit(app, 1000000m);
        var owed = await Owed(app, clock, byAgency: false);
        clock.Fixed = owed.DueAt.AddMinutes(1);
        await RunCheck(app);
        var after = await EnforceOn(app, owed.RepaymentId);
        // Phí hủy 2.000.000đ − 10% phí sàn = 1.800.000đ của Agency bù đúng tiền đã ứng: không còn công nợ nên không giữ ký quỹ.
        Assert.Equal(("Banned", 1000000m, 0m, "defaulted"),
            (after.AccountStatus, after.DepositBalance, after.Debt, Assert.Single(after.Repayments).Status));
    }

    [Fact]
    public async Task F58_UTCID02_abandoned_tour_is_cancelled_and_the_customer_gets_a_full_refund()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        await PayDeposit(app, 5000000m);
        var owed = await Owed(app, clock, byAgency: true);
        clock.Fixed = owed.DueAt.AddHours(1);
        await RunCheck(app);
        var after = await EnforceOn(app, owed.RepaymentId);
        // Ký quỹ 5.000.000đ trừ 1.800.000đ tiền ứng chưa hoàn, phần dư vẫn của Agency.
        Assert.Equal(("Banned", 3200000m, 0m), (after.AccountStatus, after.DepositBalance, after.Debt));
        Assert.Equal(BookingStatus.Cancelled, await BookingState(app, owed.BookingId));
        Assert.Equal(0m, (await InDb(app, db => db.RefundRequests.SingleAsync(r => r.BookingId == owed.BookingId))).RefundFee);
    }

    [Fact]
    public async Task F58_UTCID03_agency_cancellation_within_48_hours_cannot_be_enforced()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: true);
        Assert.Equal((409, "Yêu cầu hủy của Agency còn trong hạn 48 giờ hoàn tiền."), await Rejects(() => EnforceOn(app, owed.RepaymentId)));
    }

    [Fact]
    public async Task F58_UTCID04_repayment_one_minute_before_the_deadline_cannot_be_enforced()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: false);
        clock.Fixed = owed.DueAt.AddMinutes(-1);
        Assert.Equal((409, "Khoản hoàn tiền ứng chưa quá hạn."), await Rejects(() => EnforceOn(app, owed.RepaymentId)));
    }

    [Fact]
    public async Task F58_UTCID05_paid_repayment_needs_no_enforcement()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: false);
        await Repay(app, owed.RepaymentId);
        Assert.Equal((409, "Khoản này không còn cần xử lý vi phạm."), await Rejects(() => EnforceOn(app, owed.RepaymentId)));
    }

    [Fact]
    public async Task F58_UTCID06_missing_repayment_is_not_found()
    {
        var (app, _) = await MoneyApp();
        using var __ = app;
        Assert.Equal((404, "Không tìm thấy khoản phải hoàn."), await Rejects(() => EnforceOn(app, 9999)));
    }

    [Fact]
    public async Task F58_UTCID07_deposit_smaller_than_the_debt_leaves_the_rest_as_debt()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        await PayDeposit(app, 1000000m);
        var owed = await Owed(app, clock, byAgency: true);
        clock.Fixed = owed.DueAt.AddHours(1);
        await RunCheck(app);
        var after = await EnforceOn(app, owed.RepaymentId);
        Assert.Equal((0m, 800000m), (after.DepositBalance, after.Debt));
        Assert.Contains(after.Deposits, d => d is { Kind: "seize", Amount: 1000000m, Status: "paid" });
    }

    // ============================================================ F-59 AgencyLiabilityService.Run

    private static (int, int, int, int, int) Counts(AgencyLiabilityRunDto r) => (r.Expired, r.Reminded, r.Overdue, r.AbandonFlagged, r.Enforced);

    [Fact]
    public async Task F59_UTCID01_nothing_is_due_right_after_the_cancellation()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        await Owed(app, clock, byAgency: false);
        Assert.Equal((0, 0, 0, 0, 0), Counts(await RunCheck(app)));
    }

    [Fact]
    public async Task F59_UTCID02_exactly_3_days_left_sends_one_reminder()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: false);
        clock.Fixed = owed.DueAt.AddDays(-3);
        Assert.Equal((0, 1, 0, 0, 0), Counts(await RunCheck(app)));
        Assert.Equal((0, 0, 0, 0, 0), Counts(await RunCheck(app)));
    }

    [Fact]
    public async Task F59_UTCID03_exactly_1_day_left_sends_the_second_reminder()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: false);
        clock.Fixed = owed.DueAt.AddDays(-3);
        await RunCheck(app);
        clock.Fixed = owed.DueAt.AddDays(-1);
        Assert.Equal((0, 1, 0, 0, 0), Counts(await RunCheck(app)));
    }

    [Fact]
    public async Task F59_UTCID04_repayment_becomes_overdue_exactly_at_the_deadline()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: false);
        clock.Fixed = owed.DueAt;
        Assert.Equal((0, 0, 1, 0, 0), Counts(await RunCheck(app)));
        Assert.Equal("overdue", await RepaymentState(app, owed.RepaymentId));
    }

    [Fact]
    public async Task F59_UTCID05_agency_cancellation_expires_after_48_hours_and_the_booking_stays()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: true);
        clock.Fixed = owed.DueAt;
        Assert.Equal((1, 0, 0, 0, 0), Counts(await RunCheck(app)));
        Assert.Equal(BookingStatus.Deposited, await BookingState(app, owed.BookingId));
    }

    [Fact]
    public async Task F59_UTCID06_expired_request_3_days_before_departure_is_flagged_as_abandoned()
    {
        var (app, clock) = await MoneyApp();
        using var _ = app;
        var owed = await Owed(app, clock, byAgency: true);
        var start = await InDb(app, db => db.Bookings.Where(b => b.Id == owed.BookingId).Select(b => b.StartDate).SingleAsync());
        clock.Fixed = DateTime.SpecifyKind(start.Date.AddDays(-3).AddHours(3), DateTimeKind.Utc);
        // Hết hạn và bị nghi bỏ tour, nhưng hệ thống không tự khóa Agency (AutoEnforceEnabled = false).
        Assert.Equal((1, 0, 0, 1, 0), Counts(await RunCheck(app)));
    }
}
