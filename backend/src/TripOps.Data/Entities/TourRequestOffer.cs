using TripOps.Data.Common;

namespace TripOps.Data.Entities;

/// <summary>
/// Một Agency tham gia yêu cầu mở của khách: mở trao đổi rồi gửi báo giá sơ bộ.
/// Khách chỉ chọn được Agency đã báo giá; chọn xong, các Agency còn lại tự chuyển sang "declined".
/// Status: active (đang trao đổi / đã báo giá), selected, declined, expired, cancelled.
/// </summary>
public class TourRequestOffer : BaseEntity<int>
{
    public int TourDesignRequestId { get; set; }
    public string AgencyId { get; set; } = string.Empty;
    public decimal? PricePerGuest { get; set; }
    public string? Note { get; set; }
    public DateTime? QuotedAt { get; set; }
    public string Status { get; set; } = "active";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public virtual TourDesignRequest TourDesignRequest { get; set; } = null!;
    public virtual User Agency { get; set; } = null!;
}
