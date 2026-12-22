using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Bookings;
using TripOps.Service.Payments;

namespace TripOps.Service.Settlements;

// Ứng trước cho Agency (trước ngày khởi hành) để Agency có vốn đặt khách sạn, xe…
//  - Hết 72 giờ sau lần khách trả tiền đầu tiên (thời gian khách được hủy miễn phí): ứng 20% phần Agency được nhận.
//    Đơn gấp (lúc khách trả tiền còn dưới 15 ngày trước khởi hành) không có quyền hủy miễn phí nên không chờ 72 giờ:
//    khách trả xong là ứng được ngay (phí hủy lúc đó đã ≥ 40% nên ứng thẳng 40%).
//  - Khi phí hủy của đơn đạt 40% (bảng mặc định: còn ≤ 29 ngày): ứng thêm, tổng 40%.
//  - "Phần Agency được nhận" = phần giá trị tour của Agency − phí sàn. Mức ứng không bao giờ vượt quá phí hủy lúc đó,
//    nên nếu khách hủy, tiền TripOps đang giữ luôn đủ hoàn cho khách và phí hủy (phần của Agency) đã bao trọn số đã ứng.
//  - Kết thúc tour: quyết toán = phần Agency được nhận − số đã ứng.
//  - Agency tự hủy tour (khách được hoàn 100%): số đã ứng thành công nợ, trừ vào các lần quyết toán sau;
//    còn nợ thì không được ứng tiền mới.
// VD: tour 100.000.000đ, phí sàn 12% → Agency được nhận 88.000.000đ; ứng 17.600.000đ rồi lên 35.200.000đ;
//     kết thúc tour chuyển nốt 52.800.000đ.
public sealed partial class AgencySettlementService
{
    public const decimal FirstAdvancePercent = 20m;
    public const decimal FullAdvancePercent = 40m;

    private sealed record AdvanceCalc(decimal Share, decimal FeePercent, decimal NetShare, decimal Paid, decimal CancellationFee,
        decimal TargetPercent, decimal Target, decimal Advanced, decimal Due, DateTime? NextAt,
        List<string> Blockers, List<string> AutoBlockers, string? BankName, string? BankBin, string? Account, string? Holder,
        bool Urgent = false);

    /// <summary>
    /// Các đơn đang chờ khởi hành, và đơn đã nhận tiền ứng (để thấy số đã ứng, công nợ). Đơn đã hủy mà chưa ứng đồng nào thì không hiện.
    /// agencyId = null: mọi Agency (Admin).
    /// </summary>
    public async Task<IReadOnlyList<AdvancePlanDto>> AdvancePlans(string? agencyId, CancellationToken ct)
    {
        var query = AdvanceRows().Where(a => a.Booking.Status == BookingStatus.Deposited || a.Booking.Status == BookingStatus.Confirmed
            || a.Booking.Status == BookingStatus.Paid || a.Advances.Any(x => x.Status == SettlementStatus.Paid));
        if (agencyId is not null) query = query.Where(a => a.AgencyId == agencyId);
        var rows = await query.ToListAsync(ct);
        var debts = await Debts(rows.Select(r => r.AgencyId).Distinct().ToList(), ct);
        var fee = await FeePercentAt(UtcNow, ct);
        return rows.Select(row =>
            {
                var debt = debts.GetValueOrDefault(row.AgencyId)?.Outstanding(0) ?? 0;
                return PlanDto(row, Calculate(row, fee, debt), debt);
            })
            .OrderByDescending(p => p.Urgent).ThenByDescending(p => p.Due > 0 && p.Blockers.Count == 0)
            .ThenBy(p => p.StartDate).ThenBy(p => p.BookingAgencyId).ToList();
    }

    public async Task<AdvancePlanDto> AdvancePlan(int bookingAgencyId, CancellationToken ct)
    {
        var row = await AdvanceRows().SingleOrDefaultAsync(a => a.Id == bookingAgencyId, ct)
            ?? throw new BookingException(404, "Không tìm thấy phần của Agency trong booking.");
        var debt = (await Debts([row.AgencyId], ct)).GetValueOrDefault(row.AgencyId)?.Outstanding(0) ?? 0;
        return PlanDto(row, Calculate(row, await FeePercentAt(UtcNow, ct), debt), debt);
    }

