using System.ComponentModel.DataAnnotations;

namespace TripOps.Service.Tours;

public sealed record CreateOpenRequestInput(
    [Required, StringLength(150)] string ContactName,
    [Required, EmailAddress, StringLength(191)] string ContactEmail,
    [Required, StringLength(30)] string ContactPhone,
    DateTime DepartureDate,
    [Range(1, 1000)] int NumberOfPeople,
    [Required] TourConfiguration Plan,
    [Range(typeof(decimal), "0", "9999999999")] decimal? BudgetPerPerson = null,
    [StringLength(10000)] string? AdditionalInfo = null,
    [StringLength(255)] string? BusinessName = null,
    [StringLength(30)] string? DepartureProvinceCode = null,
    [StringLength(50)] string? HotelStars = null,
    [Range(typeof(decimal), "50000", "5000000", ParseLimitsInInvariantCulture = true, ConvertValueInInvariantCulture = true)] decimal? MealPerPerson = null);

/// <summary>Tóm tắt một phiên bản lộ trình do Agency lưu cho yêu cầu mở.</summary>
public sealed record OpenPlanVersionDto(int Version, decimal? PricePerGuest, DateTime UpdatedAt, bool IsShared = false, int PartnerCount = 0);

/// <summary>
/// Yêu cầu mở nhìn từ phía Agency. Không có email/số điện thoại của khách cho tới khi Agency nhận yêu cầu.
/// State: new (chưa nhận), accepted (đã nhận, đang chỉnh lộ trình), sent (đã gửi lộ trình + giá cho khách), selected,
/// lost (khách chọn công ty khác), expired, cancelled. MyQuotedAt = lúc gửi cho khách.
/// </summary>
public sealed record OpenRequestDto(int Id, string Destination, DateTime DepartureDate, DateTime? ReturnDate, int NumberOfPeople,
    decimal? BudgetPerPerson, decimal? ReferencePricePerGuest, string PlanName, string[] DayTitles, string? AdditionalInfo,
    string? HotelStars, string? DepartureProvinceName, string CustomerId, string CustomerName, string? BusinessName,
    DateTime CreatedAt, DateTime ExpiresAt, string State, decimal? MyPricePerGuest, string? MyNote, DateTime? MyQuotedAt,
    TourConfiguration? Plan = null, int? MyCurrentVersion = null, int? MySharedVersion = null, IReadOnlyList<OpenPlanVersionDto>? MyVersions = null,
    DesignCoHostDto[]? CoHosts = null, bool HasCollaborations = false, int Revision = 1,
    string? ContactPhone = null, string? ContactEmail = null);

/// <summary>Bản lộ trình Agency lưu (cấu hình tour như trang tạo tour, giá ở tab Bảng giá).</summary>
public sealed record OpenPlanInput([Required] TourConfiguration Configuration, int? Version = null, bool CreateNewVersion = false, int? Revision = null);

public sealed record OpenOfferDto(int Id, string AgencyId, string AgencyName, string? LogoUrl, decimal? RatingAverage, int ReviewCount,
    int PublishedTourCount, int CompletedTrips, decimal? PricePerGuest, string? Note, DateTime? SentAt, string Status,
    bool Sent = false, TourConfiguration? Plan = null);

public sealed record OpenRequestOffersDto(int RequestId, DateTime ExpiresAt, decimal? ReferencePricePerGuest,
    TourConfiguration? Plan, IReadOnlyList<OpenOfferDto> Offers);

public sealed record ChooseOfferInput([Required, StringLength(36)] string AgencyId);

/// <summary>Lời mời đồng tổ chức trên một báo giá Yêu cầu mở nhìn từ phía Agency đối tác.</summary>
public sealed record OpenPartnerInvitationDto(
    int OfferId,
    int RequestId,
    string LeadAgencyId,
    string LeadAgencyName,
    string? LeadAgencyLogo,
    string? LeadAgencyPhone,
    string? LeadAgencyEmail,
    string Destination,
    DateTime DepartureDate,
    DateTime? ReturnDate,
    int NumberOfPeople,
    decimal? BudgetPerPerson,
    string RequestStatus,
    string OfferStatus,
    DateTime ExpiresAt,
    int CurrentVersion,
    int? SharedVersion,
    int Revision,
    int[] CollaborationVersions,
    DesignCoHostDto[] CoHosts,
    DesignInvitationDto[] Invitations);
