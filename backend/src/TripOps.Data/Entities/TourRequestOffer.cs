using TripOps.Data.Common;

namespace TripOps.Data.Entities;

/// <summary>
/// Một Agency tham gia yêu cầu mở của khách: mở trao đổi rồi gửi báo giá sơ bộ.
/// Khách chỉ chọn được Agency đã báo giá; chọn xong, các Agency còn lại tự chuyển sang "declined".
/// Status: active (đã nhận yêu cầu), skipped (bỏ qua, không hiện nữa), selected, declined, expired, cancelled.
/// Agency nhận thì có bản lộ trình riêng (PlanJson, lấy lộ trình AI của khách làm gốc), tự thêm khách sạn, nhà hàng, giá;
/// SentAt có giá trị khi Agency đã gửi bản đó cho khách.
/// </summary>
public class TourRequestOffer : BaseEntity<int>
{
    public int TourDesignRequestId { get; set; }
    public string AgencyId { get; set; } = string.Empty;
    public decimal? PricePerGuest { get; set; }
    public string? Note { get; set; }
    public DateTime? QuotedAt { get; set; }
    public string? PlanJson { get; set; }
    public DateTime? SentAt { get; set; }
    public string Status { get; set; } = "active";
    public int Revision { get; set; } = 1;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public virtual TourDesignRequest TourDesignRequest { get; set; } = null!;
    public virtual User Agency { get; set; } = null!;
}