    /// <summary>Admin ứng ngay qua chi hộ payOS đúng số còn được ứng.</summary>
    public async Task<AdvancePlanDto> AdvancePayoutNow(string adminId, int bookingAgencyId, CancellationToken ct)
    {
        await StartAdvance(adminId, bookingAgencyId, automatic: false, ct);
        return await AdvancePlan(bookingAgencyId, ct);
    }

    /// <summary>Admin đã chuyển khoản tay số còn được ứng: ghi nhận mã giao dịch.</summary>
    public async Task<AdvancePlanDto> AdvanceRecordManual(string adminId, int bookingAgencyId, AdvanceManualRequest request, CancellationToken ct)
    {
        var bookingId = await BookingOf(bookingAgencyId, ct);
        await using (var transaction = await Lock(bookingId, ct))
        {
            var (row, calc) = await LoadAdvance(bookingAgencyId, ct);
            if (calc.Blockers.Count > 0) throw new BookingException(409, string.Join(" ", calc.Blockers));
            var now = UtcNow;
            var advance = NewAdvance(row, calc, MethodManual, adminId, now);
            advance.Status = SettlementStatus.Paid;
            advance.TransferredAt = now;
            advance.BankReferenceCode = Truncate(request.TransactionCode.Trim(), 100);
            advance.Note = Clean(request.Note) is { } note ? Truncate(note, 500) : null;
            db.AgencyAdvances.Add(advance);
            NotifyAdvancePaid(row, advance);
            await db.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
        }
        return await AdvancePlan(bookingAgencyId, ct);
    }

    /// <summary>Hỏi payOS kết quả lệnh ứng đang chạy.</summary>
    public async Task<AdvancePlanDto> AdvanceSync(int advanceId, CancellationToken ct)
    {
        var advance = await db.AgencyAdvances.AsNoTracking().SingleOrDefaultAsync(a => a.Id == advanceId, ct)
            ?? throw new BookingException(404, "Không tìm thấy khoản ứng.");
        if (advance.Status != SettlementStatus.Processing || advance.Method != MethodPayOs)
            return await AdvancePlan(advance.BookingAgencyId, ct);
        if (!payouts.Options.IsConfigured)
            throw new BookingException(503, "Chưa cấu hình kênh chuyển tiền payOS (PayOsPayout).");
        PayOsPayoutInfo? info;
        try
        {
            info = advance.GatewayId is { Length: > 0 } gatewayId
                ? await payouts.Get(gatewayId, ct)
                : await payouts.FindByReference(advance.Reference, ct);
        }
        catch (PayOsPayoutException exception)
        {
            throw new BookingException(502, exception.Message);
        }
        if (info is null)
        {
            if (UtcNow - DateTime.SpecifyKind(advance.UpdatedAt ?? advance.CreatedAt, DateTimeKind.Utc) < TimeSpan.FromMinutes(2))
                return await AdvancePlan(advance.BookingAgencyId, ct);
            await ApplyAdvance(advance.BookingId, advanceId, null, "payOS không có lệnh chi này (lệnh chưa được tạo).", ct);
        }
        else await ApplyAdvance(advance.BookingId, advanceId, info, null, ct);
        return await AdvancePlan(advance.BookingAgencyId, ct);
    }

    /// <summary>Lượt tự động: cập nhật lệnh ứng đang chạy, rồi ứng cho mọi đơn đã tới mức và đủ điều kiện.</summary>
    /// <summary>
    /// Lần chuyển gần nhất của đợt đang cần ứng (20% hay lên 40%) bị lỗi: lượt tự động bỏ qua, không thử lại mãi
    /// (mỗi lần thử là một lệnh chi hộ mới). Admin xem lý do rồi bấm chuyển lại hoặc ghi nhận chuyển tay.
    /// </summary>
    public static bool LastAttemptFailed(AdvancePlanDto plan)
    {
        var stage = plan.TargetPercent >= FullAdvancePercent ? 2 : 1;
        var last = plan.Advances.Where(a => a.Stage == stage).OrderByDescending(a => a.CreatedAt).ThenByDescending(a => a.Id).FirstOrDefault();
        return last?.Status == nameof(SettlementStatus.Failed);
    }

