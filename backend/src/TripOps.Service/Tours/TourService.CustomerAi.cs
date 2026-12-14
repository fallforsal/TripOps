namespace TripOps.Service.Tours;

public sealed partial class TourService
{
    /// <summary>
    /// Khách lên phương án tour với AI: cùng bước soạn khung + chọn chỗ ở, ăn uống như Agency,
    /// nhưng chỉ dùng dịch vụ đã duyệt trên TripOps (không có danh bạ riêng). Chỉ xem trước, không lưu.
    /// </summary>
    public async Task<TourConfiguration> CustomerAiPreview(string actor, AiDraftRequest request, CancellationToken ct)
    {
        if ((await accounts.Current(actor, ct)).Role != TripOps.Data.Enums.UserRole.Customer)
            throw new TourException(403, "Cần tài khoản khách hàng.");
        ValidateObject(request);
        Require(request.DurationDays <= Ai.OpenAiItineraryDraftGenerator.MaxDays,
            $"AI chỉ lên phương án tối đa {Ai.OpenAiItineraryDraftGenerator.MaxDays} ngày.");
        Require(IsKnownDestination(request.Destination),
            $"Không nhận ra điểm đến \"{request.Destination.Trim()}\". Vui lòng nhập tên tỉnh/thành hoặc địa danh du lịch ở Việt Nam, ví dụ: Đà Lạt, Hội An, Phú Quốc.");
        var outline = await generator.Generate(request, ct);
        if (request.GroupSize is { } size) outline = outline with { MaxGuests = size };
        outline = outline with { MinGuests = outline.MinGuests is > 0 ? outline.MinGuests : 1 };
        // Khách không có danh bạ nhà cung cấp: actor rỗng để chỉ lấy dịch vụ trên sàn.
        var candidates = await AiServiceCandidates("", outline, request.GroupSize, ct);
        var plan = AiServicePlan.Empty;
        try { plan = await generator.PlanServices(outline, request, candidates, ct); }
        catch (TourException) { }
        var config = ApplyServicePlan(outline, plan, candidates) with { CoHosts = null, AgencyPricing = null };
        await Validate(config, false, ct, null);
        return config;
    }

    /// <summary>Gắn giá tham khảo (do hệ thống tính) vào phương án: người lớn, trẻ em giảm 20%, em bé miễn phí.</summary>
    public static TourConfiguration WithReferencePrice(TourConfiguration config, decimal pricePerGuest)
    {
        var adult = Money(pricePerGuest);
        return config with
        {
            BasePrice = adult,
            PricingTiers =
            [
                new PricingTierInput("Người lớn (từ 12 tuổi)", 12, 120, adult, 0),
                new PricingTierInput("Trẻ em (2–11 tuổi)", 2, 11, Money(adult * 0.8m), 1),
                new PricingTierInput("Em bé (dưới 2 tuổi)", 0, 1, 0, 2),
            ]
        };
    }
}
