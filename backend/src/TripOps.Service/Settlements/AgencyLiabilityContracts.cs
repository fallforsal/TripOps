using System.ComponentModel.DataAnnotations;

namespace TripOps.Service.Settlements;

public sealed record AgencyDepositTxDto(int Id, string Kind, decimal Amount, string Status, string Method, string? CheckoutUrl,
    DateTime? ExpiresAt, string? BankReferenceCode, string? Note, DateTime CreatedAt, DateTime? CompletedAt);

/// <param name="AbandonRisk">Agency xin hủy, hết hạn mà không hoàn tiền ứng, cũng không xác nhận tổ chức, tour sắp khởi hành: nghi bỏ tour.</param>
public sealed record AgencyRepaymentDto(int Id, int BookingId, string? BookingCode, string? TourName, DateTime? StartDate,
    string AgencyId, string? AgencyName, string Kind, decimal Amount, string Status, DateTime DueAt, string? CancelReason,
    string? CheckoutUrl, DateTime? LinkExpiresAt, DateTime? PaidAt, string? PaidMethod, string? BankReferenceCode, string? Note,
    DateTime CreatedAt, bool AbandonRisk);

/// <summary>Ký quỹ, các khoản phải hoàn và công nợ của một Agency.</summary>
/// <param name="DepositOk">Số dư ký quỹ ≥ mức phải duy trì: tour mới được mở bán, được nhận yêu cầu mới.</param>
/// <param name="Debt">Công nợ còn lại (tiền ứng chưa thu hồi sau khi trừ phần Agency được giữ và ký quỹ đã giữ).</param>
public sealed record AgencyLiabilityDto(string AgencyId, string AgencyName, string? Email, string AccountStatus, string? BanReason,
    decimal DepositRequired, decimal DepositBalance, decimal DepositShortfall, bool DepositOk, decimal Debt,
    IReadOnlyList<AgencyDepositTxDto> Deposits, IReadOnlyList<AgencyRepaymentDto> Repayments,
    bool CanRequestRefund, IReadOnlyList<string> RefundBlockers, bool AutoEnforceEnabled);

/// <summary>Một dòng trong danh sách ký quỹ &amp; công nợ của Admin.</summary>
public sealed record AgencyLiabilityRowDto(string AgencyId, string AgencyName, string? Email, string AccountStatus,
    decimal DepositRequired, decimal DepositBalance, bool DepositOk, decimal Debt, int PendingRepayments, int OverdueRepayments,
    int AbandonRisks, decimal PendingRefund);

public sealed record AgencyCheckoutDto(string CheckoutUrl, decimal Amount, DateTime ExpiresAt, bool Reused);

public sealed record AgencyLiabilityRunDto(int Expired, int Reminded, int Overdue, int AbandonFlagged, int Enforced, IReadOnlyList<string> Errors);

/// <summary>Agency nộp ký quỹ qua payOS. Để trống: nộp đúng phần còn thiếu.</summary>
public sealed record DepositTopupInput([Range(10_000, 1_000_000_000)] decimal? Amount = null);

public sealed record DepositRequiredInput([Range(0, 1_000_000_000)] decimal Amount);

/// <summary>Admin ghi nhận khoản tiền đã nhận / đã chuyển bằng ngân hàng (chuyển tay).</summary>
public sealed record LiabilityManualInput(
    [Required, StringLength(100, MinimumLength = 3)] string TransactionCode,
    [Range(1_000, 1_000_000_000)] decimal? Amount = null,
    [StringLength(500)] string? Note = null);

public sealed record LiabilityEnforceInput([Required, StringLength(1000, MinimumLength = 5)] string Reason);

public sealed record DepositRefundInput([StringLength(500)] string? Note = null);