    private async Task<(int Started, int Synced, List<string> Errors)> RunDueAdvances(CancellationToken ct)
    {
        var errors = new List<string>();
        var synced = 0;
        var processing = await db.AgencyAdvances.AsNoTracking()
            .Where(a => a.Status == SettlementStatus.Processing && a.Method == MethodPayOs).Select(a => a.Id).ToListAsync(ct);
        foreach (var id in processing)
        {
            try { await AdvanceSync(id, ct); synced++; }
            catch (BookingException exception) { errors.Add($"Ứng #{id}: {exception.Message}"); }
        }
        var started = 0;
        foreach (var plan in await AdvancePlans(null, ct))
        {
            if (plan.Due <= 0 || plan.AutoBlockers.Count > 0 || LastAttemptFailed(plan)) continue;
            try
            {
                if (await StartAdvance(null, plan.BookingAgencyId, automatic: true, ct)) started++;
            }
            catch (BookingException exception)
            {
                errors.Add($"Ứng {plan.BookingCode}: {exception.Message}");
                logger.LogWarning("Automatic advance for booking agency {Id} failed: {Message}", plan.BookingAgencyId, exception.Message);
            }
        }
        return (started, synced, errors);
    }

    private async Task<bool> StartAdvance(string? adminId, int bookingAgencyId, bool automatic, CancellationToken ct)
    {
        if (!payouts.Options.IsConfigured)
            throw new BookingException(503, "Chưa cấu hình kênh chuyển tiền payOS (PayOsPayout:ClientId/ApiKey/ChecksumKey).");
        var bookingId = await BookingOf(bookingAgencyId, ct);
        int advanceId;
        string reference, bin, account, bookingCode;
        long amount;
        await using (var transaction = await Lock(bookingId, ct))
        {
            var (row, calc) = await LoadAdvance(bookingAgencyId, ct);
            if (automatic && calc.AutoBlockers.Count > 0) return false;
            if (calc.Blockers.Count > 0) throw new BookingException(409, string.Join(" ", calc.Blockers));
            account = calc.Account ?? throw new BookingException(409, "Agency chưa nhập tài khoản ngân hàng nhận tiền.");
            bin = calc.BankBin ?? throw new BookingException(422,
                $"Ngân hàng \"{calc.BankName}\" chưa có trong danh sách chi tự động. Vui lòng chuyển khoản tay rồi ghi nhận.");
            var advance = NewAdvance(row, calc, MethodPayOs, adminId, UtcNow);
            advance.Note = automatic ? "Hệ thống tự ứng trước khi khởi hành." : null;
            db.AgencyAdvances.Add(advance);
            await db.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
            (advanceId, reference, amount, bookingCode) = (advance.Id, advance.Reference, (long)advance.Amount, row.Booking.BookingCode);
        }

        PayOsPayoutInfo info;
        try
        {
            var code = new string((bookingCode ?? "").Where(char.IsAsciiLetterOrDigit).ToArray());
            var description = code.Length is > 0 and <= 12 ? $"TripOps ung truoc {code}" : $"TripOps ung truoc {bookingId}";
            info = await payouts.Create(reference, amount, description, bin, account, ct, "settlement");
        }
        catch (PayOsPayoutException exception) when (exception.Definite)
        {
            await ApplyAdvance(bookingId, advanceId, null, exception.Message, ct);
            throw new BookingException(502, $"{exception.Message} Chưa có tiền ra; khoản ứng chuyển sang \"Lỗi\", có thể thử lại.");
        }
        catch (PayOsPayoutException exception)
        {
            logger.LogWarning("Advance payout {Reference} has an unknown result: {Message}", reference, exception.Message);
            throw new BookingException(502, $"{exception.Message} Chưa chắc payOS đã nhận lệnh: bấm \"Kiểm tra\" sau ít phút, KHÔNG chuyển tay để tránh trả hai lần.");
        }
        await ApplyAdvance(bookingId, advanceId, info, null, ct);
        return true;
    }

