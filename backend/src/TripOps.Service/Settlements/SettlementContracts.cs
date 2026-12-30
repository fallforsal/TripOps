using System.ComponentModel.DataAnnotations;
using Microsoft.Extensions.Configuration;

namespace TripOps.Service.Settlements;

/// <summary>
/// Cấu hình quyết toán (mục "Settlement" trong appsettings / user-secrets).
/// AutoPayoutEnabled mặc định TẮT: bật lên thì hệ thống tự chuyển TIỀN THẬT qua chi hộ payOS.
/// </summary>
public sealed class SettlementOptions
{
    /// <summary>Phí sàn mặc định (%) khi chưa có dòng nào trong system_commission_configs.</summary>
    public decimal DefaultFeePercent { get; init; } = 10m;
    /// <summary>Số ngày chờ sau khi Agency chủ trì bấm hoàn thành rồi mới chuyển tự động (VD 10/11 → 12/11).</summary>
    public int AutoPayoutDelayDays { get; init; } = 2;
    /// <summary>Bật tác vụ chạy ngầm tự chuyển tiền. Mặc định false.</summary>
    public bool AutoPayoutEnabled { get; init; }
    /// <summary>Chu kỳ quét của tác vụ chạy ngầm (phút).</summary>
    public int WorkerIntervalMinutes { get; init; } = 30;
    /// <summary>Agency vừa đổi tài khoản nhận trong khoảng này (giờ) thì không chuyển tự động, chờ Admin.</summary>
    public int BankAccountCooldownHours { get; init; } = 24;
    /// <summary>Số ngày Agency phải hoàn tiền ứng khi khách hủy đơn.</summary>
    public int RepaymentDays { get; init; } = 7;
    /// <summary>Số giờ Agency phải hoàn tiền ứng khi tự xin hủy tour (hết hạn thì yêu cầu hủy mất hiệu lực).</summary>
    public int AgencyCancelHours { get; init; } = 48;
    /// <summary>Còn bấy nhiêu ngày trước khởi hành mà yêu cầu hủy của Agency đã hết hạn, chưa xác nhận tổ chức: coi là bỏ tour.</summary>
    public int AbandonDays { get; init; } = 3;
    /// <summary>
    /// Tự xử lý vi phạm (giữ ký quỹ, khóa Agency, hủy các đơn sắp đi) khi quá hạn hoàn tiền ứng / bỏ tour.
    /// Mặc định false: hệ thống chỉ báo Admin, Admin bấm xử lý.
    /// </summary>
    public bool AutoEnforceEnabled { get; init; }

    public static SettlementOptions From(IConfiguration configuration)
    {
        var section = configuration.GetSection("Settlement");
        return new SettlementOptions
        {
            DefaultFeePercent = section.GetValue("DefaultFeePercent", 10m),
            AutoPayoutDelayDays = Math.Max(0, section.GetValue("AutoPayoutDelayDays", 2)),
            AutoPayoutEnabled = section.GetValue("AutoPayoutEnabled", false),
            WorkerIntervalMinutes = Math.Max(1, section.GetValue("WorkerIntervalMinutes", 30)),
            BankAccountCooldownHours = Math.Max(0, section.GetValue("BankAccountCooldownHours", 24)),
            RepaymentDays = Math.Max(1, section.GetValue("RepaymentDays", 7)),
            AgencyCancelHours = Math.Max(1, section.GetValue("AgencyCancelHours", 48)),
            AbandonDays = Math.Max(0, section.GetValue("AbandonDays", 3)),
            AutoEnforceEnabled = section.GetValue("AutoEnforceEnabled", false),
        };
    }
}

/// <summary>Admin cấu hình tài khoản ngân hàng của sàn và phí sàn (%).</summary>
public sealed record PlatformBankAccountInput(
    [Required, StringLength(150, MinimumLength = 2)] string BankName,
    [Required, StringLength(50, MinimumLength = 6)] string AccountNumber,
    [Required, StringLength(150, MinimumLength = 2)] string AccountHolder,
    [StringLength(150)] string? Branch,
    [StringLength(2000)] string? Notes,
    [Range(0, 50)] decimal CommissionPercent);

