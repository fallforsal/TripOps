using TripOps.Data.Common;
using TripOps.Data.Enums;

namespace TripOps.Data.Entities;

/// <summary>
/// Một lần TripOps ứng trước tiền cho Agency trước ngày khởi hành (phần của Agency trong một booking).
/// Lần 1 lên 20%, lần 2 lên 40% phần Agency được nhận (đã trừ phí sàn); quyết toán cuối trừ các khoản đã ứng.
/// Lệnh lỗi giữ lại làm lịch sử, lần thử lại là một dòng mới với mã lệnh mới.
/// </summary>
public class AgencyAdvance : BaseEntity<int>
{
    public int BookingAgencyId { get; set; }
    public int BookingId { get; set; }
    public string AgencyId { get; set; } = string.Empty;
    /// <summary>Mức ứng: 1 = lên 20%, 2 = lên 40%.</summary>
    public int Stage { get; set; }
    public decimal Amount { get; set; }
    /// <summary>Processing (đang chờ payOS), Paid, Failed.</summary>
    public SettlementStatus Status { get; set; } = SettlementStatus.Processing;
    /// <summary>PAYOS hoặc MANUAL.</summary>
    public string Method { get; set; } = string.Empty;
    /// <summary>Mã lệnh phía TripOps (ADV-{dòng}-{mức}-{lần}), cũng là khóa chống tạo lệnh trùng gửi payOS.</summary>
    public string Reference { get; set; } = string.Empty;
    public string? GatewayId { get; set; }
    public string? BankReferenceCode { get; set; }
    public string? BankName { get; set; }
    public string? AccountNumber { get; set; }
    public string? AccountHolder { get; set; }
    public DateTime? TransferredAt { get; set; }
    public string? Note { get; set; }
    /// <summary>Admin thực hiện (NULL khi hệ thống tự chuyển).</summary>
    public string? CreatedBy { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? UpdatedAt { get; set; }
    public virtual BookingAgency BookingAgency { get; set; } = null!;
}