    private async Task ApplyAdvance(int bookingId, int advanceId, PayOsPayoutInfo? info, string? failure, CancellationToken ct)
    {
        await using var transaction = await Lock(bookingId, ct);
        db.ChangeTracker.Clear();
        var advance = await db.AgencyAdvances.Include(a => a.BookingAgency).ThenInclude(r => r.Booking)
            .SingleAsync(a => a.Id == advanceId, ct);
        if (advance.Status != SettlementStatus.Processing)
        {
            await transaction.CommitAsync(ct);
            return;
        }
        var now = UtcNow;
        if (info is not null) advance.GatewayId = Truncate(info.Id, 100);
        if (info is { Succeeded: true })
        {
            advance.Status = SettlementStatus.Paid;
            advance.TransferredAt = info.TransactionTime ?? now;
            advance.BankReferenceCode = Truncate(info.BankReference ?? info.Id, 100);
            NotifyAdvancePaid(advance.BookingAgency, advance);
        }
        else if (info is null || info.Failed)
        {
            advance.Status = SettlementStatus.Failed;
            advance.Note = Truncate($"Chi hộ không thành công: {failure ?? info?.ErrorMessage ?? $"payOS báo {info?.State ?? info?.ApprovalState}."}", 500);
        }
        advance.UpdatedAt = now;
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
    }

    private AgencyAdvance NewAdvance(BookingAgency row, AdvanceCalc calc, string method, string? adminId, DateTime now)
    {
        var stage = calc.TargetPercent >= FullAdvancePercent ? 2 : 1;
        var attempt = row.Advances.Count(a => a.Stage == stage) + 1;
        return new AgencyAdvance
        {
            BookingAgencyId = row.Id,
            BookingId = row.BookingId,
            AgencyId = row.AgencyId,
            Stage = stage,
            Amount = calc.Due,
            Status = SettlementStatus.Processing,
            Method = method,
            Reference = $"ADV-{row.Id}-{stage}-{attempt}",
            BankName = calc.BankName is null ? null : Truncate(calc.BankName, 100),
            AccountNumber = calc.Account is null ? null : Truncate(calc.Account, 50),
            AccountHolder = calc.Holder is null ? null : Truncate(calc.Holder, 150),
            CreatedBy = adminId,
            CreatedAt = now,
            UpdatedAt = now,
        };
    }

    private void NotifyAdvancePaid(BookingAgency row, AgencyAdvance advance) => db.WorkflowNotifications.Add(new WorkflowNotification
    {
        UserId = row.AgencyId,
        BookingId = row.BookingId,
        Message = $"TripOps đã ứng trước {Vnd(advance.Amount)} cho booking {row.Booking.BookingCode}" +
                  (advance.AccountNumber is { } account ? $" vào tài khoản {Mask(account)}." : ".") +
                  " Số này được trừ khi quyết toán sau khi tour kết thúc."
    });

    private async Task<(BookingAgency Row, AdvanceCalc Calc)> LoadAdvance(int bookingAgencyId, CancellationToken ct)
    {
        db.ChangeTracker.Clear();
        var row = await db.BookingAgencies
            .Include(a => a.Agency).ThenInclude(u => u.BusinessProfile)
            .Include(a => a.Advances)
            .Include(a => a.Repayments)
            .Include(a => a.Booking).ThenInclude(b => b.PaymentTransactions)
            .Include(a => a.Booking).ThenInclude(b => b.RefundRequests)
            .Include(a => a.Booking).ThenInclude(b => b.BookingAgencies)
            .AsSplitQuery()
            .SingleOrDefaultAsync(a => a.Id == bookingAgencyId, ct)
            ?? throw new BookingException(404, "Không tìm thấy phần của Agency trong booking.");
        var debts = await Debts([row.AgencyId], ct);
        return (row, Calculate(row, await FeePercentAt(UtcNow, ct), debts.GetValueOrDefault(row.AgencyId)?.Outstanding(0) ?? 0));
    }

