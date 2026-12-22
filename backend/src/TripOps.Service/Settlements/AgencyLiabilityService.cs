using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using TripOps.Data;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Bookings;
using TripOps.Service.Payments;

namespace TripOps.Service.Settlements;

// Ký quỹ, hoàn tiền ứng và xử lý vi phạm của Agency.
//  - Ký quỹ: Admin đặt mức cho từng Agency (mặc định 5.000.000đ). Agency nộp qua payOS hoặc Admin ghi nhận chuyển tay.
//    Số dư ký quỹ chưa đủ mức: tour của Agency không mở bán công khai, Agency không nhận yêu cầu thiết kế mới.
//  - Hoàn tiền ứng: xem AgencySettlementService.Repayments.cs (khách hủy: 7 ngày; Agency xin hủy: 48 giờ).
//  - Quá hạn hoàn tiền ứng / Agency bỏ tour → xử lý vi phạm:
//      1) đơn Agency bỏ tour bị hủy, khách được hoàn 100% (TripOps dùng tiền đang giữ, thiếu thì TripOps tạm bù);
//      2) các đơn chưa khởi hành khác của Agency bị hủy, khách được hoàn 100%; đơn đang diễn ra cho chạy nốt;
//      3) khóa tài khoản Agency (tour bị ẩn);
//      4) công nợ (tiền ứng chưa thu hồi) trừ vào ký quỹ; phần còn thiếu giữ là công nợ, trừ vào quyết toán của các tour
//         đang chạy và là căn cứ để TripOps đòi theo hợp đồng.
//    Mặc định hệ thống chỉ báo Admin (Settlement:AutoEnforceEnabled = false), Admin bấm xử lý.
//  - Ngừng hoạt động: Agency yêu cầu rút ký quỹ khi không còn đơn chưa xong, không còn nợ; Admin chuyển trả rồi ghi nhận.
// Thu tiền qua payOS là TIỀN THẬT (payOS không có sandbox).
public sealed class AgencyLiabilityService(TripOpsDbContext db, PayOsGateway payOs, PaymentClock clock, SettlementOptions options,
    AgencySettlementService settlements, BookingService bookings, ILogger<AgencyLiabilityService> logger)
{
    public const string Topup = "topup";
    public const string Seize = "seize";
    public const string Refund = "refund";
    private const string Pending = "pending";
    private const string Paid = "paid";
    private const string MethodPayOs = "PAYOS";
    private const string MethodManual = "MANUAL";
    private const string MethodSystem = "SYSTEM";
    /// <summary>Mã đơn payOS của Agency nằm trong dải riêng, không trùng mã đơn thanh toán booking.</summary>
    private const long OrderCodeBase = 5_000_000_000_000_000L;
    private const int AbandonFlag = 5;
    private static readonly CultureInfo Vietnamese = new("vi-VN");
    private static readonly BookingStatus[] Upcoming = [BookingStatus.Pending, BookingStatus.Deposited, BookingStatus.Confirmed, BookingStatus.Paid];

    private DateTime UtcNow => clock.UtcNow;
    public SettlementOptions Options => options;

    // ------------------------------------------------------------ xem

    public async Task<AgencyLiabilityDto> Overview(string agencyId, CancellationToken ct)
    {
        var user = await db.Users.AsNoTracking().Include(u => u.BusinessProfile)
            .SingleOrDefaultAsync(u => u.Id == agencyId && u.Role == UserRole.TravelAgency, ct)
            ?? throw new BookingException(404, "Không tìm thấy Agency.");
        var profile = user.BusinessProfile ?? throw new BookingException(409, "Agency chưa có hồ sơ doanh nghiệp.");
        var deposits = await db.AgencyDepositTransactions.AsNoTracking().Where(d => d.AgencyId == agencyId)
            .OrderByDescending(d => d.CreatedAt).ThenByDescending(d => d.Id).ToListAsync(ct);
        var repayments = await Repayments(db.AgencyRepayments.Where(r => r.AgencyId == agencyId), ct);
        var debt = await settlements.AgencyDebtOf(agencyId, ct);
        var blockers = await RefundBlockers(agencyId, profile, repayments, debt, deposits, ct);
        var shortfall = Math.Max(0, profile.DepositRequired - profile.DepositBalance);
        return new AgencyLiabilityDto(agencyId, profile.BusinessName ?? user.Name, user.Email, user.Status.ToString(), user.BanReason,
            profile.DepositRequired, profile.DepositBalance, shortfall, shortfall <= 0, debt,
            deposits.Select(DepositDto).ToList(), repayments, blockers.Count == 0, blockers, options.AutoEnforceEnabled);
    }

    /// <summary>Danh sách cho Admin: mọi Agency đã có hồ sơ doanh nghiệp.</summary>
    public async Task<IReadOnlyList<AgencyLiabilityRowDto>> AdminList(CancellationToken ct)
    {
        var agencies = await db.Users.AsNoTracking().Include(u => u.BusinessProfile)
            .Where(u => u.Role == UserRole.TravelAgency && u.BusinessProfile != null)
            .OrderBy(u => u.BusinessProfile!.BusinessName ?? u.Name).ToListAsync(ct);
        var ids = agencies.Select(a => a.Id).ToList();
        var repayments = await Repayments(db.AgencyRepayments.Where(r => ids.Contains(r.AgencyId)
            && (r.Status == Pending || r.Status == AgencySettlementService.RepaymentOverdue || r.Status == AgencySettlementService.RepaymentExpired)), ct);
        var refunds = await db.AgencyDepositTransactions.AsNoTracking()
            .Where(d => ids.Contains(d.AgencyId) && d.Kind == Refund && d.Status == Pending)
            .GroupBy(d => d.AgencyId).Select(g => new { g.Key, Amount = g.Sum(d => d.Amount) }).ToDictionaryAsync(g => g.Key, g => g.Amount, ct);
        var rows = new List<AgencyLiabilityRowDto>();
        foreach (var a in agencies)
        {
            var mine = repayments.Where(r => r.AgencyId == a.Id).ToList();
            var p = a.BusinessProfile!;
            rows.Add(new AgencyLiabilityRowDto(a.Id, p.BusinessName ?? a.Name, a.Email, a.Status.ToString(), p.DepositRequired, p.DepositBalance,
                p.DepositBalance >= p.DepositRequired, await settlements.AgencyDebtOf(a.Id, ct),
                mine.Count(r => r.Status == Pending), mine.Count(r => r.Status == AgencySettlementService.RepaymentOverdue),
                mine.Count(r => r.AbandonRisk), refunds.GetValueOrDefault(a.Id)));
        }
        return rows.OrderByDescending(r => r.OverdueRepayments + r.AbandonRisks).ThenByDescending(r => r.PendingRefund > 0)
            .ThenByDescending(r => r.PendingRepayments).ThenBy(r => r.AgencyName).ToList();
    }

    private async Task<List<AgencyRepaymentDto>> Repayments(IQueryable<AgencyRepayment> query, CancellationToken ct)
    {
        var rows = await query.AsNoTracking()
            .Include(r => r.BookingAgency).ThenInclude(a => a.Booking).ThenInclude(b => b.Tour)
            .Include(r => r.BookingAgency).ThenInclude(a => a.Agency).ThenInclude(u => u.BusinessProfile)
            .OrderByDescending(r => r.CreatedAt).ThenByDescending(r => r.Id).ToListAsync(ct);
        var now = UtcNow;
        return rows.Select(r =>
        {
            var booking = r.BookingAgency.Booking;
            return new AgencyRepaymentDto(r.Id, r.BookingId, booking.BookingCode, booking.Tour?.Name, booking.StartDate,
                r.AgencyId, r.BookingAgency.Agency?.BusinessProfile?.BusinessName ?? r.BookingAgency.Agency?.Name, r.Kind, r.Amount, r.Status,
                Utc(r.DueAt), r.CancelReason, r.Status is Pending or AgencySettlementService.RepaymentOverdue ? r.CheckoutUrl : null,
                r.LinkExpiresAt is { } l ? Utc(l) : null, r.PaidAt is { } p ? Utc(p) : null, r.PaidMethod, r.BankReferenceCode, r.Note,
                Utc(r.CreatedAt), AbandonRisk(r, booking, now));
        }).ToList();
    }

    private bool AbandonRisk(AgencyRepayment r, Booking booking, DateTime now) =>
        r.Kind == AgencySettlementService.RepaymentAgencyCancel && r.Status == AgencySettlementService.RepaymentExpired
        && booking.Status is BookingStatus.Deposited or BookingStatus.Confirmed or BookingStatus.Paid
        && CancellationPolicy.DaysBeforeDeparture(booking.StartDate, now) <= options.AbandonDays;

    private async Task<List<string>> RefundBlockers(string agencyId, BusinessProfile profile, List<AgencyRepaymentDto> repayments,
        decimal debt, List<AgencyDepositTransaction> deposits, CancellationToken ct)
    {
        var blockers = new List<string>();
        if (profile.DepositBalance <= 0) blockers.Add("Không còn số dư ký quỹ để rút.");
        if (deposits.Any(d => d.Kind == Refund && d.Status == Pending)) blockers.Add("Đã có yêu cầu rút ký quỹ đang chờ Admin chuyển trả.");
        if (repayments.Any(r => r.Status is Pending or AgencySettlementService.RepaymentOverdue))
            blockers.Add("Còn khoản phải hoàn tiền ứng chưa trả.");
        if (debt > 0) blockers.Add($"Còn công nợ {Vnd(debt)}.");
        var open = await db.Bookings.AsNoTracking().CountAsync(b =>
            (b.Tour!.AgencyId == agencyId || b.BookingAgencies.Any(a => a.AgencyId == agencyId))
            && b.Status != BookingStatus.Completed && b.Status != BookingStatus.Cancelled && b.Status != BookingStatus.Rejected, ct);
        if (open > 0) blockers.Add($"Còn {open} booking chưa hoàn thành hoặc chưa hủy.");
        var unsettled = await db.BookingAgencies.AsNoTracking().CountAsync(a => a.AgencyId == agencyId
            && a.SettlementStatus != null && a.SettlementStatus != SettlementStatus.Paid && a.SettlementStatus != SettlementStatus.Unpaid, ct);
        if (unsettled > 0) blockers.Add($"Còn {unsettled} khoản quyết toán chưa chuyển xong.");
        return blockers;
    }

    // ------------------------------------------------------------ Agency: ký quỹ

    /// <summary>Agency nộp ký quỹ qua payOS: mặc định đúng phần còn thiếu. Bấm lặp khi link cũ còn hạn: trả lại link cũ.</summary>
    public async Task<AgencyCheckoutDto> StartDeposit(string agencyId, DepositTopupInput input, CancellationToken ct)
    {
        RequireGateway();
        var profile = await ActiveProfile(agencyId, ct);
        var shortfall = Math.Max(0, profile.DepositRequired - profile.DepositBalance);
        var amount = Money(input.Amount ?? shortfall);
        if (amount <= 0) throw new BookingException(409, "Ký quỹ đã đủ mức yêu cầu.");
        if (amount < 10_000) throw new BookingException(422, "Số tiền nộp tối thiểu 10.000đ.");
        var now = UtcNow;
        var reusable = await db.AgencyDepositTransactions.Where(d => d.AgencyId == agencyId && d.Kind == Topup && d.Status == Pending
                && d.Method == MethodPayOs && d.Amount == amount && d.CheckoutUrl != null && d.ExpiresAt > now.AddMinutes(1))
            .OrderByDescending(d => d.CreatedAt).FirstOrDefaultAsync(ct);
        if (reusable is not null) return new AgencyCheckoutDto(reusable.CheckoutUrl!, amount, Utc(reusable.ExpiresAt!.Value), true);

        var expires = now.AddMinutes(payOs.Options.LinkMinutes);
        var tx = new AgencyDepositTransaction
        {
            AgencyId = agencyId, Kind = Topup, Amount = amount, Status = Pending, Method = MethodPayOs,
            OrderCode = NewOrderCode(now), ExpiresAt = expires, CreatedAt = now, UpdatedAt = now,
        };
        db.AgencyDepositTransactions.Add(tx);
        await db.SaveChangesAsync(ct);
        try
        {
            var link = await payOs.CreateLink(tx.OrderCode!.Value, (long)amount, $"KQ{tx.Id}", new DateTimeOffset(expires), ct);
            tx.CheckoutUrl = Truncate(link.CheckoutUrl, 500);
        }
        catch (PayOsException exception)
        {
            tx.Status = "cancelled";
            tx.Note = Truncate($"Không tạo được link payOS: {exception.Message}", 500);
            await db.SaveChangesAsync(ct);
            throw new BookingException(502, exception.Message);
        }
        await db.SaveChangesAsync(ct);
        return new AgencyCheckoutDto(tx.CheckoutUrl!, amount, Utc(expires), false);
    }

    /// <summary>Agency yêu cầu rút ký quỹ khi ngừng hoạt động: không còn đơn chưa xong, không còn nợ.</summary>
    public async Task<AgencyLiabilityDto> RequestDepositRefund(string agencyId, DepositRefundInput input, CancellationToken ct)
    {
        var overview = await Overview(agencyId, ct);
        if (!overview.CanRequestRefund) throw new BookingException(409, string.Join(" ", overview.RefundBlockers));
        var now = UtcNow;
        db.AgencyDepositTransactions.Add(new AgencyDepositTransaction
        {
            AgencyId = agencyId, Kind = Refund, Amount = overview.DepositBalance, Status = Pending, Method = MethodManual,
            Note = Clean(input.Note) is { } note ? Truncate(note, 500) : null, CreatedAt = now, UpdatedAt = now,
        });
        await db.SaveChangesAsync(ct);
        await RecalculateBalance(agencyId, ct);
        await WorkflowNotice.QueueAdminsAsync(db, $"{overview.AgencyName} yêu cầu rút {Vnd(overview.DepositBalance)} ký quỹ (ngừng hoạt động).", ct, actorId: agencyId);
        await db.SaveChangesAsync(ct);
        return await Overview(agencyId, ct);
    }

    // ------------------------------------------------------------ Agency: hoàn tiền ứng

    public async Task<AgencyCheckoutDto> StartRepayment(string agencyId, int repaymentId, CancellationToken ct)
    {
        RequireGateway();
        var repayment = await db.AgencyRepayments.SingleOrDefaultAsync(r => r.Id == repaymentId && r.AgencyId == agencyId, ct)
            ?? throw new BookingException(404, "Không tìm thấy khoản phải hoàn.");
        if (repayment.Status is not (Pending or AgencySettlementService.RepaymentOverdue))
            throw new BookingException(409, repayment.Status == Paid ? "Khoản này đã được hoàn." : "Khoản này không còn chờ thanh toán.");
        var now = UtcNow;
        if (repayment.CheckoutUrl is not null && repayment.LinkExpiresAt > now.AddMinutes(1))
            return new AgencyCheckoutDto(repayment.CheckoutUrl, repayment.Amount, Utc(repayment.LinkExpiresAt!.Value), true);
        var expires = now.AddMinutes(payOs.Options.LinkMinutes);
        if (repayment.Status == Pending && repayment.DueAt < expires) expires = repayment.DueAt;
        if (expires <= now.AddMinutes(1)) throw new BookingException(409, "Khoản này sắp hết hạn, không đủ thời gian tạo phiên thanh toán mới.");
        repayment.OrderCode = NewOrderCode(now);
        repayment.LinkExpiresAt = expires;
        repayment.UpdatedAt = now;
        await db.SaveChangesAsync(ct);
        try
        {
            var link = await payOs.CreateLink(repayment.OrderCode.Value, (long)Money(repayment.Amount), $"HU{repayment.Id}", new DateTimeOffset(expires), ct);
            repayment.CheckoutUrl = Truncate(link.CheckoutUrl, 500);
        }
        catch (PayOsException exception)
        {
            repayment.OrderCode = null;
            repayment.LinkExpiresAt = null;
            await db.SaveChangesAsync(ct);
            throw new BookingException(502, exception.Message);
        }
        await db.SaveChangesAsync(ct);
        return new AgencyCheckoutDto(repayment.CheckoutUrl!, repayment.Amount, Utc(expires), false);
    }

    /// <summary>Agency rút yêu cầu hủy (xác nhận vẫn tổ chức tour): không còn bị xem là bỏ tour.</summary>
    public async Task<AgencyLiabilityDto> WithdrawCancel(string agencyId, int repaymentId, CancellationToken ct)
    {
        var repayment = await db.AgencyRepayments.Include(r => r.BookingAgency).ThenInclude(a => a.Booking)
            .SingleOrDefaultAsync(r => r.Id == repaymentId && r.AgencyId == agencyId, ct)
            ?? throw new BookingException(404, "Không tìm thấy yêu cầu hủy.");
        if (repayment.Kind != AgencySettlementService.RepaymentAgencyCancel
            || repayment.Status is not (Pending or AgencySettlementService.RepaymentExpired))
            throw new BookingException(409, "Yêu cầu hủy này không còn rút được.");
        repayment.Status = AgencySettlementService.RepaymentWithdrawn;
        repayment.Note = "Agency rút yêu cầu hủy, xác nhận vẫn tổ chức tour.";
        repayment.ResolvedBy = agencyId;
        repayment.ResolvedAt = repayment.UpdatedAt = UtcNow;
        await WorkflowNotice.QueueAdminsAsync(db, $"Agency đã rút yêu cầu hủy booking {repayment.BookingAgency.Booking.BookingCode}, vẫn tổ chức tour.",
            ct, repayment.BookingId, agencyId);
        await db.SaveChangesAsync(ct);
        return await Overview(agencyId, ct);
    }

    // ------------------------------------------------------------ payOS

    /// <summary>Webhook payOS cho đơn của Agency (ký quỹ / hoàn tiền ứng). "ignored" khi mã đơn không thuộc Agency.</summary>
    public async Task<string> ApplyPayOsWebhook(PayOsWebhookData data, CancellationToken ct)
    {
        if (data.OrderCode < OrderCodeBase) return "ignored";
        return await ApplyOrder(data.OrderCode, data.Code == "00" ? "PAID" : "FAILED", data.Amount, data.Reference, ct);
    }

    public async Task<bool> IsAgencyOrder(long orderCode, CancellationToken ct) =>
        orderCode >= OrderCodeBase && (await db.AgencyDepositTransactions.AnyAsync(d => d.OrderCode == orderCode, ct)
                                       || await db.AgencyRepayments.AnyAsync(r => r.OrderCode == orderCode, ct));

    /// <summary>Agency bấm "Kiểm tra thanh toán": hỏi payOS trạng thái link đang mở của khoản ký quỹ / hoàn tiền ứng.</summary>
    public async Task<AgencyLiabilityDto> Sync(string agencyId, string kind, int id, CancellationToken ct)
    {
        long? orderCode = kind == "deposit"
            ? await db.AgencyDepositTransactions.Where(d => d.Id == id && d.AgencyId == agencyId).Select(d => d.OrderCode).SingleOrDefaultAsync(ct)
            : await db.AgencyRepayments.Where(r => r.Id == id && r.AgencyId == agencyId).Select(r => r.OrderCode).SingleOrDefaultAsync(ct);
        if (orderCode is { } code && payOs.Options.IsConfigured)
        {
            try
            {
                var info = await payOs.GetLink(code, ct);
                await ApplyOrder(code, info.Status, info.AmountPaid, info.Reference, ct);
            }
            catch (PayOsException exception)
            {
                throw new BookingException(502, exception.Message);
            }
        }
        return await Overview(agencyId, ct);
    }

    private async Task<string> ApplyOrder(long orderCode, string status, long amountPaid, string? reference, CancellationToken ct)
    {
        var deposit = await db.AgencyDepositTransactions.SingleOrDefaultAsync(d => d.OrderCode == orderCode, ct);
        if (deposit is not null)
        {
            if (deposit.Status != Pending) return deposit.Status;
            if (status == "PAID" && amountPaid >= (long)deposit.Amount)
            {
                await CompleteDeposit(deposit, MethodPayOs, reference, null, ct);
                return Paid;
            }
            if (status is "EXPIRED" or "CANCELLED")
            {
                deposit.Status = status == "EXPIRED" ? "expired" : "cancelled";
                deposit.UpdatedAt = UtcNow;
                await db.SaveChangesAsync(ct);
            }
            return deposit.Status;
        }
        var repayment = await db.AgencyRepayments.SingleOrDefaultAsync(r => r.OrderCode == orderCode, ct);
        if (repayment is null) return "ignored";
        if (status == "PAID" && amountPaid >= (long)Money(repayment.Amount))
        {
            await CompleteRepayment(repayment.Id, MethodPayOs, reference, null, null, ct);
            return Paid;
        }
        if (status is "EXPIRED" or "CANCELLED" && repayment.Status != Paid)
        {
            repayment.CheckoutUrl = null;
            repayment.LinkExpiresAt = null;
            repayment.UpdatedAt = UtcNow;
            await db.SaveChangesAsync(ct);
        }
        return repayment.Status;
    }

    // ------------------------------------------------------------ Admin

    public async Task<AgencyLiabilityDto> SetRequired(string adminId, string agencyId, DepositRequiredInput input, CancellationToken ct)
    {
        var profile = await db.BusinessProfiles.SingleOrDefaultAsync(p => p.UserId == agencyId, ct)
            ?? throw new BookingException(404, "Agency chưa có hồ sơ doanh nghiệp.");
        profile.DepositRequired = Money(input.Amount);
        profile.UpdatedAt = UtcNow;
        var shortfall = Math.Max(0, profile.DepositRequired - profile.DepositBalance);
        WorkflowNotice.Queue(db, agencyId, shortfall > 0
            ? $"Mức ký quỹ của bạn được đặt là {Vnd(profile.DepositRequired)}; cần nộp thêm {Vnd(shortfall)} để tour được mở bán và nhận yêu cầu mới."
            : $"Mức ký quỹ của bạn được đặt là {Vnd(profile.DepositRequired)}; số dư hiện tại đã đủ.", actorId: adminId);
        await db.SaveChangesAsync(ct);
        return await Overview(agencyId, ct);
    }

    /// <summary>Admin ghi nhận Agency đã chuyển khoản ký quỹ bằng ngân hàng.</summary>
    public async Task<AgencyLiabilityDto> RecordDeposit(string adminId, string agencyId, LiabilityManualInput input, CancellationToken ct)
    {
        var profile = await db.BusinessProfiles.AsNoTracking().SingleOrDefaultAsync(p => p.UserId == agencyId, ct)
            ?? throw new BookingException(404, "Agency chưa có hồ sơ doanh nghiệp.");
        var amount = Money(input.Amount ?? Math.Max(0, profile.DepositRequired - profile.DepositBalance));
        if (amount <= 0) throw new BookingException(422, "Nhập số tiền Agency đã nộp.");
        var now = UtcNow;
        var tx = new AgencyDepositTransaction
        {
            AgencyId = agencyId, Kind = Topup, Amount = amount, Status = Pending, Method = MethodManual,
            Note = Clean(input.Note) is { } note ? Truncate(note, 500) : null, CreatedBy = adminId, CreatedAt = now, UpdatedAt = now,
        };
        db.AgencyDepositTransactions.Add(tx);
        await CompleteDeposit(tx, MethodManual, input.TransactionCode.Trim(), adminId, ct);
        return await Overview(agencyId, ct);
    }

    /// <summary>Admin đã chuyển trả ký quỹ cho Agency (ngừng hoạt động): ghi nhận mã giao dịch.</summary>
    public async Task<AgencyLiabilityDto> CompleteDepositRefund(string adminId, int transactionId, LiabilityManualInput input, CancellationToken ct)
    {
        var tx = await db.AgencyDepositTransactions.SingleOrDefaultAsync(d => d.Id == transactionId && d.Kind == Refund, ct)
            ?? throw new BookingException(404, "Không tìm thấy yêu cầu rút ký quỹ.");
        if (tx.Status != Pending) throw new BookingException(409, "Yêu cầu này đã được xử lý.");
        tx.Status = Paid;
        tx.BankReferenceCode = Truncate(input.TransactionCode.Trim(), 100);
        tx.CreatedBy ??= adminId;
        tx.CompletedAt = tx.UpdatedAt = UtcNow;
        if (Clean(input.Note) is { } note) tx.Note = Truncate(note, 500);
        WorkflowNotice.Queue(db, tx.AgencyId, $"TripOps đã chuyển trả {Vnd(tx.Amount)} tiền ký quỹ cho bạn.", actorId: adminId);
        await db.SaveChangesAsync(ct);
        await RecalculateBalance(tx.AgencyId, ct);
        return await Overview(tx.AgencyId, ct);
    }

    /// <summary>Admin ghi nhận Agency đã chuyển khoản hoàn tiền ứng bằng ngân hàng.</summary>
    public async Task<AgencyLiabilityDto> RecordRepayment(string adminId, int repaymentId, LiabilityManualInput input, CancellationToken ct)
    {
        var agencyId = await db.AgencyRepayments.Where(r => r.Id == repaymentId).Select(r => r.AgencyId).SingleOrDefaultAsync(ct)
            ?? throw new BookingException(404, "Không tìm thấy khoản phải hoàn.");
        await CompleteRepayment(repaymentId, MethodManual, input.TransactionCode.Trim(), adminId, Clean(input.Note), ct, allowExpired: true);
        return await Overview(agencyId, ct);
    }

    // ------------------------------------------------------------ hoàn tất các khoản

    private async Task CompleteDeposit(AgencyDepositTransaction tx, string method, string? reference, string? adminId, CancellationToken ct)
    {
        var now = UtcNow;
        tx.Status = Paid;
        tx.Method = method;
        tx.BankReferenceCode = reference is null ? null : Truncate(reference, 100);
        tx.CompletedAt = tx.UpdatedAt = now;
        WorkflowNotice.Queue(db, tx.AgencyId, $"TripOps đã nhận {Vnd(tx.Amount)} tiền ký quỹ.", actorId: adminId);
        await db.SaveChangesAsync(ct);
        await RecalculateBalance(tx.AgencyId, ct);
    }

    /// <summary>
    /// Khoản hoàn tiền ứng đã trả đủ. Khách hủy: phần phí hủy của Agency được quyết toán như bình thường.
    /// Agency xin hủy: hủy đơn ngay, khách được hoàn 100%.
    /// </summary>
    private async Task CompleteRepayment(int repaymentId, string method, string? reference, string? adminId, string? note, CancellationToken ct,
        bool allowExpired = false)
    {
        var now = UtcNow;
        var allowed = allowExpired
            ? new[] { Pending, AgencySettlementService.RepaymentOverdue, AgencySettlementService.RepaymentExpired }
            : new[] { Pending, AgencySettlementService.RepaymentOverdue };
        // Chiếm khoản bằng một câu UPDATE có điều kiện: webhook và "Kiểm tra" chạy cùng lúc cũng chỉ một lần thành công.
        var claimed = await db.AgencyRepayments.Where(r => r.Id == repaymentId && allowed.Contains(r.Status))
            .ExecuteUpdateAsync(s => s.SetProperty(r => r.Status, Paid).SetProperty(r => r.PaidAt, now)
                .SetProperty(r => r.PaidMethod, method).SetProperty(r => r.BankReferenceCode, reference == null ? null : Truncate(reference, 100))
                .SetProperty(r => r.ResolvedBy, adminId).SetProperty(r => r.UpdatedAt, now), ct);
        if (claimed == 0)
        {
            var status = await db.AgencyRepayments.Where(r => r.Id == repaymentId).Select(r => r.Status).SingleOrDefaultAsync(ct);
            if (status == Paid) return;
            throw new BookingException(409, "Khoản này không còn chờ thanh toán.");
        }
        db.ChangeTracker.Clear();
        var repayment = await db.AgencyRepayments.Include(r => r.BookingAgency).ThenInclude(a => a.Booking)
            .SingleAsync(r => r.Id == repaymentId, ct);
        if (note is not null) repayment.Note = Truncate(note, 500);
        var booking = repayment.BookingAgency.Booking;
        if (repayment.Kind == AgencySettlementService.RepaymentCustomerCancel)
        {
            WorkflowNotice.Queue(db, repayment.AgencyId, $"TripOps đã nhận {Vnd(repayment.Amount)} tiền ứng bạn hoàn lại cho booking {booking.BookingCode}. " +
                "Phần phí hủy của bạn (trừ phí sàn) sẽ được quyết toán.", booking.Id, actorId: adminId);
            await WorkflowNotice.QueueAdminsAsync(db, $"Agency đã hoàn {Vnd(repayment.Amount)} tiền ứng của booking {booking.BookingCode}: có thể quyết toán phần phí hủy.",
                ct, booking.Id, adminId);
            await db.SaveChangesAsync(ct);
            return;
        }
        await db.SaveChangesAsync(ct);
        if (booking.Status is BookingStatus.Cancelled or BookingStatus.Rejected) return;
        try
        {
            await bookings.ForceAgencyCancel(repayment.AgencyId, booking.Id,
                // Lý do này khách nhìn thấy: chỉ để lý do hủy, không lộ chuyện tiền ứng giữa TripOps và Agency.
                repayment.CancelReason ?? "Công ty lữ hành hủy tour", ct);
        }
        catch (BookingException exception)
        {
            logger.LogWarning("Booking {BookingId} could not be cancelled after the agency repaid: {Message}", booking.Id, exception.Message);
            await WorkflowNotice.QueueAdminsAsync(db, $"Agency đã hoàn tiền ứng để hủy booking {booking.BookingCode} nhưng hệ thống chưa hủy được đơn: " +
                $"{exception.Message} Cần xử lý tay.", ct, booking.Id);
            await db.SaveChangesAsync(ct);
        }
    }

    /// <summary>Số dư ký quỹ = đã nộp − đã bị giữ − đã/đang rút.</summary>
    private async Task RecalculateBalance(string agencyId, CancellationToken ct)
    {
        var rows = await db.AgencyDepositTransactions.AsNoTracking().Where(d => d.AgencyId == agencyId)
            .Select(d => new { d.Kind, d.Status, d.Amount }).ToListAsync(ct);
        var balance = rows.Where(d => d.Kind == Topup && d.Status == Paid).Sum(d => d.Amount)
                      - rows.Where(d => d.Kind == Seize && d.Status == Paid).Sum(d => d.Amount)
                      - rows.Where(d => d.Kind == Refund && d.Status is Pending or Paid).Sum(d => d.Amount);
        await db.BusinessProfiles.Where(p => p.UserId == agencyId)
            .ExecuteUpdateAsync(s => s.SetProperty(p => p.DepositBalance, Math.Max(0, balance)).SetProperty(p => p.UpdatedAt, UtcNow), ct);
    }

    // ------------------------------------------------------------ xử lý vi phạm

    /// <summary>
    /// Xử lý vi phạm của Agency (quá hạn hoàn tiền ứng, hoặc bỏ tour): hủy đơn bị bỏ và các đơn chưa khởi hành (khách được hoàn 100%),
    /// khóa tài khoản, trừ công nợ vào ký quỹ. adminId = null: hệ thống tự xử lý.
    /// </summary>
    public async Task<AgencyLiabilityDto> Enforce(string? adminId, int repaymentId, string reason, CancellationToken ct)
    {
        var repayment = await db.AgencyRepayments.Include(r => r.BookingAgency).ThenInclude(a => a.Booking)
            .SingleOrDefaultAsync(r => r.Id == repaymentId, ct) ?? throw new BookingException(404, "Không tìm thấy khoản phải hoàn.");
        if (repayment.Status is Paid or AgencySettlementService.RepaymentWithdrawn or AgencySettlementService.RepaymentDefaulted)
            throw new BookingException(409, "Khoản này không còn cần xử lý vi phạm.");
        if (repayment.Kind == AgencySettlementService.RepaymentAgencyCancel && repayment.Status == Pending)
            throw new BookingException(409, "Yêu cầu hủy của Agency còn trong hạn 48 giờ hoàn tiền.");
        if (repayment.Kind == AgencySettlementService.RepaymentCustomerCancel && repayment.Status == Pending && repayment.DueAt > UtcNow)
            throw new BookingException(409, "Khoản hoàn tiền ứng chưa quá hạn.");
        var agencyId = repayment.AgencyId;
        var now = UtcNow;
        reason = reason.Trim();
        var errors = new List<string>();

        // 1) Đánh dấu mọi khoản còn treo của Agency là đã xử lý vi phạm.
        var open = await db.AgencyRepayments.Where(r => r.AgencyId == agencyId
            && (r.Status == Pending || r.Status == AgencySettlementService.RepaymentOverdue || r.Status == AgencySettlementService.RepaymentExpired)).ToListAsync(ct);
        foreach (var r in open.Where(r => r.Kind == AgencySettlementService.RepaymentCustomerCancel || r.Id == repaymentId))
        {
            r.Status = AgencySettlementService.RepaymentDefaulted;
            r.ResolvedBy = adminId;
            r.ResolvedAt = r.UpdatedAt = now;
            r.Note = Truncate($"Xử lý vi phạm: {reason}", 500);
        }
        await db.SaveChangesAsync(ct);

        // 2) Hủy đơn bị bỏ và các đơn chưa khởi hành của Agency: khách được hoàn 100%.
        var ids = await db.Bookings.AsNoTracking().Where(b => b.Tour!.AgencyId == agencyId && b.Status != null && Upcoming.Contains(b.Status.Value))
            .Select(b => new { b.Id, b.StartDate }).ToListAsync(ct);
        var cancelled = 0;
        foreach (var b in ids.Where(b => b.Id == repayment.BookingId || CancellationPolicy.DaysBeforeDeparture(b.StartDate, now) > 0))
        {
            db.ChangeTracker.Clear();
            try
            {
                // Lý do khách nhìn thấy: không nêu chuyện vi phạm/tiền ứng nội bộ (đã có trong thông báo cho Admin và Agency).
                await bookings.ForceAgencyCancel(agencyId, b.Id,
                    "Công ty lữ hành không thể tổ chức tour này. TripOps đã hủy đơn và hoàn 100% số tiền bạn đã thanh toán.",
                    ct, fullRefund: true);
                cancelled++;
            }
            catch (BookingException exception)
            {
                errors.Add($"Booking #{b.Id}: {exception.Message}");
            }
        }
        db.ChangeTracker.Clear();

        // 3) Khóa tài khoản Agency (tour bị ẩn khỏi trang công khai).
        var user = await db.Users.SingleAsync(u => u.Id == agencyId, ct);
        if (user.Status != UserStatus.Banned)
        {
            user.Status = UserStatus.Banned;
            user.BanReason = Truncate($"Không hoàn tiền ứng đúng hạn / bỏ tour: {reason}", 1000);
            user.BannedAt = now;
        }
        await db.SaveChangesAsync(ct);

        // 4) Công nợ (tiền ứng chưa thu hồi, kể cả các đơn vừa hủy) trừ vào ký quỹ.
        var debt = await settlements.AgencyDebtOf(agencyId, ct);
        var profile = await db.BusinessProfiles.AsNoTracking().SingleAsync(p => p.UserId == agencyId, ct);
        var seize = Math.Min(profile.DepositBalance, debt);
        if (seize > 0)
        {
            db.AgencyDepositTransactions.Add(new AgencyDepositTransaction
            {
                AgencyId = agencyId, Kind = Seize, Amount = seize, Status = Paid, Method = MethodSystem, RepaymentId = repaymentId,
                Note = Truncate($"Giữ ký quỹ bù công nợ tiền ứng: {reason}", 500), CreatedBy = adminId, CreatedAt = now, CompletedAt = now, UpdatedAt = now,
            });
            await db.SaveChangesAsync(ct);
            await RecalculateBalance(agencyId, ct);
        }
        var remaining = Math.Max(0, debt - seize);
        var summary = $"Đã xử lý vi phạm của {profile.BusinessName ?? user.Name}: hủy {cancelled} booking (khách được hoàn 100%), khóa tài khoản, " +
                      $"giữ {Vnd(seize)} ký quỹ" + (remaining > 0 ? $", còn công nợ {Vnd(remaining)} (trừ vào quyết toán tour đang chạy / đòi theo hợp đồng)." : ".") +
                      (errors.Count > 0 ? $" Chưa hủy được: {string.Join("; ", errors)}" : "");
        await WorkflowNotice.QueueAdminsAsync(db, summary, ct, repayment.BookingId, adminId);
        WorkflowNotice.Queue(db, agencyId, $"Tài khoản của bạn bị khóa vì không hoàn tiền ứng đúng hạn / bỏ tour. TripOps đã giữ {Vnd(seize)} ký quỹ" +
            (remaining > 0 ? $" và ghi nhận công nợ {Vnd(remaining)}." : "."), repayment.BookingId, actorId: adminId);
        await db.SaveChangesAsync(ct);
        logger.LogWarning("Agency {AgencyId} enforced: {Summary}", agencyId, summary);
        return await Overview(agencyId, ct);
    }

    // ------------------------------------------------------------ chạy định kỳ

    /// <summary>
    /// Lượt chạy định kỳ (không chuyển tiền ra): hết hạn yêu cầu hủy 48 giờ, nhắc hạn hoàn tiền ứng, đánh dấu quá hạn,
    /// phát hiện Agency bỏ tour. Chỉ tự xử lý vi phạm khi Settlement:AutoEnforceEnabled = true.
    /// </summary>
    public async Task<AgencyLiabilityRunDto> Run(CancellationToken ct)
    {
        var now = UtcNow;
        int expired = 0, reminded = 0, overdue = 0, flagged = 0, enforced = 0;
        var errors = new List<string>();
        var rows = await db.AgencyRepayments.Include(r => r.BookingAgency).ThenInclude(a => a.Booking)
            .Where(r => r.Status == Pending || r.Status == AgencySettlementService.RepaymentExpired || r.Status == AgencySettlementService.RepaymentOverdue)
            .ToListAsync(ct);
        foreach (var r in rows)
        {
            var booking = r.BookingAgency.Booking;
            if (r.Kind == AgencySettlementService.RepaymentAgencyCancel && r.Status == Pending && r.DueAt <= now)
            {
                r.Status = AgencySettlementService.RepaymentExpired;
                r.UpdatedAt = now;
                r.CheckoutUrl = null;
                expired++;
                WorkflowNotice.Queue(db, r.AgencyId, $"Yêu cầu hủy booking {booking.BookingCode} đã hết hiệu lực vì chưa hoàn {Vnd(r.Amount)} tiền ứng. " +
                    "Bạn vẫn phải tổ chức tour; vào Thu chi → Ký quỹ & công nợ, bấm \"Xác nhận tổ chức tour\". Không tổ chức tour sẽ bị xử lý vi phạm.", booking.Id);
                await WorkflowNotice.QueueAdminsAsync(db, $"Yêu cầu hủy booking {booking.BookingCode} của Agency đã hết hạn mà Agency chưa hoàn tiền ứng.", ct, booking.Id);
            }
            else if (r.Kind == AgencySettlementService.RepaymentCustomerCancel && r.Status == Pending)
            {
                var left = r.DueAt - now;
                if (left <= TimeSpan.Zero)
                {
                    r.Status = AgencySettlementService.RepaymentOverdue;
                    r.RemindersSent = 3;
                    r.UpdatedAt = now;
                    overdue++;
                    WorkflowNotice.Queue(db, r.AgencyId, $"Đã quá hạn hoàn {Vnd(r.Amount)} tiền ứng của booking {booking.BookingCode}. " +
                        "TripOps có thể giữ tiền ký quỹ và khóa tài khoản của bạn.", booking.Id);
                    await WorkflowNotice.QueueAdminsAsync(db, $"Agency quá hạn hoàn {Vnd(r.Amount)} tiền ứng của booking {booking.BookingCode}: cần xử lý vi phạm.", ct, booking.Id);
                }
                else if (left <= TimeSpan.FromDays(1) && r.RemindersSent < 2 || left <= TimeSpan.FromDays(3) && r.RemindersSent < 1)
                {
                    r.RemindersSent = left <= TimeSpan.FromDays(1) ? 2 : 1;
                    r.UpdatedAt = now;
                    reminded++;
                    WorkflowNotice.Queue(db, r.AgencyId, $"Nhắc: còn {(left.TotalHours < 24 ? $"{Math.Max(1, (int)left.TotalHours)} giờ" : $"{(int)Math.Ceiling(left.TotalDays)} ngày")} " +
                        $"để hoàn {Vnd(r.Amount)} tiền ứng của booking {booking.BookingCode} (hạn {VietnamText(r.DueAt)}).", booking.Id);
                }
            }
            // Vừa hết hạn ở trên cũng xét luôn: tour đã sát ngày thì báo Admin ngay trong lượt này.
            if (AbandonRisk(r, booking, now) && r.RemindersSent < AbandonFlag)
            {
                r.RemindersSent = AbandonFlag;
                r.UpdatedAt = now;
                flagged++;
                await WorkflowNotice.QueueAdminsAsync(db, $"Nghi Agency bỏ tour: booking {booking.BookingCode} khởi hành {booking.StartDate:dd/MM/yyyy}, " +
                    "Agency đã xin hủy nhưng không hoàn tiền ứng và chưa xác nhận tổ chức tour. Vào Ký quỹ & công nợ để xử lý.", ct, booking.Id);
            }
        }
        foreach (var d in await db.AgencyDepositTransactions.Where(d => d.Kind == Topup && d.Status == Pending && d.Method == MethodPayOs && d.ExpiresAt < now).ToListAsync(ct))
        {
            d.Status = "expired";
            d.UpdatedAt = now;
        }
        await db.SaveChangesAsync(ct);

        if (options.AutoEnforceEnabled)
        {
            var due = await db.AgencyRepayments.Include(r => r.BookingAgency).ThenInclude(a => a.Booking).AsNoTracking()
                .Where(r => r.Status == AgencySettlementService.RepaymentOverdue || r.Status == AgencySettlementService.RepaymentExpired).ToListAsync(ct);
            foreach (var r in due.Where(r => r.Status == AgencySettlementService.RepaymentOverdue || AbandonRisk(r, r.BookingAgency.Booking, now))
                         .GroupBy(r => r.AgencyId).Select(g => g.First()))
            {
                try
                {
                    await Enforce(null, r.Id, r.Status == AgencySettlementService.RepaymentOverdue ? "Quá hạn hoàn tiền ứng." : "Bỏ tour đã nhận ứng.", ct);
                    enforced++;
                }
                catch (BookingException exception)
                {
                    errors.Add($"Khoản #{r.Id}: {exception.Message}");
                }
            }
        }
        return new AgencyLiabilityRunDto(expired, reminded, overdue, flagged, enforced, errors);
    }

    // ------------------------------------------------------------ tiện ích

    private async Task<BusinessProfile> ActiveProfile(string agencyId, CancellationToken ct)
    {
        var user = await db.Users.Include(u => u.BusinessProfile)
            .SingleOrDefaultAsync(u => u.Id == agencyId && u.Role == UserRole.TravelAgency, ct)
            ?? throw new BookingException(404, "Không tìm thấy Agency.");
        if (user.Status != UserStatus.Active) throw new BookingException(403, "Tài khoản Agency đang bị khóa.");
        return user.BusinessProfile ?? throw new BookingException(409, "Agency chưa có hồ sơ doanh nghiệp.");
    }

    private void RequireGateway()
    {
        if (!payOs.Options.IsConfigured)
            throw new BookingException(503, "Cổng payOS chưa được cấu hình. Vui lòng chuyển khoản cho TripOps và nhờ Admin ghi nhận.");
    }

    private static AgencyDepositTxDto DepositDto(AgencyDepositTransaction d) => new(d.Id, d.Kind, d.Amount, d.Status, d.Method,
        d.Status == Pending && d.Kind == Topup ? d.CheckoutUrl : null, d.ExpiresAt is { } e ? Utc(e) : null, d.BankReferenceCode, d.Note,
        Utc(d.CreatedAt), d.CompletedAt is { } c ? Utc(c) : null);

    private static long NewOrderCode(DateTime now) => OrderCodeBase
        + long.Parse(now.ToString("yyMMddHHmmss", CultureInfo.InvariantCulture), CultureInfo.InvariantCulture) * 1000
        + Random.Shared.Next(0, 1000);

    private static DateTime Utc(DateTime value) => DateTime.SpecifyKind(value, DateTimeKind.Utc);
    private static decimal Money(decimal value) => decimal.Round(value, 0, MidpointRounding.AwayFromZero);
    private static string Vnd(decimal value) => $"{value.ToString("N0", Vietnamese)}đ";
    private static string Truncate(string value, int max) => value.Length <= max ? value : value[..max];
    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
    private static string VietnamText(DateTime utc) =>
        DateTime.SpecifyKind(utc, DateTimeKind.Utc).AddHours(7).ToString("HH:mm dd/MM/yyyy", CultureInfo.InvariantCulture);
}
