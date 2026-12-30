using TripOps.Data.Common;
using TripOps.Data.Enums;
namespace TripOps.Data.Entities;
public class BusinessProfile : BaseEntity<int> {
public string UserId { get; set; } = string.Empty;
public string? BusinessName { get; set; }
public string? TaxCode { get; set; }
public string? BusinessAddress { get; set; }
public string? BusinessLicenseUrl { get; set; }
public string? Description { get; set; }
public BusinessProfileStatus? Status { get; set; }
public string? RejectionReason { get; set; }
public DateTime? ApprovedAt { get; set; }
public DateTime? CreatedAt { get; set; } = DateTime.UtcNow;
public DateTime? UpdatedAt { get; set; } = DateTime.UtcNow;
public virtual User User { get; set; } = null!;
public string? LogoUrl { get; set; }
/// <summary>Tài khoản ngân hàng Agency tự nhập để nhận tiền quyết toán.</summary>
public string? BankName { get; set; }
public string? BankAccountNumber { get; set; }
public string? BankAccountHolder { get; set; }
/// <summary>Lần đổi tài khoản nhận gần nhất (UTC). Vừa đổi trong 24 giờ thì không chuyển tự động.</summary>
public DateTime? BankAccountUpdatedAt { get; set; }
/// <summary>Mức ký quỹ mặc định của Agency mới đăng ký (Admin chỉnh riêng từng Agency).</summary>
public const decimal DefaultAgencyDeposit = 5_000_000m;
/// <summary>Mức ký quỹ Agency phải duy trì (Admin đặt). Agency mới đăng ký: 5.000.000đ; Agency có từ trước và nhà cung cấp: 0.</summary>
public decimal DepositRequired { get; set; }
/// <summary>Số dư ký quỹ hiện có (tính lại mỗi khi sổ ký quỹ thay đổi).</summary>
public decimal DepositBalance { get; set; }
}