    private AdvanceCalc Calculate(BookingAgency row, decimal currentFeePercent, decimal agencyDebt)
    {
        var booking = row.Booking;
        var now = UtcNow;
        var alliance = booking.BookingAgencies.Count > 1;
        var share = alliance ? Math.Max(0, row.FinalAmount) : booking.TotalAmount;
        var feePercent = row.FeePercent ?? currentFeePercent;
        var netShare = Math.Max(0, share - Money(share * feePercent / 100m));
        var paid = Math.Max(0, BookingBilling.NetPaidAmount(booking));
        // Phần khách đã trả thuộc về Agency này (sau phí sàn): không ứng quá số khách thực trả.
        var paidNet = booking.TotalAmount <= 0 ? 0 : Money(Math.Min(paid, booking.TotalAmount) * share / booking.TotalAmount * (100m - feePercent) / 100m);
        var advanced = row.Advances.Where(a => a.Status is SettlementStatus.Paid or SettlementStatus.Processing).Sum(a => a.Amount);
        var terms = Contracts.ContractTerms.Parse(booking.ContractTermsSnapshot);
        var days = CancellationPolicy.DaysBeforeDeparture(booking.StartDate, now);
        var cancellationFee = days > 0 ? terms.FeePercent(days, coolingOff: false) : 100m;
        var target = cancellationFee >= FullAdvancePercent ? FullAdvancePercent : cancellationFee >= FirstAdvancePercent ? FirstAdvancePercent : 0m;
        var firstPaid = booking.PaymentTransactions.Where(t => t.Status == PaymentTransactionStatus.Success && t.PaidAt != null)
            .Select(t => t.PaidAt).Min() is { } at ? DateTime.SpecifyKind(at, DateTimeKind.Utc) : (DateTime?)null;

        var blockers = new List<string>();
        DateTime? next = null;
        if (booking.Status is not (BookingStatus.Deposited or BookingStatus.Confirmed or BookingStatus.Paid))
            blockers.Add(booking.Status is BookingStatus.Cancelled or BookingStatus.Rejected
                ? "Đơn đã hủy: không ứng tiền."
                : booking.Status is BookingStatus.InProgress or BookingStatus.Completed
                    ? "Tour đã khởi hành: phần còn lại được quyết toán sau khi tour kết thúc."
                    : "Khách chưa đặt cọc.");
        else if (firstPaid is null) blockers.Add("Khách chưa thanh toán.");
        else if (CancellationPolicy.InCoolingOff(firstPaid, days, now))
        {
            next = firstPaid.Value + CancellationPolicy.CoolingOff;
            blockers.Add($"Chưa hết 72 giờ khách được hủy miễn phí (đến {VietnamText(next.Value)}).");
        }
        else if (days <= 0) blockers.Add("Tour đã khởi hành: phần còn lại được quyết toán sau khi tour kết thúc.");
        else if (target <= 0) blockers.Add($"Phí hủy hiện tại {cancellationFee:0.##}% chưa đủ để ứng tiền.");
        if (target < FullAdvancePercent && days > 0)
        {
            // Ngày đầu tiên phí hủy đạt 40% (theo điều khoản của đơn).
            for (var d = days - 1; d >= 1; d--)
                if (terms.FeePercent(d, false) >= FullAdvancePercent)
                {
                    var raiseAt = PaymentRules.VietnamMidnightUtc(booking.StartDate.AddDays(-d));
                    next = next is { } earlier && earlier < raiseAt ? earlier : raiseAt;
                    break;
                }
        }
        if (booking.RefundRequests.Any(r => r.Status is RefundStatus.Pending or RefundStatus.Reviewing or RefundStatus.Approved))
            blockers.Add("Đơn đang có yêu cầu hủy/hoàn tiền chưa xử lý xong.");
        if (row.Advances.Any(a => a.Status == SettlementStatus.Processing))
            blockers.Add("Đang có lệnh ứng chờ payOS báo kết quả.");
        if (row.Repayments.Any(r => r.Status == RepaymentPending && r.Kind == RepaymentAgencyCancel))
            blockers.Add("Agency đang xin hủy tour này (chờ Agency hoàn tiền ứng): không ứng thêm.");
        if (agencyDebt > 0)
            blockers.Add($"Agency đang có công nợ {Vnd(agencyDebt)} (tiền ứng của tour đã tự hủy): chưa ứng tiền mới.");

        var targetAmount = Math.Min(Money(netShare * target / 100m), paidNet);
        var due = blockers.Count == 0 ? Math.Max(0, targetAmount - advanced) : 0;
        if (blockers.Count == 0 && due <= 0)
            blockers.Add(target >= FullAdvancePercent ? "Đã ứng đủ 40%." : $"Đã ứng đủ mức {target:0.##}% hiện tại.");

        var profile = row.Agency?.BusinessProfile;
        var bankName = profile?.BankName;
        var account = profile?.BankAccountNumber;
        var bin = VietnamBanks.BinOf(bankName);
        var auto = new List<string>(blockers);
        if (account is null) auto.Add("Agency chưa nhập tài khoản ngân hàng nhận tiền.");
        else if (bin is null) auto.Add($"Ngân hàng \"{bankName}\" không hỗ trợ chuyển tự động.");
        if (profile?.BankAccountUpdatedAt is { } changed && options.BankAccountCooldownHours > 0 &&
            now - DateTime.SpecifyKind(changed, DateTimeKind.Utc) < TimeSpan.FromHours(options.BankAccountCooldownHours))
            auto.Add($"Agency vừa đổi tài khoản nhận trong {options.BankAccountCooldownHours} giờ qua: chờ hết thời gian hoặc Admin chuyển.");
        if (!payouts.Options.IsConfigured) auto.Add("Chưa cấu hình kênh chuyển tiền payOS.");
        // Gấp: khởi hành còn dưới 15 ngày (khách không còn quyền hủy miễn phí) và còn tiền được ứng.
        var urgent = due > 0 && days > 0 && days < CancellationPolicy.CoolingOffMinDays;
        return new AdvanceCalc(share, feePercent, netShare, paid, cancellationFee, target, targetAmount, advanced, due,
            next, blockers, auto.Distinct().ToList(), bankName, bin, account, profile?.BankAccountHolder, urgent);
    }

