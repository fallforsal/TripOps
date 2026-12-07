using System.ComponentModel.DataAnnotations;

namespace TripOps.Service.Tours;

/// <summary>
/// Khoản chi hệ thống chưa lưu giá (xe, vé tham quan, hướng dẫn viên, bảo hiểm...) do Agency nhập khi kiểm tra tour.
/// Unit: per_group (cả đoàn, cả tour), per_person (mỗi khách, cả tour), per_group_day (cả đoàn, mỗi ngày), per_person_day (mỗi khách, mỗi ngày).
/// Excluded = true: Agency xác nhận khoản này KHÔNG bao gồm trong giá tour.
/// </summary>
public sealed record TourExtraCostInput(
    [Required, StringLength(40)] string Key,
    [StringLength(120)] string? Name = null,
    [AllowedValues("per_group", "per_person", "per_group_day", "per_person_day")] string Unit = "per_group",
    [Range(typeof(decimal), "0", "9999999999", ParseLimitsInInvariantCulture = true, ConvertValueInInvariantCulture = true)] decimal Amount = 0,
    bool Excluded = false);

/// <param name="Configuration">Tour đang soạn (chưa cần lưu).</param>
/// <param name="GroupSizes">Các cỡ đoàn muốn thử giá; bỏ trống thì lấy số khách tối thiểu, giữa, tối đa của tour.</param>
/// <param name="MarginPercent">Lợi nhuận mong muốn trên chi phí (%).</param>
/// <param name="Explain">true = nhờ AI giải thích kết quả (bỏ qua nếu chưa cấu hình AI).</param>
public sealed record TourReviewRequest(
    [Required] TourConfiguration Configuration,
    [MaxLength(5)] int[]? GroupSizes = null,
    [Range(typeof(decimal), "0", "200", ParseLimitsInInvariantCulture = true, ConvertValueInInvariantCulture = true)] decimal MarginPercent = 20,
    [MaxLength(20)] TourExtraCostInput[]? ExtraCosts = null,
    bool Explain = true);

/// <param name="Severity">error = phải sửa trước khi đăng; warning = nên xem lại; info = gợi ý.</param>
/// <param name="Tab">Tab của trang sửa tour chứa phần cần sửa: general, itinerary, pricing, regulations.</param>
public sealed record TourReviewIssue(string Code, string Severity, string Tab, int? Day, string Message);

/// <param name="Fixed">true = chi phí cả đoàn (chia đều cho số khách); false = chi phí theo từng khách / phòng.</param>
public sealed record TourCostItem(string Key, string Name, string Category, string Source, int? Day,
    decimal Quantity, string Unit, decimal UnitCost, decimal Total, bool Fixed, string? Note);

public sealed record TourMissingCost(string Key, string Name, string Reason);

/// <param name="CurrentPricePerGuest">Giá bán người lớn Agency đang nhập (0 = chưa nhập).</param>
/// <param name="SuggestedPricePerGuest">Giá bán gợi ý để đạt lợi nhuận mong muốn sau khi trừ phí sàn, làm tròn lên nghìn đồng.</param>
/// <param name="AgencyNetPerGuest">Agency thực nhận mỗi khách với giá hiện tại = giá × (1 − phí sàn).</param>
public sealed record TourPriceScenario(int Guests, decimal TotalCost, decimal CostPerGuest, decimal SuggestedPricePerGuest,
    decimal CurrentPricePerGuest, decimal AgencyNetPerGuest, decimal ProfitPerGuest, bool BelowCost);

/// <param name="Provisional">true = còn khoản chưa có giá hoặc có giá vé do AI ước tính: chỉ là giá tạm tính.</param>
/// <param name="FeePercent">Phí sàn đang áp dụng; khi quyết toán dùng mức chốt lúc tour hoàn thành nên có thể khác.</param>
/// <param name="ReferenceGuests">Cỡ đoàn dùng để liệt kê Items.</param>
public sealed record TourCostEstimate(bool Provisional, decimal FeePercent, decimal MarginPercent, int ReferenceGuests,
    IReadOnlyList<TourCostItem> Items, IReadOnlyList<TourMissingCost> Missing, IReadOnlyList<TourPriceScenario> Scenarios,
    IReadOnlyList<string> Assumptions);

/// <param name="Explanation">Lời giải thích của AI (null khi chưa cấu hình AI hoặc AI lỗi). Số liệu luôn lấy từ Issues/Estimate.</param>
public sealed record TourReviewResult(IReadOnlyList<TourReviewIssue> Issues, TourCostEstimate Estimate, string? Explanation, bool AiConfigured);
