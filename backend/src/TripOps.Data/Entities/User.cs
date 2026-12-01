using TripOps.Data.Common;
using TripOps.Data.Enums;
namespace TripOps.Data.Entities;
public class User : BaseEntity<string> {
public string Name { get; set; } = string.Empty;
public string Email { get; set; } = string.Empty;
public string? Phone { get; set; }
public string? PasswordHash { get; set; }
public UserRole Role { get; set; } = UserRole.User;
public string? Avatar { get; set; }
public bool IsVerified { get; set; } = true;
public bool AgencyAiSubscribed { get; set; }
public string? AgencyId { get; set; }
public UserStatus Status { get; set; } = UserStatus.Active;
public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
public virtual BusinessProfile? BusinessProfile { get; set; }
public virtual GuideProfile? GuideProfile { get; set; }
public string? BanReason { get; set; }
public DateTime? BannedAt { get; set; }
// Tài khoản ngân hàng nhận tiền hoàn của khách (lưu trong hồ sơ, tự điền khi yêu cầu hoàn tiền).
public string? BankName { get; set; }
public string? BankAccountNumber { get; set; }
public string? BankAccountHolder { get; set; }
public DateTime? BankAccountUpdatedAt { get; set; }
// Hồ sơ cá nhân của khách: cơ quan/doanh nghiệp (tùy chọn) và địa chỉ theo danh mục hành chính hiện hành (tỉnh → phường/xã).
public string? OrganizationName { get; set; }
public string? AddressLine { get; set; }
public string? ProvinceCode { get; set; }
public string? ProvinceName { get; set; }
public string? WardCode { get; set; }
public string? WardName { get; set; }
// Lần đổi mật khẩu gần nhất: phiên đăng nhập tạo trước mốc này bị đăng xuất (đăng xuất mọi thiết bị khi đổi/đặt lại mật khẩu).
public DateTime? PasswordChangedAt { get; set; }
public bool MustChangePassword { get; set; }
}