/// <summary>Admin chỉ đổi phí sàn (%), không đụng tới STK sàn.</summary>
public sealed record PlatformFeeInput([Range(0, 100)] decimal CommissionPercent);

/// <param name="CommissionPercent">Phí sàn đang áp dụng cho các đơn được duyệt từ bây giờ.</param>
/// <param name="UpcomingPercent">Mức phí đã lên lịch (hiệu lực sau 3 ngày kể từ lúc Admin lưu), nếu có.</param>
/// <param name="UpcomingFrom">Thời điểm mức phí đã lên lịch bắt đầu áp dụng (UTC).</param>
public sealed record PlatformFeeDto(decimal CommissionPercent, decimal? UpcomingPercent = null, DateTime? UpcomingFrom = null);

/// <param name="CommissionPercent">Phí sàn đang áp dụng cho các đơn được duyệt từ bây giờ.</param>
public sealed record PlatformBankAccountDto(string? BankName, string? BankCode, string? AccountNumber, string? AccountHolder,
    string? Branch, string? Notes, decimal CommissionPercent, DateTime? UpdatedAt, bool Configured);

/// <summary>Agency nhập tài khoản ngân hàng nhận tiền quyết toán.</summary>
public sealed record PayoutAccountInput(
    [Required, StringLength(100, MinimumLength = 2)] string BankName,
    [Required, StringLength(50, MinimumLength = 6)] string AccountNumber,
    [Required, StringLength(150, MinimumLength = 2)] string AccountHolder);

/// <param name="BankBin">Mã BIN; null = ngân hàng không có trong danh sách chi tự động.</param>
public sealed record AgencyPayoutAccountDto(string? BankName, string? BankBin, string? AccountNumber, string? AccountHolder,
    DateTime? UpdatedAt, bool Configured);

/// <summary>Một khoản quyết toán = một dòng booking_agencies (một Agency trong một booking).</summary>
/// <param name="Status">Unpaid, Ready, Processing, Paid, Failed, OnHold.</param>
/// <param name="GrossAmount">Tiền khách đã trả thuộc phần của Agency này.</param>
/// <param name="NetPayout">Tiền Agency nhận = GrossAmount − PlatformFee (hoặc số Admin đã chuyển thực tế khi đã trả).</param>
/// <param name="AutoBlockers">Lý do chưa được chuyển TỰ ĐỘNG (rỗng = tác vụ chạy ngầm sẽ chuyển ở lần quét kế tiếp).</param>
/// <param name="PayoutBlockers">Lý do chưa được chuyển kể cả thủ công (VD khách chưa trả đủ, đang có yêu cầu hoàn tiền).</param>
/// <param name="FromCancellation">true = khoản từ phí hủy của đơn đã hủy (GrossAmount là phần phí hủy của Agency này).</param>
/// <param name="CancellationFeeRetained">Tổng phí hủy thực giữ lại của cả đơn (đã thu − đã hoàn cho khách).</param>
public sealed record SettlementDto(
    int Id, int BookingId, string BookingCode, string? TourName, DateTime StartDate,
    string AgencyId, string AgencyName, bool IsHost,
    string BookingStatus, string? PaymentStatus, decimal BookingTotal, decimal CustomerPaid,
    decimal GrossAmount, decimal FeePercent, decimal PlatformFee, decimal NetPayout,
    string Status, DateTime? TourCompletedAt, DateTime? AutoPayoutAt,
    string? PayoutMethod, string? PayoutReference, int PayoutAttempts, DateTime? TransferredAt, string? BankReferenceCode,
    string? PayoutNote, string? SettledBy,
    string? BankName, string? BankBin, string? AccountNumber, string? AccountHolder,
    int OpenComplaints, bool HasOpenRefund,
    IReadOnlyList<string> PayoutBlockers, IReadOnlyList<string> AutoBlockers,
    bool FromCancellation = false, decimal CancellationFeeRetained = 0,
    decimal AdvancePaid = 0, decimal DebtDeduction = 0);