    private static AdvancePlanDto PlanDto(BookingAgency row, AdvanceCalc calc, decimal debt) => new(
        row.Id, row.BookingId, row.Booking.BookingCode, row.Booking.Tour?.Name, row.Booking.StartDate,
        row.AgencyId, row.Agency?.BusinessProfile?.BusinessName ?? row.Agency?.Name ?? row.AgencyId, row.IsHost == true,
        (row.Booking.Status ?? BookingStatus.Pending).ToString(),
        calc.Share, calc.FeePercent, calc.NetShare, calc.Paid, calc.CancellationFee,
        calc.TargetPercent, calc.Target, calc.Advanced, calc.Due, Utc(calc.NextAt),
        calc.Blockers, calc.AutoBlockers,
        row.Advances.OrderBy(a => a.CreatedAt).ThenBy(a => a.Id).Select(a => new AdvanceDto(a.Id, a.Stage, a.Amount, a.Status.ToString(),
            a.Method, a.Reference, Utc(a.TransferredAt), a.BankReferenceCode, a.Note, DateTime.SpecifyKind(a.CreatedAt, DateTimeKind.Utc))).ToList(),
        calc.BankName, calc.Account, calc.Holder, debt,
        Urgent: calc.Urgent);

    private IQueryable<BookingAgency> AdvanceRows() => db.BookingAgencies.AsNoTrackingWithIdentityResolution()
        .Include(a => a.Agency).ThenInclude(u => u.BusinessProfile)
        .Include(a => a.Advances)
        .Include(a => a.Repayments)
        .Include(a => a.Booking).ThenInclude(b => b.Tour)
        .Include(a => a.Booking).ThenInclude(b => b.PaymentTransactions)
        .Include(a => a.Booking).ThenInclude(b => b.RefundRequests)
        .Include(a => a.Booking).ThenInclude(b => b.BookingAgencies)
        .AsSplitQuery();

    // ------------------------------------------------------------ công nợ

    /// <summary>Phí hủy TripOps sẽ giữ lại sau khi hoàn xong cho khách: tính cả khoản hoàn đang chờ chuyển (theo số gợi ý).</summary>
    public static decimal ExpectedCancellationRetained(Booking booking) => Math.Max(0, BookingBilling.NetPaidAmount(booking)
        - booking.RefundRequests.Where(r => r.Reason != BookingBilling.PriceReductionReason && r.Status != RefundStatus.Rejected)
            .Sum(r => r.Status == RefundStatus.Completed
                ? r.ApprovedRefundAmount ?? 0
                : Math.Max(0, Money(r.OriginalPaidAmount - (r.RefundFee ?? 0)))));

