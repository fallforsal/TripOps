using System.ComponentModel.DataAnnotations;
namespace TripOps.Service.Accounts;
public sealed record RegisterRequest(
    [Required(ErrorMessage = "Vui lòng nhập họ tên."), StringLength(150, MinimumLength = 2, ErrorMessage = "Họ tên phải từ 2 đến 150 ký tự.")] string Name,
    [Required, EmailAddress, StringLength(191)] string Email,
    [Required, StringLength(128, MinimumLength = 8)] string Password,
    [Required] string Role, bool AcceptedTerms);
public sealed record LoginRequest([Required, EmailAddress] string Email, [Required] string Password);
public sealed record ChangeGuidePasswordRequest(
    [Required, StringLength(16, MinimumLength = 8)] string NewPassword,
    [Required] string ConfirmPassword);
public sealed record RejectRequest([Required, StringLength(2000)] string Reason);
public sealed record ProfileRequest(
    [Required(ErrorMessage = "Vui lòng điền đầy đủ thông tin."), StringLength(255)] string BusinessName,
    [Required(ErrorMessage = "Vui lòng điền đầy đủ thông tin."), StringLength(50)] string TaxCode,
    [Required(ErrorMessage = "Vui lòng điền đầy đủ thông tin."), StringLength(30)] string Phone,
    [Required(ErrorMessage = "Vui lòng điền đầy đủ thông tin."), StringLength(2000)] string BusinessAddress,
    [StringLength(5000)] string? Description);
public sealed record ProfileDto(int Id, string UserId, string? BusinessName, string? TaxCode,
    string? BusinessAddress, string? BusinessLicenseUrl, string? Description, string Status,
    string? RejectionReason, DateTime? ApprovedAt, DateTime CreatedAt, DateTime UpdatedAt, string? LogoUrl);

//admin user management
public sealed record CreateAdminAccountRequest(
    [Required, StringLength(150, MinimumLength = 2)] string Name,
    [Required, EmailAddress, StringLength(191)] string Email,
    [Required, Phone, StringLength(30)] string Phone,
    [Required, StringLength(128, MinimumLength = 8)] string Password,
    [Required] string Role,
    [StringLength(255)] string? BusinessName = null,
    [StringLength(50)] string? TaxCode = null,
    [StringLength(2000)] string? BusinessAddress = null,
    [Url, StringLength(2000)] string? BusinessLicenseUrl = null,
    [StringLength(5000)] string? Description = null,
    [StringLength(36)] string? AgencyId = null);
public sealed record AdminAccountBusinessDto(int ProfileId, string BusinessName, string? LogoUrl,
    string? Address, string? Status, DateTime? CreatedAt);
public sealed record AdminAccountDto(string Id, string Name, string Email, string? Phone, string Role,
    string Status, string? AvatarUrl, DateTime? CreatedAt, DateTime? UpdatedAt, string? BanReason,
    DateTime? BannedAt, AdminAccountBusinessDto? Business);
public sealed record AdminAccountCountsDto(int All, int Customer, int Agency, int Provider);
public sealed record AdminAccountPageDto(IReadOnlyList<AdminAccountDto> Items, int Total, int Page,
    int PageSize, AdminAccountCountsDto Counts);
public sealed record BanAccountRequest([Required, StringLength(1000, MinimumLength = 5)] string Reason);

public sealed record AccountDto(string Id, string Name, string Email, string? Phone,
    string Role, ProfileDto? BusinessProfile, string? Avatar = null, bool MustChangePassword = false);
public sealed record PartnerDto(ProfileDto Profile, string Name, string Email, string? Phone, string Role);
// Describes the existing anonymous list response without changing its runtime shape.
public sealed record PartnerPageDto(IReadOnlyList<PartnerDto> Items, int Total, int Page, int PageSize);
public sealed class AccountException(int status, string message) : Exception(message)
{ public int Status { get; } = status; }
// Tài khoản ngân hàng nhận tiền hoàn lưu trong hồ sơ người dùng.
public sealed record BankAccountDto(string? BankName, string? AccountNumber, string? AccountHolder, DateTime? UpdatedAt, bool HasAccount);
public sealed record BankAccountInput(
    [Required, StringLength(150)] string BankName,
    [Required, StringLength(30)] string AccountNumber,
    [Required, StringLength(150)] string AccountHolder);
