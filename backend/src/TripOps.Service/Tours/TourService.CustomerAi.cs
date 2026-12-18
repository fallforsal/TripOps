namespace TripOps.Service.Tours;

public sealed partial class TourService
{
    /// <summary>
    /// Khách lên phương án tour với AI: khung lịch trình và điểm tham quan. Chỉ xem trước, không lưu.
    /// </summary>
    public async Task<TourConfiguration> CustomerAiPreview(string actor, AiDraftRequest request, CancellationToken ct)
    {
        await RequireCustomer(actor, ct);
        ValidateObject(request);
        Require(request.DurationDays <= Ai.OpenAiItineraryDraftGenerator.MaxDays,
            $"AI chỉ lên phương án tối đa {Ai.OpenAiItineraryDraftGenerator.MaxDays} ngày.");
        Require(IsKnownDestination(request.Destination),
            $"Không nhận ra điểm đến \"{request.Destination.Trim()}\". Vui lòng nhập tên tỉnh/thành hoặc địa danh du lịch ở Việt Nam, ví dụ: Đà Lạt, Hội An, Phú Quốc.");
        // Chỉ soạn khung lịch trình + điểm tham quan; khách sạn, ăn uống chỉ ghi tiêu chuẩn (không chọn nơi cụ thể).
        var outline = await generator.Generate(request, ct);
        if (request.GroupSize is { } size) outline = outline with { MaxGuests = size };
        return CustomerPlanPricing.AttractionsOnly(outline with { MinGuests = outline.MinGuests is > 0 ? outline.MinGuests : 1 });
    }

    /// <summary>Khách sạn, nhà hàng trên TripOps quanh điểm đến (chỉ để tính giá trung bình, không gửi tên cho khách).</summary>
    public Task<IReadOnlyList<AiServiceCandidate>> PlanRateSources(TourConfiguration plan, int guests, CancellationToken ct) =>
        AiServiceCandidates("", plan, guests, ct);

    public const string UnverifiedAttractionNote = "Khách tự thêm; chưa xác minh được vị trí, công ty lữ hành kiểm tra lại.";

    /// <summary>
    /// Khách đổi/thêm điểm tham quan: AI ước tính giá vé và cho biết điểm có thuộc điểm đến không.
    /// Ở tỉnh khác thì không đưa vào; AI không chắc thì vẫn đưa vào nhưng ghi chú để công ty lữ hành kiểm tra.
    /// </summary>
    /// <summary>Khách muốn đổi một điểm sang "điểm khác": AI chọn một điểm có thật ở điểm đến, không trùng điểm đã có.</summary>
    public async Task<CustomerAttractionResult> CustomerAlternative(string actor, AiAlternativeAttractionRequest request, CancellationToken ct)
    {
        await RequireCustomer(actor, ct);
        ValidateObject(request);
        var destination = request.Destination.Trim();
        var a = await generator.SuggestAlternative(request, ct);
        if (a is null)
            return new CustomerAttractionResult("", null, null, null, null, "none", null,
                $"Mình chưa tìm được điểm phù hợp để thay {request.Replacing.Trim()}. Bạn ghi tên điểm cụ thể ở {destination} giúp mình nhé, ví dụ \"đổi {request.Replacing.Trim()} thành …\".");
        return new CustomerAttractionResult(a.Name, a.Description, a.TicketPriceKind, a.TicketPricePerPerson, a.TicketPriceSource,
            "in_area", null, null);
    }

    public async Task<CustomerAttractionResult> CustomerAttraction(string actor, AiAttractionOptionRequest request, CancellationToken ct)
    {
        await RequireCustomer(actor, ct);
        ValidateObject(request);
        var check = await generator.CheckAttraction(request, ct);
        var a = check.Activity;
        var destination = request.Destination.Trim();
        var message = check.Location switch
        {
            "elsewhere" => $"{a.Name} ở {check.Area}, không thuộc {destination} nên không đưa vào lộ trình này được. Bạn thử một điểm ở {destination} nhé.",
            "unknown" => $"Mình chưa xác minh được {a.Name} có ở {destination} không; công ty lữ hành sẽ kiểm tra lại khi nhận yêu cầu.",
            _ => null
        };
        var description = check.Location == "unknown" ? UnverifiedAttractionNote : a.Description;
        return new CustomerAttractionResult(a.Name, description, a.TicketPriceKind, a.TicketPricePerPerson, a.TicketPriceSource,
            check.Location, check.Area, message);
    }

    /// <summary>Kiểm tra bản lộ trình Agency gửi cho yêu cầu mở (nhà cung cấp phải thuộc Agency hoặc các đối tác liên minh hay trên TripOps).</summary>
    public Task ValidateAgencyPlan(string actor, TourConfiguration plan, CancellationToken ct, bool complete = false, string[]? partnerIds = null) => Validate(plan, complete, ct, actor, null, partnerIds);

    private async Task RequireCustomer(string actor, CancellationToken ct)
    {
        if ((await accounts.Current(actor, ct)).Role != TripOps.Data.Enums.UserRole.Customer)
            throw new TourException(403, "Cần tài khoản khách hàng.");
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
