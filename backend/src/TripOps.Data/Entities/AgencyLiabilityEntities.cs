using TripOps.Data.Common;

namespace TripOps.Data.Entities;

/// <summary>
/// Sổ ký quỹ của Agency. Agency nộp ký quỹ (payOS hoặc Admin ghi nhận chuyển tay) để được hoạt động trên TripOps;
/// TripOps giữ ký quỹ khi Agency không hoàn tiền ứng đúng hạn; hoàn ký quỹ khi Agency ngừng hoạt động.
/// Số dư = nạp (đã nhận) − bị giữ − đã hoàn (đang chuyển hoặc đã chuyển); lưu sẵn ở business_profiles.deposit_balance.
/// </summary>
public class AgencyDepositTransaction : BaseEntity<int>
{
    public string AgencyId { get; set; } = string.Empty;
    /// <summary>topup (Agency nộp), seize (TripOps giữ để bù công nợ), refund (TripOps hoàn ký quỹ cho Agency).</summary>
    public string Kind { get; set; } = string.Empty;
    public decimal Amount { get; set; }
    /// <summary>pending (chờ trả qua payOS / chờ Admin hoàn), paid (đã xong), cancelled, expired.</summary>
    public string Status { get; set; } = "pending";
    /// <summary>PAYOS, MANUAL (Admin ghi nhận), SYSTEM (hệ thống giữ ký quỹ).</summary>
    public string Method { get; set; } = string.Empty;
    /// <summary>Mã đơn payOS (Agency nộp ký quỹ qua QR).</summary>
    public long? OrderCode { get; set; }
    public string? CheckoutUrl { get; set; }
    public DateTime? ExpiresAt { get; set; }
    public string? BankReferenceCode { get; set; }
    /// <summary>Khoản hoàn ứng liên quan (khi giữ ký quỹ để bù).</summary>
    public int? RepaymentId { get; set; }
    public string? Note { get; set; }
    /// <summary>Admin thực hiện (NULL: Agency tự nộp hoặc hệ thống).</summary>
    public string? CreatedBy { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? CompletedAt { get; set; }
    public DateTime? UpdatedAt { get; set; }
}

/// <summary>
/// Khoản Agency phải hoàn lại tiền đã được ứng trước:
///  - customer_cancel: khách hủy đơn khi Agency đã nhận ứng → Agency trả lại đủ số đã ứng trong 7 ngày,
///    rồi TripOps quyết toán phần phí hủy của Agency (trừ phí sàn) như bình thường;
///  - agency_cancel: Agency xin hủy tour đã nhận ứng → phải trả đủ số đã ứng trong 48 giờ thì đơn mới được hủy;
///    hết hạn chưa trả thì yêu cầu hủy mất hiệu lực, Agency vẫn phải tổ chức tour.
/// </summary>
public class AgencyRepayment : BaseEntity<int>
{
    public int BookingAgencyId { get; set; }
    public int BookingId { get; set; }
    public string AgencyId { get; set; } = string.Empty;
    /// <summary>customer_cancel | agency_cancel.</summary>
    public string Kind { get; set; } = string.Empty;
    public decimal Amount { get; set; }
    /// <summary>
    /// pending (chờ Agency trả), paid (đã trả đủ), expired (agency_cancel hết 48 giờ: yêu cầu hủy mất hiệu lực),
    /// withdrawn (Agency rút yêu cầu hủy), overdue (customer_cancel quá 7 ngày, chờ xử lý vi phạm), defaulted (đã xử lý vi phạm).
    /// </summary>
    public string Status { get; set; } = "pending";
    public DateTime DueAt { get; set; }
    /// <summary>Lý do Agency xin hủy (agency_cancel).</summary>
    public string? CancelReason { get; set; }
    public long? OrderCode { get; set; }
    public string? CheckoutUrl { get; set; }
    public DateTime? LinkExpiresAt { get; set; }
    /// <summary>PAYOS hoặc MANUAL khi đã trả.</summary>
    public string? PaidMethod { get; set; }
    public string? BankReferenceCode { get; set; }
    public DateTime? PaidAt { get; set; }
    /// <summary>Số lần đã nhắc (0, 1 = còn 3 ngày, 2 = còn 1 ngày, 3 = quá hạn).</summary>
    public int RemindersSent { get; set; }
    public string? Note { get; set; }
    public string? ResolvedBy { get; set; }
    public DateTime? ResolvedAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? UpdatedAt { get; set; }
    public virtual BookingAgency BookingAgency { get; set; } = null!;
}