/// <summary>Một lần đã ứng (hoặc đang ứng) cho Agency.</summary>
/// <param name="Stage">1 = lên 20%, 2 = lên 40%.</param>
/// <param name="Status">Processing, Paid, Failed.</param>
public sealed record AdvanceDto(int Id, int Stage, decimal Amount, string Status, string Method, string Reference,
    DateTime? TransferredAt, string? BankReferenceCode, string? Note, DateTime CreatedAt);

/// <summary>
/// Tình trạng ứng trước của một Agency trong một booking.
/// Mức ứng = 20% rồi 40% phần Agency được nhận (đã trừ phí sàn), nhưng không vượt quá phí hủy hiện tại của đơn,
/// nên tiền TripOps đang giữ luôn đủ hoàn cho khách nếu khách hủy.
/// </summary>
/// <param name="ShareAmount">Phần giá trị tour của Agency (tour một Agency = tổng đơn).</param>
/// <param name="NetShare">Phần Agency được nhận sau phí sàn: cơ sở tính 20% / 40%.</param>
/// <param name="CancellationFeePercent">Phí hủy của đơn nếu khách hủy lúc này (theo điều khoản đã chốt của đơn).</param>
/// <param name="TargetPercent">Mức được ứng lúc này: 0, 20 hoặc 40.</param>
/// <param name="Advanced">Đã ứng (gồm lệnh đang chạy).</param>
/// <param name="Due">Còn được ứng thêm lúc này.</param>
/// <param name="NextAt">Lúc mức ứng tăng lên (UTC), nếu có.</param>
/// <param name="Blockers">Lý do chưa ứng được (kể cả Admin chuyển tay).</param>
/// <param name="AutoBlockers">Lý do hệ thống chưa tự chuyển.</param>
public sealed record AdvancePlanDto(
    int BookingAgencyId, int BookingId, string BookingCode, string? TourName, DateTime StartDate,
    string AgencyId, string AgencyName, bool IsHost, string BookingStatus,
    decimal ShareAmount, decimal FeePercent, decimal NetShare, decimal CustomerPaid, decimal CancellationFeePercent,
    decimal TargetPercent, decimal TargetAmount, decimal Advanced, decimal Due, DateTime? NextAt,
    IReadOnlyList<string> Blockers, IReadOnlyList<string> AutoBlockers, IReadOnlyList<AdvanceDto> Advances,
    string? BankName, string? AccountNumber, string? AccountHolder, decimal AgencyDebt,
    bool Urgent = false);

/// <summary>Admin đã tự chuyển khoản tiền ứng bằng ngân hàng rồi ghi nhận lại (đúng số còn được ứng).</summary>
public sealed record AdvanceManualRequest(
    [Required, StringLength(100, MinimumLength = 3)] string TransactionCode,
    [StringLength(500)] string? Note);

/// <param name="Amount">Bỏ trống = chuyển đúng số Agency được nhận. Nhập số nhỏ hơn (VD trừ bồi thường khiếu nại) thì bắt buộc ghi chú.</param>
/// <param name="Note">Bắt buộc khi đổi số tiền.</param>
public sealed record SettlementPayoutRequest(
    [Range(1, 9999999999)] decimal? Amount,
    [StringLength(500)] string? Note);

/// <summary>Admin đã tự chuyển khoản bằng ngân hàng rồi ghi nhận lại.</summary>
public sealed record SettlementManualRequest(
    [Required, StringLength(100, MinimumLength = 3)] string TransactionCode,
    [Range(1, 9999999999)] decimal? Amount,
    [StringLength(500)] string? Note);

public sealed record SettlementHoldRequest([Required, StringLength(500, MinimumLength = 3)] string Reason);

/// <param name="Started">Số lệnh chi tự động vừa tạo.</param>
/// <param name="Synced">Số lệnh đang chạy vừa được cập nhật kết quả từ payOS.</param>
/// <param name="Waiting">Số khoản đã hoàn thành tour nhưng chưa đủ điều kiện chuyển tự động.</param>
public sealed record SettlementRunResult(bool Configured, int Started, int Synced, int Waiting, IReadOnlyList<string> Errors);
