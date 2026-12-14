using System.ComponentModel.DataAnnotations;

namespace TripOps.Service.Tours;

/// <summary>Phương án AI lên cho khách, kèm giá tham khảo do hệ thống tính.</summary>
public sealed record CustomerTourPlanDto(TourConfiguration Plan, TourCostEstimate Estimate, decimal? ReferencePricePerGuest);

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
    [StringLength(50)] string? HotelStars = null);

/// <summary>
/// Yêu cầu mở nhìn từ phía Agency. Không có email/số điện thoại của khách cho tới khi khách chọn Agency này.
/// State: new (chưa trao đổi), talking (đang trao đổi, chưa báo giá), quoted, selected, lost (khách chọn công ty khác), expired, cancelled.
/// </summary>
public sealed record OpenRequestDto(int Id, string Destination, DateTime DepartureDate, DateTime? ReturnDate, int NumberOfPeople,
    decimal? BudgetPerPerson, decimal? ReferencePricePerGuest, string PlanName, string[] DayTitles, string? AdditionalInfo,
    string? HotelStars, string? DepartureProvinceName, string CustomerId, string CustomerName, string? BusinessName,
    DateTime CreatedAt, DateTime ExpiresAt, string State, decimal? MyPricePerGuest, string? MyNote, DateTime? MyQuotedAt,
    TourConfiguration? Plan = null);

public sealed record OpenQuoteInput(
    [Range(typeof(decimal), "1000", "9999999999")] decimal PricePerGuest,
    [StringLength(2000)] string? Note = null);

public sealed record OpenOfferDto(int Id, string AgencyId, string AgencyName, string? LogoUrl, decimal? RatingAverage, int ReviewCount,
    int PublishedTourCount, int CompletedTrips, decimal? PricePerGuest, string? Note, DateTime? QuotedAt, string Status);

public sealed record OpenRequestOffersDto(int RequestId, DateTime ExpiresAt, decimal? ReferencePricePerGuest,
    TourConfiguration? Plan, IReadOnlyList<OpenOfferDto> Offers);

public sealed record ChooseOfferInput([Required, StringLength(36)] string AgencyId);