    /// <summary>Tiền ứng Agency còn giữ của một dòng: đã ứng (thành công) − đã hoàn lại cho TripOps.</summary>
    public static decimal AdvanceOutstanding(BookingAgency row) => Math.Max(0,
        row.Advances.Where(a => a.Status == SettlementStatus.Paid).Sum(a => a.Amount)
        - row.Repayments.Where(r => r.Status == RepaymentPaid).Sum(r => r.Amount));

    /// <summary>Công nợ hiện tại của một Agency (sau khi trừ phần đã khấu trừ ở các khoản quyết toán và ký quỹ đã giữ).</summary>
    public async Task<decimal> AgencyDebtOf(string agencyId, CancellationToken ct) =>
        (await Debts([agencyId], ct)).GetValueOrDefault(agencyId)?.Outstanding(0) ?? 0;

    /// <summary>Công nợ của Agency: tổng tiền đã ứng vượt phần phí hủy Agency được giữ ở các đơn đã hủy; Deducted = đã trừ ở từng khoản quyết toán.</summary>
    private sealed record AgencyDebt(decimal Total, Dictionary<int, decimal> Deducted)
    {
        /// <summary>Còn nợ khi tính cho khoản quyết toán <paramref name="rowId"/> (không tính phần chính khoản đó đã trừ).</summary>
        public decimal Outstanding(int rowId) => Math.Max(0, Total - Deducted.Where(d => d.Key != rowId).Sum(d => d.Value));
    }

    private async Task<Dictionary<string, AgencyDebt>> Debts(IReadOnlyCollection<string> agencyIds, CancellationToken ct)
    {
        var result = new Dictionary<string, AgencyDebt>();
        if (agencyIds.Count == 0) return result;
        var cancelled = await db.BookingAgencies.AsNoTrackingWithIdentityResolution()
            .Where(a => agencyIds.Contains(a.AgencyId) && a.Booking.Status == BookingStatus.Cancelled
                && a.Advances.Any(x => x.Status == SettlementStatus.Paid))
            .Include(a => a.Advances)
            .Include(a => a.Repayments)
            .Include(a => a.Booking).ThenInclude(b => b.PaymentTransactions)
            .Include(a => a.Booking).ThenInclude(b => b.RefundRequests)
            .Include(a => a.Booking).ThenInclude(b => b.BookingAgencies)
            .AsSplitQuery().ToListAsync(ct);
        var deducted = await db.BookingAgencies.AsNoTracking()
            .Where(a => agencyIds.Contains(a.AgencyId) && a.DebtDeducted > 0
                && (a.SettlementStatus == SettlementStatus.Paid || a.SettlementStatus == SettlementStatus.Processing))
            .Select(a => new { a.Id, a.AgencyId, a.DebtDeducted }).ToListAsync(ct);
        var seized = await db.AgencyDepositTransactions.AsNoTracking()
            .Where(d => agencyIds.Contains(d.AgencyId) && d.Kind == "seize" && d.Status == "paid")
            .Select(d => new { d.AgencyId, d.Amount }).ToListAsync(ct);
        foreach (var agencyId in agencyIds)
        {
            var total = cancelled.Where(r => r.AgencyId == agencyId).Sum(r =>
            {
                // Tính cả khoản hoàn cho khách còn đang chờ Admin chuyển (VD Agency hủy: khách được hoàn 100% nên Agency không giữ đồng nào).
                var share = CancellationShare(r.Booking, r, ExpectedCancellationRetained(r.Booking));
                var kept = share - Money(share * (r.FeePercent ?? options.DefaultFeePercent) / 100m);
                return Math.Max(0, AdvanceOutstanding(r) - Math.Max(0, kept));
            });
            // Ký quỹ TripOps đã giữ để bù công nợ.
            total = Math.Max(0, total - seized.Where(s => s.AgencyId == agencyId).Sum(s => s.Amount));
            var mine = deducted.Where(d => d.AgencyId == agencyId).ToDictionary(d => d.Id, d => d.DebtDeducted);
            if (total > 0 || mine.Count > 0) result[agencyId] = new AgencyDebt(total, mine);
        }
        return result;
    }
}
