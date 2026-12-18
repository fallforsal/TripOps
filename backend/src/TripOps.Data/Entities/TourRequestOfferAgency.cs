using TripOps.Data.Common;

namespace TripOps.Data.Entities;

/// <summary>
/// Thành viên liên minh (đối tác được Agency chủ trì mời) theo từng phiên bản của một báo giá Yêu cầu mở (TourRequestOffer).
/// Status: pending, accepted, rejected, excluded.
/// </summary>
public class TourRequestOfferAgency : BaseEntity<int>
{
    public int TourRequestOfferId { get; set; }
    public int VersionNumber { get; set; } = 1;
    public string AgencyId { get; set; } = string.Empty;
    public bool IsHost { get; set; }
    public string Status { get; set; } = "pending";
    public string StageArea { get; set; } = string.Empty;
    public decimal? SuggestedBudget { get; set; }
    public string? CommunicationNotes { get; set; }
    public DateTime AssignedAt { get; set; } = DateTime.UtcNow;
    public DateTime? RespondedAt { get; set; }

    public virtual TourRequestOffer TourRequestOffer { get; set; } = null!;
    public virtual User Agency { get; set; } = null!;
}
