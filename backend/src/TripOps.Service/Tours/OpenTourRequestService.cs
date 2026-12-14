using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TripOps.Data;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Accounts;

namespace TripOps.Service.Tours;

/// <summary>
/// Yêu cầu mở: khách lên phương án với AI rồi gửi cho mọi Agency đã duyệt.
/// Agency mở trao đổi (chat) và gửi báo giá sơ bộ; khách chọn một Agency đã báo giá trong 3 ngày,
/// các Agency còn lại tự nhận "khách đã chọn công ty khác". Sau khi chọn, yêu cầu đi tiếp như yêu cầu gửi trực tiếp.
/// </summary>
public sealed class OpenTourRequestService(TripOpsDbContext db, AccountService accounts, TourService tours,
    TourReviewService review, AgencyDiscoveryService discovery, CloudinaryStorage storage)
{
    public const int OpenDays = 3;
    public const string ExpiredReason = "Hết 3 ngày mà chưa chọn công ty lữ hành nào.";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static void Require(bool ok, string message) { if (!ok) throw new TourException(422, message); }
    public static DateTime ExpiresAt(TourDesignRequest r) => TourService.SpecifyUtc(r.CreatedAt ?? DateTime.UtcNow).AddDays(OpenDays);

    private async Task Customer(string actor, CancellationToken ct)
    {
        if ((await accounts.Current(actor, ct)).Role != UserRole.Customer)
            throw new TourException(403, "Cần tài khoản khách hàng.");
    }

    // ------------------------------------------------------------ khách: AI lên phương án

    public async Task<CustomerTourPlanDto> Plan(string actor, AiDraftRequest request, CancellationToken ct)
    {
        var plan = await tours.CustomerAiPreview(actor, request, ct);
        return await Priced(actor, plan, request.GroupSize ?? plan.MaxGuests, ct);
    }

    /// <summary>Tính lại giá tham khảo bằng code (không tin giá gửi từ trình duyệt).</summary>
    private async Task<CustomerTourPlanDto> Priced(string actor, TourConfiguration plan, int? guests, CancellationToken ct)
    {
        var size = guests is > 0 ? guests.Value : 1;
        var estimate = (await review.Review(actor, new TourReviewRequest(plan with { MaxGuests = size }, [size], Explain: false), ct)).Estimate;
        var scenario = estimate.Scenarios.FirstOrDefault(s => s.Guests == size) ?? estimate.Scenarios.FirstOrDefault();
        var price = scenario is { SuggestedPricePerGuest: > 0 } ? scenario.SuggestedPricePerGuest : (decimal?)null;
        return new(price is { } p ? TourService.WithReferencePrice(plan, p) : plan with { BasePrice = 0, PricingTiers = null }, estimate, price);
    }

    // ------------------------------------------------------------ khách: gửi, xem báo giá, chọn

    public async Task<DesignRequestDto> Create(string actor, CreateOpenRequestInput input, CancellationToken ct)
    {
        await Customer(actor, ct);
        Require(input.DepartureDate.Date > DateTime.UtcNow.Date.AddDays(OpenDays),
            $"Ngày khởi hành phải sau ít nhất {OpenDays + 1} ngày để các công ty kịp báo giá.");
        Require(input.Plan.Timelines is { Length: > 0 }, "Phương án chưa có lịch trình.");
        var departure = string.IsNullOrWhiteSpace(input.DepartureProvinceCode) ? null : VietnamProvinceCatalog.Find(input.DepartureProvinceCode);
        Require(string.IsNullOrWhiteSpace(input.DepartureProvinceCode) || departure is not null, "Tỉnh/thành khởi hành không hợp lệ.");
        Require(input.Plan.DurationDays is >= 1 and <= Ai.OpenAiItineraryDraftGenerator.MaxDays, "Số ngày của phương án không hợp lệ.");
        Require(await db.TourDesignRequests.CountAsync(r => r.CustomerId == actor && r.Status == CustomRequestStatus.Open, ct) < 3,
            "Bạn đang có 3 yêu cầu mở. Hãy chọn công ty hoặc hủy bớt trước khi gửi thêm.");
        var priced = await Priced(actor, input.Plan, input.NumberOfPeople, ct);
        var plan = priced.Plan with { MaxGuests = input.NumberOfPeople };
        var request = new TourDesignRequest
        {
            CustomerId = actor, AgencyId = null, ContactName = input.ContactName.Trim(),
            ContactEmail = input.ContactEmail.Trim(), ContactPhone = input.ContactPhone.Trim(),
            Destination = (plan.Destination ?? "").Trim() is { Length: > 0 } d ? d[..Math.Min(255, d.Length)] : "Theo phương án",
            DepartureProvinceCode = departure?.Code,
            StartDate = input.DepartureDate.Date, EndDate = input.DepartureDate.Date.AddDays(plan.DurationDays - 1),
            NumberOfGuests = input.NumberOfPeople, BudgetPerPerson = input.BudgetPerPerson,
            HotelRatingRequirement = input.HotelStars, SpecialRequirements = input.AdditionalInfo?.Trim(),
            BusinessName = string.IsNullOrWhiteSpace(input.BusinessName) ? null : input.BusinessName.Trim(),
            // Phương án AI lưu như "tour mẫu" của yêu cầu: Agency được chọn mở ra thiết kế tiếp từ đây.
            SourceSnapshotJson = JsonSerializer.Serialize(plan, Json),
            Status = CustomRequestStatus.Open,
        };
        db.TourDesignRequests.Add(request);
        await db.SaveChangesAsync(ct);
        var agencies = await db.Users.Where(u => u.Role == UserRole.TravelAgency && u.Status == UserStatus.Active &&
            u.BusinessProfile != null && u.BusinessProfile.Status == BusinessProfileStatus.Approved).Select(u => u.Id).ToListAsync(ct);
        foreach (var agency in agencies)
            db.WorkflowNotifications.Add(new WorkflowNotification { UserId = agency, RequestId = request.Id,
                Message = $"Có yêu cầu mở mới: {request.Destination}, {request.NumberOfGuests} khách. Khách chọn công ty trong {OpenDays} ngày." });
        await db.SaveChangesAsync(ct);
        return DesignRequestService.MapPublic(request, null, null);
    }

    public async Task<OpenRequestOffersDto> Offers(string actor, int id, CancellationToken ct)
    {
        await Customer(actor, ct);
        await ExpireDue(ct);
        var request = await db.TourDesignRequests.AsNoTracking().SingleOrDefaultAsync(r => r.Id == id && r.CustomerId == actor, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        var offers = (await db.TourRequestOffers.AsNoTracking().Where(o => o.TourDesignRequestId == id && o.Status != "cancelled").ToListAsync(ct))
            .OrderByDescending(o => o.QuotedAt.HasValue).ThenBy(o => o.PricePerGuest).ThenBy(o => o.CreatedAt).ToList();
        var evidence = offers.Count == 0 ? new Dictionary<string, AgencyDiscoveryDto>()
            : (await discovery.List(null, ct)).ToDictionary(a => a.Id);
        var names = await db.Users.AsNoTracking().Include(u => u.BusinessProfile).Where(u => offers.Select(o => o.AgencyId).Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, ct);
        var rows = offers.Select(o =>
        {
            var e = evidence.GetValueOrDefault(o.AgencyId);
            var user = names.GetValueOrDefault(o.AgencyId);
            var logo = e?.LogoUrl ?? user?.BusinessProfile?.LogoUrl;
            return new OpenOfferDto(o.Id, o.AgencyId, e?.Name ?? user?.BusinessProfile?.BusinessName ?? user?.Name ?? "Công ty lữ hành",
                logo is null ? null : storage.DeliveryUrl(logo), e?.Evidence.RatingAverage, e?.Evidence.ReviewCount ?? 0,
                e?.Evidence.PublishedTourCount ?? 0, e?.Evidence.CompletedTrips ?? 0,
                o.PricePerGuest, o.Note, TourService.SpecifyUtc(o.QuotedAt), o.Status);
        }).ToArray();
        return new(request.Id, ExpiresAt(request), ReferencePrice(request), PlanOf(request), rows);
    }

    public async Task<DesignRequestDto> Choose(string actor, int id, ChooseOfferInput input, CancellationToken ct)
    {
        await Customer(actor, ct);
        await ExpireDue(ct);
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var request = await db.TourDesignRequests.SingleOrDefaultAsync(r => r.Id == id && r.CustomerId == actor, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        Require(request.Status == CustomRequestStatus.Open, "Yêu cầu đã đóng hoặc bạn đã chọn công ty.");
        var offer = await db.TourRequestOffers.SingleOrDefaultAsync(o => o.TourDesignRequestId == id && o.AgencyId == input.AgencyId && o.Status == "active", ct)
            ?? throw new TourException(422, "Công ty này chưa tham gia yêu cầu.");
        Require(offer.PricePerGuest is > 0, "Chỉ chọn được công ty đã gửi báo giá sơ bộ.");
        var agency = await db.Users.Include(u => u.BusinessProfile).SingleOrDefaultAsync(u => u.Id == offer.AgencyId &&
            u.Role == UserRole.TravelAgency && u.Status == UserStatus.Active && u.BusinessProfile != null &&
            u.BusinessProfile.Status == BusinessProfileStatus.Approved, ct)
            ?? throw new TourException(422, "Công ty này hiện không nhận yêu cầu.");
        // Chọn đúng một lần: chỉ đổi khi yêu cầu vẫn còn mở (hai lần bấm cùng lúc thì một lần thất bại).
        var now = DateTime.UtcNow;
        var changed = await db.TourDesignRequests.Where(r => r.Id == id && r.Status == CustomRequestStatus.Open)
            .ExecuteUpdateAsync(s => s.SetProperty(r => r.Status, CustomRequestStatus.InProgress).SetProperty(r => r.AgencyId, agency.Id)
                .SetProperty(r => r.RespondedAt, now).SetProperty(r => r.UpdatedAt, now), ct);
        Require(changed == 1, "Yêu cầu vừa được cập nhật, vui lòng tải lại.");
        await db.Entry(request).ReloadAsync(ct);
        offer.Status = "selected"; offer.UpdatedAt = now;
        db.TourDesignRequestAgencies.Add(new TourDesignRequestAgency { TourDesignRequestId = id, AgencyId = agency.Id, IsHost = true,
            Status = "accepted", RespondedAt = now, SuggestedBudget = offer.PricePerGuest, CommunicationNotes = offer.Note });
        var others = await db.TourRequestOffers.Where(o => o.TourDesignRequestId == id && o.Id != offer.Id && o.Status == "active").ToListAsync(ct);
        foreach (var other in others)
        {
            other.Status = "declined"; other.UpdatedAt = now;
            db.WorkflowNotifications.Add(new WorkflowNotification { UserId = other.AgencyId, RequestId = id,
                Message = $"Khách đã chọn công ty khác cho yêu cầu mở #{id} ({request.Destination}). Cảm ơn bạn đã báo giá." });
        }
        db.WorkflowNotifications.Add(new WorkflowNotification { UserId = agency.Id, RequestId = id,
            Message = $"Khách đã chọn công ty bạn cho yêu cầu #{id} ({request.Destination}). Bắt đầu thiết kế tour trong mục Thiết kế tour theo yêu cầu." });
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return DesignRequestService.MapPublic(request, agency, null);
    }

    /// <summary>Khách hủy yêu cầu mở: các Agency đang trao đổi được báo.</summary>
    public async Task CancelOffers(int id, CancellationToken ct)
    {
        var rows = await db.TourRequestOffers.Where(o => o.TourDesignRequestId == id && o.Status == "active").ToListAsync(ct);
        foreach (var row in rows)
        {
            row.Status = "cancelled"; row.UpdatedAt = DateTime.UtcNow;
            db.WorkflowNotifications.Add(new WorkflowNotification { UserId = row.AgencyId, RequestId = id, Message = $"Khách đã hủy yêu cầu mở #{id}." });
        }
    }

    // ------------------------------------------------------------ Agency

    public async Task<IReadOnlyList<OpenRequestDto>> AgencyList(string actor, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        var since = DateTime.UtcNow.AddDays(-30);
        var mine = db.TourRequestOffers.Where(o => o.AgencyId == actor).Select(o => o.TourDesignRequestId);
        var requests = await db.TourDesignRequests.AsNoTracking().Include(r => r.Customer)
            .Where(r => r.Status == CustomRequestStatus.Open || mine.Contains(r.Id) && r.CreatedAt >= since)
            .OrderByDescending(r => r.CreatedAt).Take(200).ToListAsync(ct);
        var ids = requests.Select(r => r.Id).ToArray();
        var offers = await db.TourRequestOffers.AsNoTracking().Where(o => o.AgencyId == actor && ids.Contains(o.TourDesignRequestId))
            .ToDictionaryAsync(o => o.TourDesignRequestId, ct);
        return requests.Select(r => ToAgency(r, offers.GetValueOrDefault(r.Id), actor, false)).ToArray();
    }

    public async Task<OpenRequestDto> AgencyDetail(string actor, int id, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        var (request, offer) = await Visible(actor, id, ct);
        return ToAgency(request, offer, actor, true);
    }

    /// <summary>Agency bấm "Xem & chat với khách": ghi nhận đang trao đổi để mở được cuộc chat.</summary>
    public async Task<OpenRequestDto> Join(string actor, int id, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        var (request, offer) = await Visible(actor, id, ct);
        if (offer is null)
        {
            Require(request.Status == CustomRequestStatus.Open, "Yêu cầu đã đóng.");
            offer = new TourRequestOffer { TourDesignRequestId = id, AgencyId = actor };
            db.TourRequestOffers.Add(offer);
            try { await db.SaveChangesAsync(ct); }
            catch (DbUpdateException)
            {
                // Bấm hai lần cùng lúc: dòng đã có, dùng lại.
                db.Entry(offer).State = EntityState.Detached;
                offer = await db.TourRequestOffers.AsNoTracking().SingleAsync(o => o.TourDesignRequestId == id && o.AgencyId == actor, ct);
            }
        }
        return ToAgency(request, offer, actor, true);
    }

    public async Task<OpenRequestDto> Quote(string actor, int id, OpenQuoteInput input, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        var request = await db.TourDesignRequests.AsNoTracking().Include(r => r.Customer).SingleOrDefaultAsync(r => r.Id == id, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        Require(request.Status == CustomRequestStatus.Open, "Yêu cầu đã đóng, không gửi báo giá được nữa.");
        var offer = await db.TourRequestOffers.SingleOrDefaultAsync(o => o.TourDesignRequestId == id && o.AgencyId == actor, ct);
        if (offer is null) { offer = new TourRequestOffer { TourDesignRequestId = id, AgencyId = actor }; db.TourRequestOffers.Add(offer); }
        Require(offer.Status == "active", "Báo giá này đã đóng.");
        var first = offer.QuotedAt is null;
        offer.PricePerGuest = decimal.Round(input.PricePerGuest, 0, MidpointRounding.AwayFromZero);
        offer.Note = string.IsNullOrWhiteSpace(input.Note) ? null : input.Note.Trim();
        offer.QuotedAt = DateTime.UtcNow; offer.UpdatedAt = DateTime.UtcNow;
        var agencyName = await db.Users.Where(u => u.Id == actor).Select(u => u.BusinessProfile != null ? u.BusinessProfile.BusinessName : u.Name).SingleAsync(ct);
        db.WorkflowNotifications.Add(new WorkflowNotification { UserId = request.CustomerId!, RequestId = id,
            Message = $"{agencyName} {(first ? "đã gửi" : "đã cập nhật")} báo giá sơ bộ {offer.PricePerGuest:N0}đ/khách cho yêu cầu #{id}." });
        await db.SaveChangesAsync(ct);
        return ToAgency(request, offer, actor, true);
    }

    private async Task<(TourDesignRequest Request, TourRequestOffer? Offer)> Visible(string actor, int id, CancellationToken ct)
    {
        var request = await db.TourDesignRequests.AsNoTracking().Include(r => r.Customer).SingleOrDefaultAsync(r => r.Id == id, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        var offer = await db.TourRequestOffers.AsNoTracking().SingleOrDefaultAsync(o => o.TourDesignRequestId == id && o.AgencyId == actor, ct);
        // Agency chưa tham gia chỉ thấy yêu cầu khi còn mở.
        if (offer is null && request.Status != CustomRequestStatus.Open) throw new TourException(404, "Yêu cầu đã đóng.");
        return (request, offer);
    }

    private static OpenRequestDto ToAgency(TourDesignRequest r, TourRequestOffer? offer, string actor, bool withPlan)
    {
        var plan = PlanOf(r);
        var state = offer?.Status switch
        {
            "selected" => "selected",
            "declined" => "lost",
            "cancelled" => "cancelled",
            "expired" => "expired",
            _ when r.Status == CustomRequestStatus.Cancelled => "cancelled",
            _ when r.Status == CustomRequestStatus.Closed => "expired",
            _ when r.Status != CustomRequestStatus.Open && r.AgencyId != actor => "lost",
            _ when offer?.QuotedAt is not null => "quoted",
            _ when offer is not null => "talking",
            _ => "new",
        };
        var selected = state == "selected";
        return new OpenRequestDto(r.Id, r.Destination, r.StartDate, r.EndDate, r.NumberOfGuests ?? 0, r.BudgetPerPerson,
            ReferencePrice(r), plan?.Name ?? r.Destination,
            (plan?.Timelines ?? []).OrderBy(d => d.DayNumber).Select(d => d.Title ?? $"Ngày {d.DayNumber}").ToArray(),
            r.SpecialRequirements, r.HotelRatingRequirement,
            r.DepartureProvinceCode is null ? null : VietnamProvinceCatalog.Find(r.DepartureProvinceCode)?.Name,
            r.CustomerId ?? "", selected ? r.ContactName : r.Customer?.Name ?? r.ContactName, r.BusinessName,
            TourService.SpecifyUtc(r.CreatedAt ?? DateTime.UnixEpoch), ExpiresAt(r), state,
            offer?.PricePerGuest, offer?.Note, TourService.SpecifyUtc(offer?.QuotedAt), withPlan ? plan : null);
    }

    private static TourConfiguration? PlanOf(TourDesignRequest r) =>
        r.SourceTourId is null && r.SourceSnapshotJson is { } json ? JsonSerializer.Deserialize<TourConfiguration>(json, Json) : null;
    private static decimal? ReferencePrice(TourDesignRequest r) => PlanOf(r)?.BasePrice is > 0 and var p ? p : null;

    // ------------------------------------------------------------ hết hạn

    /// <summary>Đóng các yêu cầu mở quá 3 ngày mà khách chưa chọn công ty. Gọi trước mỗi lần đọc nên không cần job riêng.</summary>
    public async Task<int> ExpireDue(CancellationToken ct)
    {
        var cutoff = DateTime.UtcNow.AddDays(-OpenDays);
        var due = await db.TourDesignRequests.Where(r => r.Status == CustomRequestStatus.Open && r.CreatedAt < cutoff).ToListAsync(ct);
        if (due.Count == 0) return 0;
        var ids = due.Select(r => r.Id).ToArray();
        var offers = await db.TourRequestOffers.Where(o => ids.Contains(o.TourDesignRequestId) && o.Status == "active").ToListAsync(ct);
        var now = DateTime.UtcNow;
        foreach (var r in due)
        {
            r.Status = CustomRequestStatus.Closed; r.ClosedAt = now; r.CloseReason = ExpiredReason; r.UpdatedAt = now;
            db.WorkflowNotifications.Add(new WorkflowNotification { UserId = r.CustomerId!, RequestId = r.Id,
                Message = $"Yêu cầu mở #{r.Id} ({r.Destination}) đã hết hạn {OpenDays} ngày. Bạn có thể gửi lại yêu cầu mới." });
        }
        foreach (var o in offers) { o.Status = "expired"; o.UpdatedAt = now; }
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { db.ChangeTracker.Clear(); return 0; }
        return due.Count;
    }
}
