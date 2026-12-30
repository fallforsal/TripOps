using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TripOps.Data;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Accounts;

namespace TripOps.Service.Tours;

/// <summary>
/// Yêu cầu mở: khách lên phương án với AI rồi gửi cho mọi Agency đã duyệt.
/// Agency mở trao đổi (chat) và gửi báo giá sơ bộ; khách chọn một Agency đã báo giá trong 7 ngày,
/// các Agency còn lại tự nhận "khách đã chọn công ty khác". Sau khi chọn, yêu cầu đi tiếp như yêu cầu gửi trực tiếp.
/// </summary>
public sealed partial class OpenTourRequestService(TripOpsDbContext db, AccountService accounts, TourService tours,
    AgencyDiscoveryService discovery, CloudinaryStorage storage)
{
    public const int OpenDays = 7;
    public const string ExpiredReason = "Hết 7 ngày mà chưa chọn công ty lữ hành nào.";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static void Require(bool ok, string message) { if (!ok) throw new TourException(422, message); }
    public static DateTime ExpiresAt(TourDesignRequest r) => TourService.SpecifyUtc(r.CreatedAt ?? DateTime.UtcNow).AddDays(OpenDays);

    private sealed record OpenPlanVersionEntry(int Version, TourConfiguration Configuration, decimal? PricePerGuest, DateTime UpdatedAt);
    private sealed record OpenPlanStore(int CurrentVersion, int? SharedVersion, IReadOnlyList<OpenPlanVersionEntry> Versions);

    private static OpenPlanStore? ReadPlanStore(string? json, DateTime? fallbackUpdatedAt = null, bool isSent = false, decimal? legacyPrice = null, bool allowLegacyConfigPrice = false)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        using var doc = JsonDocument.Parse(json);
        if (doc.RootElement.ValueKind == JsonValueKind.Object
            && doc.RootElement.TryGetProperty("versions", out var versionsProp)
            && versionsProp.ValueKind == JsonValueKind.Array)
        {
            var store = JsonSerializer.Deserialize<OpenPlanStore>(json, Json);
            if (store is { Versions.Count: > 0 }) return store;
        }
        var single = JsonSerializer.Deserialize<TourConfiguration>(json, Json);
        if (single is null) return null;
        var price = legacyPrice ?? (allowLegacyConfigPrice ? PricePerGuest(single) : null);
        var stamp = TourService.SpecifyUtc(fallbackUpdatedAt ?? DateTime.UtcNow);
        return new OpenPlanStore(1, isSent ? 1 : null, [new OpenPlanVersionEntry(1, single, price, stamp)]);
    }

    internal static TourConfiguration? ResolveConfiguration(string? json, int? version = null, bool preferShared = false)
    {
        var store = ReadPlanStore(json, allowLegacyConfigPrice: true);
        if (store is null || store.Versions.Count == 0) return null;
        var target = version ?? (preferShared ? store.SharedVersion ?? store.CurrentVersion : store.CurrentVersion);
        var hit = store.Versions.FirstOrDefault(v => v.Version == target);
        if (hit is not null) return hit.Configuration;
        return version.HasValue ? null : store.Versions.OrderByDescending(v => v.Version).First().Configuration;
    }

    private async Task Customer(string actor, CancellationToken ct)
    {
        if ((await accounts.Current(actor, ct)).Role != UserRole.Customer)
            throw new TourException(403, "Cần tài khoản khách hàng.");
    }

    // ------------------------------------------------------------ khách: AI lên phương án

    /// <summary>
    /// AI lên khung lịch trình, code tính giá trọn gói và ép vừa ngân sách khách nói:
    /// hạ hạng khách sạn, bỏ điểm có vé đắt, rồi nếu vẫn vượt thì nhờ AI lên lại với ít ngày hơn.
    /// </summary>
    public async Task<CustomerPlanDto> Plan(string actor, CustomerPlanRequest request, CancellationToken ct)
    {
        await Customer(actor, ct);
        // Kiểm tra trước khi gọi AI: ngân sách không đủ cả 1 ngày thì lên lộ trình cũng vô ích.
        if (CustomerPlanPricing.BudgetProblem(request.GroupSize, request.BudgetPerPerson) is { } problem) throw new TourException(422, problem);
        var days = request.DurationDays;
        var notes = new List<string>();
        CustomerPlanDto? result = null;
        // Khách đã nói rõ số ngày thì giữ nguyên số ngày; chưa nói thì được rút bớt ngày khi không vừa ngân sách.
        var attempts = request.KeepDays ? 1 : 3;
        var richer = false;
        for (var attempt = 0; attempt < attempts && days >= 1; attempt++, days--)
        {
            var style = richer ? $"{request.Style}\nNgân sách còn dư: thêm 1–2 hoạt động có vé đặc sắc của điểm đến (ví dụ tour đảo, tắm bùn, cáp treo, show diễn)." : request.Style;
            var outline = await tours.CustomerAiPreview(actor, new AiDraftRequest(request.Destination, days, style, request.GroupSize), ct);
            var sources = await tours.PlanRateSources(outline, request.GroupSize, ct);
            var rooms = CustomerPlanPricing.RoomRates(sources);
            var fit = CustomerPlanPricing.Fit(outline, request.GroupSize, request.BudgetPerPerson, request.HotelStars, rooms, CustomerPlanPricing.MealRate(sources));
            var extra = new List<string>(fit.Adjustments);
            var (stars, price) = (fit.Stars, fit.Breakdown);
            if (fit.Within)
                (stars, _, price, extra) = CustomerPlanPricing.Fill(fit.Plan, request.GroupSize, request.BudgetPerPerson, fit.Stars, rooms, fit.Meal, extra);
            else if (days == 1 || attempt + 1 == attempts)
                extra.Add($"Đi {days} ngày thì thấp nhất khoảng {TourReviewService.Vnd(fit.Breakdown.Total)}/khách; bạn có thể tăng ngân sách{(days > 1 ? " hoặc bớt ngày" : "")}");
            var candidate = Dto(fit.Plan, request.GroupSize, request.BudgetPerPerson, stars, price, notes.Concat(extra)) with
            {
                AffordableDays = fit.Within ? null : CustomerPlanPricing.AffordableDays(request.GroupSize, request.BudgetPerPerson, days, rooms[2])
            };
            // Giữ phương án sát ngân sách hơn (không vượt).
            if (result is null || !result.WithinBudget || candidate.WithinBudget && candidate.Breakdown.Total > result.Breakdown.Total) result = candidate;
            if (fit.Within)
            {
                // Nâng hết bữa ăn, khách sạn mà vẫn dư nhiều: nhờ AI lên lại một lần với thêm hoạt động có vé, cùng số ngày.
                if (richer || price.Total >= request.BudgetPerPerson * CustomerPlanRates.TargetShare) break;
                richer = true; days++; attempts++;
                continue;
            }
            if (richer) break; // Bản thêm hoạt động không vừa: giữ bản trước.
            if (days > 1 && attempt + 1 < attempts) notes.Add($"Rút còn {days - 1} ngày cho vừa ngân sách");
        }
        return result!;
    }

    /// <summary>Tính lại sau khi khách đổi/bỏ điểm tham quan hoặc đổi hạng khách sạn. Không tự cắt bớt: vượt thì báo vượt.</summary>
    public async Task<CustomerPlanDto> Price(string actor, CustomerPlanPriceRequest request, CancellationToken ct)
    {
        await Customer(actor, ct);
        var plan = CustomerPlanPricing.AttractionsOnly(request.Plan);
        var sources = await tours.PlanRateSources(plan, request.GroupSize, ct);
        // Giữ mức ăn khách đang xem (có thể đã hạ cho vừa ngân sách), không quay về giá trung bình.
        var price = CustomerPlanPricing.Price(plan, request.GroupSize, CustomerPlanPricing.RoomRates(sources)[request.HotelStars],
            request.MealPerPerson ?? CustomerPlanPricing.MealRate(sources));
        return Dto(plan, request.GroupSize, request.BudgetPerPerson, request.HotelStars, price, []);
    }

    public Task<CustomerAttractionResult> Alternative(string actor, AiAlternativeAttractionRequest request, CancellationToken ct) =>
        tours.CustomerAlternative(actor, request, ct);

    public Task<CustomerAttractionResult> Attraction(string actor, AiAttractionOptionRequest request, CancellationToken ct) =>
        tours.CustomerAttraction(actor, request, ct);

    private static CustomerPlanDto Dto(TourConfiguration plan, int guests, decimal budget, int stars, PlanBreakdown price, IEnumerable<string> notes) =>
        new(TourService.WithReferencePrice(plan with { MaxGuests = guests }, price.Total), guests, budget, stars, price, price.Total <= budget, notes.ToArray());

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
        // Giá tham khảo tính lại ở máy chủ, không lấy giá trình duyệt gửi lên.
        Require(input.BudgetPerPerson is >= 100000, "Vui lòng cho biết ngân sách mỗi khách.");
        if (CustomerPlanPricing.BudgetProblem(input.NumberOfPeople, input.BudgetPerPerson!.Value) is { } problem) throw new TourException(422, problem);
        var stars = input.HotelStars is { Length: > 0 } h && int.TryParse(h.Trim()[..1], out var s) && s is >= 2 and <= 5 ? s : 3;
        var priced = await Price(actor, new CustomerPlanPriceRequest(input.Plan, input.NumberOfPeople, input.BudgetPerPerson!.Value, stars, input.MealPerPerson), ct);
        var plan = priced.Plan;
        var request = new TourDesignRequest
        {
            CustomerId = actor, AgencyId = null, ContactName = input.ContactName.Trim(),
            ContactEmail = input.ContactEmail.Trim(), ContactPhone = input.ContactPhone.Trim(),
            Destination = (plan.Destination ?? "").Trim() is { Length: > 0 } d ? d[..Math.Min(255, d.Length)] : "Theo phương án",
            DepartureProvinceCode = departure?.Code,
            StartDate = input.DepartureDate.Date, EndDate = input.DepartureDate.Date.AddDays(plan.DurationDays - 1),
            NumberOfGuests = input.NumberOfPeople, BudgetPerPerson = input.BudgetPerPerson,
            HotelRatingRequirement = $"{stars} sao", SpecialRequirements = OpenNote(input.AdditionalInfo),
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

    /// <summary>
    /// Ghi chú của yêu cầu chỉ là những gì khách tự viết ở ô "Yêu cầu thêm". Tiêu chuẩn (hạng sao) và giá tham khảo
    /// đã có ở trường riêng và trong phương án AI nên không ghi lại vào đây.
    /// </summary>
    private static string? OpenNote(string? note)
    {
        if (string.IsNullOrWhiteSpace(note)) return null;
        var text = note.Trim();
        return text.Length > 10000 ? text[..10000] : text;
    }

    /// <summary>Khách xem các công ty đã nhận yêu cầu; công ty đã gửi lộ trình thì kèm lộ trình và giá mỗi khách.</summary>
    public async Task<OpenRequestOffersDto> Offers(string actor, int id, CancellationToken ct)
    {
        await Customer(actor, ct);
        await ExpireDue(ct);
        var request = await db.TourDesignRequests.AsNoTracking().SingleOrDefaultAsync(r => r.Id == id && r.CustomerId == actor, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        var offers = (await db.TourRequestOffers.AsNoTracking()
                .Where(o => o.TourDesignRequestId == id && o.Status != "cancelled" && o.Status != "skipped").ToListAsync(ct))
            .OrderByDescending(o => o.SentAt.HasValue).ThenBy(o => o.PricePerGuest).ThenBy(o => o.CreatedAt).ToList();
        var evidence = offers.Count == 0 ? new Dictionary<string, AgencyDiscoveryDto>()
            : (await discovery.List(null, ct)).ToDictionary(a => a.Id);
        var names = await db.Users.AsNoTracking().Include(u => u.BusinessProfile).Where(u => offers.Select(o => o.AgencyId).Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, ct);
        var rows = new List<OpenOfferDto>(offers.Count);
        foreach (var o in offers)
        {
            var e = evidence.GetValueOrDefault(o.AgencyId);
            var user = names.GetValueOrDefault(o.AgencyId);
            var logo = e?.LogoUrl ?? user?.BusinessProfile?.LogoUrl;
            var sent = o.SentAt is not null && o.PlanJson is not null;
            var store = sent ? ReadPlanStore(o.PlanJson, o.UpdatedAt, true, o.PricePerGuest) : null;
            var sharedVer = store?.SharedVersion ?? store?.CurrentVersion;
            var sentConfig = sent ? ResolveConfiguration(o.PlanJson, preferShared: true) : null;
            TourConfiguration? plan = null;
            if (sentConfig is not null)
            {
                if (sharedVer.HasValue)
                {
                    var coHosts = await OfferCoHosts(o, sharedVer.Value, includeHistory: false, ct);
                    sentConfig = sentConfig with { CoHosts = coHosts.Length > 1 ? coHosts : null };
                }
                plan = DesignRequestService.CustomerConfiguration(sentConfig);
            }
            rows.Add(new OpenOfferDto(o.Id, o.AgencyId, e?.Name ?? user?.BusinessProfile?.BusinessName ?? user?.Name ?? "Công ty lữ hành",
                logo is null ? null : storage.DeliveryUrl(logo), e?.Evidence.RatingAverage, e?.Evidence.ReviewCount ?? 0,
                e?.Evidence.PublishedTourCount ?? 0, e?.Evidence.CompletedTrips ?? 0,
                sent ? o.PricePerGuest : null, o.Note, TourService.SpecifyUtc(o.SentAt), o.Status, sent, plan));
        }
        return new(request.Id, ExpiresAt(request), ReferencePrice(request), PlanOf(request), rows.ToArray());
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
        Require(offer.SentAt is not null && offer.PricePerGuest is > 0, "Chỉ chọn được công ty đã gửi lộ trình và giá.");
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
        var chosenStore = ReadPlanStore(offer.PlanJson, offer.UpdatedAt, offer.SentAt is not null, offer.PricePerGuest);
        var chosenVersion = chosenStore?.SharedVersion ?? chosenStore?.CurrentVersion ?? 1;
        var acceptedPartners = await db.TourRequestOfferAgencies.AsNoTracking()
            .Where(a => a.TourRequestOfferId == offer.Id && a.VersionNumber == chosenVersion && !a.IsHost && a.Status == "accepted")
            .ToListAsync(ct);

        offer.Status = "selected"; offer.UpdatedAt = now;
        db.TourDesignRequestAgencies.Add(new TourDesignRequestAgency { TourDesignRequestId = id, AgencyId = agency.Id, IsHost = true,
            Status = "accepted", RespondedAt = now, SuggestedBudget = offer.PricePerGuest, CommunicationNotes = offer.Note });
        foreach (var partner in acceptedPartners.Where(p => p.AgencyId != agency.Id))
        {
            db.TourDesignRequestAgencies.Add(new TourDesignRequestAgency
            {
                TourDesignRequestId = id,
                AgencyId = partner.AgencyId,
                IsHost = false,
                Status = "accepted",
                StageArea = partner.StageArea,
                SuggestedBudget = partner.SuggestedBudget,
                CommunicationNotes = partner.CommunicationNotes,
                AssignedAt = partner.AssignedAt,
                RespondedAt = partner.RespondedAt ?? now
            });
            db.WorkflowNotifications.Add(new WorkflowNotification
            {
                UserId = partner.AgencyId,
                RequestId = id,
                Message = $"Khách đã chọn liên minh do {agency.BusinessProfile?.BusinessName ?? agency.Name} chủ trì cho yêu cầu #{id} ({request.Destination}). Bạn có thể xem và điều phối tiếp trong mục Lời mời đối tác."
            });
        }
        var others = await db.TourRequestOffers.Where(o => o.TourDesignRequestId == id && o.Id != offer.Id && o.Status == "active").ToListAsync(ct);
        foreach (var other in others)
        {
            other.Status = "declined"; other.UpdatedAt = now;
            db.WorkflowNotifications.Add(new WorkflowNotification { UserId = other.AgencyId, RequestId = id,
                Message = $"Khách đã chọn công ty khác cho yêu cầu mở #{id} ({request.Destination}). Cảm ơn bạn đã gửi lộ trình." });
        }
        var otherOfferIds = others.Select(o => o.Id).ToArray();
        if (otherOfferIds.Length > 0)
        {
            var notifiedPartners = acceptedPartners.Select(p => p.AgencyId).Append(agency.Id).ToHashSet();
            var otherPartners = await db.TourRequestOfferAgencies.AsNoTracking()
                .Where(a => otherOfferIds.Contains(a.TourRequestOfferId) && !a.IsHost && (a.Status == "accepted" || a.Status == "pending"))
                .Select(a => a.AgencyId)
                .Distinct()
                .ToListAsync(ct);
            foreach (var pid in otherPartners.Where(pid => notifiedPartners.Add(pid)))
            {
                db.WorkflowNotifications.Add(new WorkflowNotification
                {
                    UserId = pid,
                    RequestId = id,
                    Message = $"Khách đã chọn công ty khác cho yêu cầu mở #{id} ({request.Destination})."
                });
            }
        }
        db.WorkflowNotifications.Add(new WorkflowNotification { UserId = agency.Id, RequestId = id,
            Message = $"Khách đã chọn công ty bạn cho yêu cầu #{id} ({request.Destination}). Lộ trình bạn đã gửi là bản gốc để hoàn thiện tour trong mục Thiết kế tour theo yêu cầu." });
        await db.SaveChangesAsync(ct);
        Tour? tour = null;
        if (ResolveConfiguration(offer.PlanJson, preferShared: true) is { } chosenPlan
            && !await db.Tours.AnyAsync(t => t.DesignRequestId == id && t.Status != TourStatus.Deleted, ct))
            tour = await tours.CreateSharedFromOpenOffer(agency.Id, id, chosenPlan, now, ct);
        await transaction.CommitAsync(ct);
        return DesignRequestService.MapPublic(request, agency, tour);
    }

    /// <summary>Khách hủy yêu cầu mở: các Agency đang trao đổi được báo.</summary>
    public async Task CancelOffers(int id, CancellationToken ct)
    {
        var rows = await db.TourRequestOffers.Where(o => o.TourDesignRequestId == id && o.Status == "active").ToListAsync(ct);
        var notified = new HashSet<string>();
        foreach (var row in rows)
        {
            row.Status = "cancelled"; row.UpdatedAt = DateTime.UtcNow;
            if (notified.Add(row.AgencyId))
                db.WorkflowNotifications.Add(new WorkflowNotification { UserId = row.AgencyId, RequestId = id, Message = $"Khách đã hủy yêu cầu mở #{id}." });
        }
        var offerIds = rows.Select(o => o.Id).ToArray();
        if (offerIds.Length > 0)
        {
            var partnerIds = await db.TourRequestOfferAgencies.AsNoTracking()
                .Where(a => offerIds.Contains(a.TourRequestOfferId) && !a.IsHost && (a.Status == "accepted" || a.Status == "pending"))
                .Select(a => a.AgencyId).Distinct().ToListAsync(ct);
            foreach (var pid in partnerIds.Where(notified.Add))
                db.WorkflowNotifications.Add(new WorkflowNotification { UserId = pid, RequestId = id, Message = $"Khách đã hủy yêu cầu mở #{id}." });
        }
    }

    // ------------------------------------------------------------ Agency

    public async Task<IReadOnlyList<OpenRequestDto>> AgencyList(string actor, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        var since = DateTime.UtcNow.AddDays(-30);
        var mine = db.TourRequestOffers.Where(o => o.AgencyId == actor && o.Status != "skipped").Select(o => o.TourDesignRequestId);
        var skipped = db.TourRequestOffers.Where(o => o.AgencyId == actor && o.Status == "skipped").Select(o => o.TourDesignRequestId);
        // Yêu cầu đã "Bỏ qua" không hiện nữa.
        var requests = await db.TourDesignRequests.AsNoTracking().Include(r => r.Customer)
            .Where(r => !skipped.Contains(r.Id) && (r.Status == CustomRequestStatus.Open || mine.Contains(r.Id) && r.CreatedAt >= since))
            .OrderByDescending(r => r.CreatedAt).Take(200).ToListAsync(ct);
        var ids = requests.Select(r => r.Id).ToArray();
        var offers = await db.TourRequestOffers.AsNoTracking().Where(o => o.AgencyId == actor && ids.Contains(o.TourDesignRequestId))
            .ToDictionaryAsync(o => o.TourDesignRequestId, ct);
        return await ToAgencyListAsync(requests, offers, actor, withPlan: false, ct);
    }

    public async Task<OpenRequestDto> AgencyDetail(string actor, int id, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        var (request, offer) = await Visible(actor, id, ct);
        return await ToAgencySingleAsync(request, offer, actor, withPlan: true, ct);
    }

    /// <summary>Agency bấm "Nhận": có bản lộ trình riêng lấy lộ trình AI của khách làm gốc, và chat được với khách.</summary>
    public async Task<OpenRequestDto> Accept(string actor, int id, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        var request = await db.TourDesignRequests.AsNoTracking().Include(r => r.Customer).SingleOrDefaultAsync(r => r.Id == id, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        var offer = await db.TourRequestOffers.SingleOrDefaultAsync(o => o.TourDesignRequestId == id && o.AgencyId == actor, ct);
        if (offer is { Status: not "skipped" }) return await ToAgencySingleAsync(request, offer, actor, withPlan: true, ct);
        Require(request.Status == CustomRequestStatus.Open, "Yêu cầu đã đóng.");
        // Chưa nộp đủ ký quỹ thì không nhận yêu cầu mới.
        var deposit = await db.BusinessProfiles.AsNoTracking().Where(p => p.UserId == actor)
            .Select(p => new { p.DepositRequired, p.DepositBalance }).SingleOrDefaultAsync(ct);
        if (deposit is not null && deposit.DepositBalance < deposit.DepositRequired)
            throw new TourException(409, $"Bạn cần nộp đủ ký quỹ ({deposit.DepositRequired:N0}đ, hiện có {deposit.DepositBalance:N0}đ) trước khi nhận yêu cầu mới. " +
                "Vào Thu chi → Ký quỹ & công nợ để nộp.");
        if (offer is null) { offer = new TourRequestOffer { TourDesignRequestId = id, AgencyId = actor }; db.TourRequestOffers.Add(offer); }
        offer.Status = "active"; offer.UpdatedAt = DateTime.UtcNow;
        if (offer.PlanJson is null && request.SourceSnapshotJson is not null
            && JsonSerializer.Deserialize<TourConfiguration>(request.SourceSnapshotJson, Json) is { } initialPlan)
        {
            var initialStore = new OpenPlanStore(1, null, [new OpenPlanVersionEntry(1, initialPlan, null, offer.UpdatedAt)]);
            offer.PlanJson = JsonSerializer.Serialize(initialStore, Json);
        }
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException)
        {
            // Bấm hai lần cùng lúc: dòng đã có, dùng lại.
            db.ChangeTracker.Clear();
            offer = await db.TourRequestOffers.AsNoTracking().SingleAsync(o => o.TourDesignRequestId == id && o.AgencyId == actor, ct);
        }
        return await ToAgencySingleAsync(request, offer, actor, withPlan: true, ct);
    }

    /// <summary>Agency bấm "Bỏ qua": yêu cầu không hiện trong danh sách của Agency nữa.</summary>
    public async Task Skip(string actor, int id, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        _ = await db.TourDesignRequests.AsNoTracking().SingleOrDefaultAsync(r => r.Id == id, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        var offer = await db.TourRequestOffers.SingleOrDefaultAsync(o => o.TourDesignRequestId == id && o.AgencyId == actor, ct);
        if (offer is null) { offer = new TourRequestOffer { TourDesignRequestId = id, AgencyId = actor }; db.TourRequestOffers.Add(offer); }
        if (offer.Status == "selected") throw new TourException(422, "Khách đã chọn công ty bạn, không bỏ qua được.");
        offer.Status = "skipped"; offer.SentAt = null; offer.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
    }

    /// <summary>Lộ trình để Agency xem/sửa: bản của Agency nếu đã nhận, chưa nhận thì là lộ trình AI của khách (chỉ xem).</summary>
    public async Task<TourConfiguration?> AgencyPlan(string actor, int id, CancellationToken ct, int? version = null)
    {
        await tours.Agency(actor, ct);
        var (request, offer) = await Visible(actor, id, ct);
        if (offer is { Status: "active" or "selected" or "declined", PlanJson: not null })
        {
            var config = ResolveConfiguration(offer.PlanJson, version);
            if (version.HasValue && config is null)
                throw new TourException(404, $"Không tìm thấy phiên bản v{version.Value}.");
            if (config is not null)
            {
                var store = ReadPlanStore(offer.PlanJson, offer.UpdatedAt, offer.SentAt is not null, offer.PricePerGuest);
                var targetVersion = version ?? (store?.CurrentVersion > 0 ? store.CurrentVersion : store?.Versions.Max(v => v.Version) ?? 1);
                var members = await LoadOfferMembers(offer.Id, targetVersion, ct);
                if (members.Any(m => !m.IsHost && m.Status != "excluded"))
                    return await ApplyOfferCollaboration(offer, targetVersion, config, ct);
                return config;
            }
        }
        if (version.HasValue && version.Value != 1)
            throw new TourException(404, $"Không tìm thấy phiên bản v{version.Value}.");
        return request.SourceSnapshotJson is null ? null : JsonSerializer.Deserialize<TourConfiguration>(request.SourceSnapshotJson, Json);
    }

    public async Task EnsureCanEditPlan(string actor, int id, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        var request = await db.TourDesignRequests.AsNoTracking().SingleOrDefaultAsync(r => r.Id == id, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        Require(request.Status == CustomRequestStatus.Open, "Yêu cầu đã đóng, không sửa lộ trình được nữa.");
        _ = await db.TourRequestOffers.AsNoTracking().SingleOrDefaultAsync(o => o.TourDesignRequestId == id && o.AgencyId == actor && o.Status == "active", ct)
            ?? throw new TourException(422, "Bấm \"Nhận\" yêu cầu trước khi chỉnh lộ trình.");
    }

    /// <summary>Agency lưu bản lộ trình của mình (giờ, điểm tham quan, khách sạn, nhà hàng, giá ở tab Bảng giá); hỗ trợ nhiều phiên bản v1, v2, ...</summary>
    public async Task<OpenRequestDto> SavePlan(string actor, int id, OpenPlanInput input, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var request = await db.TourDesignRequests.AsNoTracking().Include(r => r.Customer).SingleOrDefaultAsync(r => r.Id == id, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        Require(request.Status == CustomRequestStatus.Open, "Yêu cầu đã đóng, không sửa lộ trình được nữa.");
        var offer = await db.TourRequestOffers.SingleOrDefaultAsync(o => o.TourDesignRequestId == id && o.AgencyId == actor && o.Status == "active", ct)
            ?? throw new TourException(422, "Bấm \"Nhận\" yêu cầu trước khi chỉnh lộ trình.");
        if (input.Revision.HasValue) ExpectedRevision(offer, input.Revision.Value);

        var now = DateTime.UtcNow;
        var existingStore = ReadPlanStore(offer.PlanJson, offer.UpdatedAt, offer.SentAt is not null, offer.PricePerGuest)
            ?? ReadPlanStore(request.SourceSnapshotJson, offer.UpdatedAt, false, null)
            ?? new OpenPlanStore(1, null, []);
        var sourceVersion = input.Version ?? (existingStore.CurrentVersion > 0 ? existingStore.CurrentVersion : 1);
        int savedVersion;
        if (input.CreateNewVersion)
        {
            savedVersion = existingStore.Versions.Count == 0 ? 1 : existingStore.Versions.Max(v => v.Version) + 1;
            var sourceMembers = (await LoadOfferMembers(offer.Id, sourceVersion, ct))
                .Where(m => !m.IsHost && m.Status is "accepted" or "pending")
                .ToArray();
            foreach (var m in sourceMembers)
            {
                db.TourRequestOfferAgencies.Add(new TourRequestOfferAgency
                {
                    TourRequestOfferId = offer.Id,
                    VersionNumber = savedVersion,
                    AgencyId = m.AgencyId,
                    IsHost = false,
                    Status = m.Status,
                    StageArea = m.StageArea,
                    SuggestedBudget = m.SuggestedBudget,
                    CommunicationNotes = m.CommunicationNotes,
                    AssignedAt = m.AssignedAt,
                    RespondedAt = m.RespondedAt,
                });
            }
            if (sourceMembers.Length > 0) await db.SaveChangesAsync(ct);
        }
        else
        {
            savedVersion = sourceVersion;
        }

        var versionMembers = (await LoadOfferMembers(offer.Id, savedVersion, ct))
            .Where(m => !m.IsHost && m.Status != "excluded")
            .ToArray();
        TourConfiguration plan;
        var normalizedInput = input.Configuration with { Code = null, MaxGuests = input.Configuration.MaxGuests ?? request.NumberOfGuests };
        if (versionMembers.Length > 0)
        {
            var baseVersion = input.CreateNewVersion ? sourceVersion : savedVersion;
            var original = existingStore.Versions.FirstOrDefault(v => v.Version == baseVersion)?.Configuration
                ?? normalizedInput with { Timelines = [], PricingTiers = [], AgencyPricing = [] };
            var merged = TourService.MergeDesign(original, normalizedInput, actor, actor);
            plan = await ApplyOfferCollaboration(offer, savedVersion, merged, ct);
            var partnerIds = versionMembers.Where(m => m.Status == "accepted").Select(m => m.AgencyId).ToArray();
            await tours.ValidateAgencyPlan(actor, plan, ct, complete: false, partnerIds: partnerIds);
        }
        else
        {
            plan = normalizedInput with { CoHosts = null, AgencyPricing = null };
            await tours.ValidateAgencyPlan(actor, plan, ct);
        }

        var price = PricePerGuest(plan);
        var nextVersions = existingStore.Versions
            .Where(v => v.Version != savedVersion)
            .Append(new OpenPlanVersionEntry(savedVersion, plan, price, now))
            .OrderBy(v => v.Version)
            .ToList();
        var nextStore = new OpenPlanStore(savedVersion, existingStore.SharedVersion, nextVersions);
        offer.PlanJson = JsonSerializer.Serialize(nextStore, Json);
        offer.Revision++;
        offer.UpdatedAt = now;
        if (offer.SentAt is not null)
        {
            var activeShared = nextStore.SharedVersion ?? savedVersion;
            if (activeShared == savedVersion)
            {
                offer.PricePerGuest = price;
                offer.QuotedAt = now;
                db.WorkflowNotifications.Add(new WorkflowNotification { UserId = request.CustomerId!, RequestId = id,
                    Message = $"{await AgencyName(actor, ct)} đã cập nhật lộ trình cho yêu cầu #{id} (bản {savedVersion}): {TourReviewService.Vnd(price ?? 0)}/khách." });
            }
            else
            {
                var sharedEntry = nextVersions.FirstOrDefault(v => v.Version == activeShared);
                if (sharedEntry is not null) offer.PricePerGuest = sharedEntry.PricePerGuest;
            }
        }
        else
        {
            offer.PricePerGuest = price;
        }
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { throw OfferConflict(); }
        await tx.CommitAsync(ct);
        return await ToAgencySingleAsync(request, offer, actor, withPlan: true, ct);
    }

    /// <summary>Gửi phiên bản lộ trình và giá mỗi khách cho khách xem. Có thể chọn phiên bản cụ thể (?version=2).</summary>
    public async Task<OpenRequestDto> Send(string actor, int id, CancellationToken ct, int? version = null)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        var request = await db.TourDesignRequests.AsNoTracking().Include(r => r.Customer).SingleOrDefaultAsync(r => r.Id == id, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        Require(request.Status == CustomRequestStatus.Open, "Yêu cầu đã đóng.");
        var offer = await db.TourRequestOffers.SingleOrDefaultAsync(o => o.TourDesignRequestId == id && o.AgencyId == actor && o.Status == "active", ct)
            ?? throw new TourException(422, "Bấm \"Nhận\" yêu cầu trước khi gửi.");
        var store = ReadPlanStore(offer.PlanJson, offer.UpdatedAt, offer.SentAt is not null, offer.PricePerGuest);
        Require(store is { Versions.Count: > 0 }, "Hãy mở lộ trình, điền giá mỗi khách ở tab Bảng giá rồi lưu trước khi gửi.");
        var targetVersion = version ?? (store!.CurrentVersion > 0 ? store.CurrentVersion : store.Versions.Max(v => v.Version));
        var entry = store!.Versions.FirstOrDefault(v => v.Version == targetVersion)
            ?? throw new TourException(404, $"Không tìm thấy phiên bản v{targetVersion}.");

        await ValidateOfferVersionMembers(offer, targetVersion, ct);
        var hosts = await OfferCoHosts(offer, targetVersion, includeHistory: false, ct);
        var entryConfig = entry.Configuration;
        if (hosts.Length > 1)
        {
            entryConfig = await ApplyOfferCollaboration(offer, targetVersion, entryConfig, ct);
            var frameCount = entryConfig.PricingTiers?.Length ?? 0;
            Require(frameCount > 0 && entryConfig.AgencyPricing is { Length: >= 2 } ap &&
                    ap.All(p => p.Tiers.Length == frameCount),
                "Mỗi đối tác trong phiên bản cần nhập đầy đủ bảng giá chặng của mình trước khi gửi cho khách.");
        }

        var price = hosts.Length > 1
            ? PricePerGuest(entryConfig)
            : (entry.PricePerGuest ?? (offer.PricePerGuest is > 0 && store.Versions.Count == 1 ? offer.PricePerGuest : null));
        Require(price is > 0, $"Phiên bản v{targetVersion} chưa có giá mỗi khách. Hãy mở lộ trình, điền giá ở tab Bảng giá rồi lưu trước khi gửi.");
        var now = DateTime.UtcNow;
        var updatedVersions = store.Versions
            .Select(v => v.Version == targetVersion ? v with { Configuration = entryConfig, PricePerGuest = price } : v)
            .ToArray();
        var updatedStore = new OpenPlanStore(targetVersion, targetVersion, updatedVersions);
        offer.PlanJson = JsonSerializer.Serialize(updatedStore, Json);
        offer.PricePerGuest = price;
        var first = offer.SentAt is null;
        offer.SentAt ??= now; offer.QuotedAt = now; offer.UpdatedAt = now;
        var allianceNote = hosts.Length > 1 ? $" (Liên minh {hosts.Length} công ty)" : "";
        db.WorkflowNotifications.Add(new WorkflowNotification { UserId = request.CustomerId!, RequestId = id,
            Message = $"{await AgencyName(actor, ct)}{allianceNote} {(first ? "đã gửi" : "đã gửi lại")} lộ trình cho yêu cầu #{id} (bản {targetVersion}): {TourReviewService.Vnd(price!.Value)}/khách." });
        await db.SaveChangesAsync(ct);
        return await ToAgencySingleAsync(request, offer, actor, withPlan: true, ct);
    }

    private async Task<string> AgencyName(string actor, CancellationToken ct) =>
        await db.Users.Where(u => u.Id == actor).Select(u => u.BusinessProfile != null ? u.BusinessProfile.BusinessName : u.Name).SingleAsync(ct) ?? "Công ty lữ hành";

    /// <summary>Giá mỗi khách = giá người lớn ở tab Bảng giá (giá cơ bản nếu chưa có khung giá).</summary>
    public static decimal? PricePerGuest(TourConfiguration plan)
    {
        var adult = plan.PricingTiers?.Where(t => t.PricePerGuest > 0).OrderByDescending(t => t.PricePerGuest).FirstOrDefault()?.PricePerGuest;
        var price = plan.BasePrice > 0 ? plan.BasePrice : adult ?? 0;
        return price > 0 ? price : null;
    }

    private async Task<(TourDesignRequest Request, TourRequestOffer? Offer)> Visible(string actor, int id, CancellationToken ct)
    {
        var request = await db.TourDesignRequests.AsNoTracking().Include(r => r.Customer).SingleOrDefaultAsync(r => r.Id == id, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        var offer = await db.TourRequestOffers.AsNoTracking().SingleOrDefaultAsync(o => o.TourDesignRequestId == id && o.AgencyId == actor && o.Status != "skipped", ct);
        // Agency chưa nhận chỉ thấy yêu cầu khi còn mở.
        if (offer is null && request.Status != CustomRequestStatus.Open) throw new TourException(404, "Yêu cầu đã đóng.");
        return (request, offer);
    }

    private async Task<IReadOnlyList<OpenRequestDto>> ToAgencyListAsync(
        IReadOnlyList<TourDesignRequest> requests,
        IReadOnlyDictionary<int, TourRequestOffer> offers,
        string actor,
        bool withPlan,
        CancellationToken ct)
    {
        var offerIds = offers.Values.Select(o => o.Id).ToArray();
        var memberRows = offerIds.Length == 0
            ? []
            : await db.TourRequestOfferAgencies.AsNoTracking()
                .Where(a => offerIds.Contains(a.TourRequestOfferId) && !a.IsHost && a.Status != "excluded")
                .ToListAsync(ct);
        var byOffer = memberRows.GroupBy(a => a.TourRequestOfferId).ToDictionary(g => g.Key, g => g.ToArray());

        var result = new List<OpenRequestDto>(requests.Count);
        foreach (var r in requests)
        {
            var offer = offers.GetValueOrDefault(r.Id);
            var rows = offer is not null ? byOffer.GetValueOrDefault(offer.Id, []) : [];
            DesignCoHostDto[]? coHosts = null;
            if (offer is not null && rows.Length > 0)
            {
                var store = ReadPlanStore(offer.PlanJson, offer.UpdatedAt, offer.SentAt is not null, offer.PricePerGuest);
                var currentVer = store?.CurrentVersion > 0 ? store.CurrentVersion : (store?.Versions.Max(v => v.Version) ?? 1);
                coHosts = await OfferCoHosts(offer, currentVer, includeHistory: true, ct);
            }
            result.Add(ToAgency(r, offer, actor, withPlan, rows, coHosts));
        }
        return result;
    }

    private async Task<OpenRequestDto> ToAgencySingleAsync(TourDesignRequest r, TourRequestOffer? offer, string actor, bool withPlan, CancellationToken ct)
    {
        if (offer is null) return ToAgency(r, null, actor, withPlan);
        var rows = await db.TourRequestOfferAgencies.AsNoTracking()
            .Where(a => a.TourRequestOfferId == offer.Id && !a.IsHost && a.Status != "excluded")
            .ToArrayAsync(ct);
        DesignCoHostDto[]? coHosts = null;
        if (rows.Length > 0)
        {
            var store = ReadPlanStore(offer.PlanJson, offer.UpdatedAt, offer.SentAt is not null, offer.PricePerGuest);
            var currentVer = store?.CurrentVersion > 0 ? store.CurrentVersion : (store?.Versions.Max(v => v.Version) ?? 1);
            coHosts = await OfferCoHosts(offer, currentVer, includeHistory: true, ct);
        }
        return ToAgency(r, offer, actor, withPlan, rows, coHosts);
    }

    private static OpenRequestDto ToAgency(TourDesignRequest r, TourRequestOffer? offer, string actor, bool withPlan,
        TourRequestOfferAgency[]? offerMembers = null, DesignCoHostDto[]? coHosts = null)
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
            "skipped" => "new",
            _ when offer?.SentAt is not null => "sent",
            _ when offer is not null => "accepted",
            _ => "new",
        };
        var selected = state == "selected";
        var revealContact = state is "accepted" or "sent" or "selected";
        var store = offer is { PlanJson: not null }
            ? ReadPlanStore(offer.PlanJson, offer.UpdatedAt, offer.SentAt is not null, offer.PricePerGuest)
            : null;
        var countsByVersion = (offerMembers ?? []).GroupBy(m => m.VersionNumber).ToDictionary(g => g.Key, g => g.Count());
        var myVersions = store?.Versions
            .OrderByDescending(v => v.Version)
            .Select(v => new OpenPlanVersionDto(v.Version, v.PricePerGuest, v.UpdatedAt, store.SharedVersion == v.Version, countsByVersion.GetValueOrDefault(v.Version)))
            .ToArray();
        return new OpenRequestDto(r.Id, r.Destination, r.StartDate, r.EndDate, r.NumberOfGuests ?? 0, r.BudgetPerPerson,
            ReferencePrice(r), plan?.Name ?? r.Destination,
            (plan?.Timelines ?? []).OrderBy(d => d.DayNumber).Select(d => d.Title ?? $"Ngày {d.DayNumber}").ToArray(),
            r.SpecialRequirements, r.HotelRatingRequirement,
            r.DepartureProvinceCode is null ? null : VietnamProvinceCatalog.Find(r.DepartureProvinceCode)?.Name,
            r.CustomerId ?? "", revealContact ? r.ContactName : r.Customer?.Name ?? r.ContactName, r.BusinessName,
            TourService.SpecifyUtc(r.CreatedAt ?? DateTime.UnixEpoch), ExpiresAt(r), state,
            offer?.PricePerGuest, offer?.Note, TourService.SpecifyUtc(offer?.SentAt), withPlan ? plan : null,
            store?.CurrentVersion, store?.SharedVersion, myVersions,
            coHosts, (offerMembers?.Length ?? 0) > 0, offer?.Revision ?? 1,
            revealContact ? r.ContactPhone : null, revealContact ? r.ContactEmail : null);
    }

    private static TourConfiguration? PlanOf(TourDesignRequest r) =>
        r.SourceTourId is null && r.SourceSnapshotJson is { } json ? JsonSerializer.Deserialize<TourConfiguration>(json, Json) : null;
    private static decimal? ReferencePrice(TourDesignRequest r) => PlanOf(r)?.BasePrice is > 0 and var p ? p : null;

    // ------------------------------------------------------------ hết hạn

    /// <summary>Đóng các yêu cầu mở quá 7 ngày mà khách chưa chọn công ty. Gọi trước mỗi lần đọc nên không cần job riêng.</summary>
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
        var offerIds = offers.Select(o => o.Id).ToArray();
        if (offerIds.Length > 0)
        {
            var expiredPartners = await db.TourRequestOfferAgencies.AsNoTracking()
                .Include(a => a.TourRequestOffer)
                .Where(a => offerIds.Contains(a.TourRequestOfferId) && !a.IsHost && (a.Status == "accepted" || a.Status == "pending"))
                .Select(a => new { a.AgencyId, a.TourRequestOffer.TourDesignRequestId })
                .Distinct()
                .ToListAsync(ct);
            foreach (var item in expiredPartners)
                db.WorkflowNotifications.Add(new WorkflowNotification { UserId = item.AgencyId, RequestId = item.TourDesignRequestId,
                    Message = $"Yêu cầu mở #{item.TourDesignRequestId} đã hết hạn {OpenDays} ngày." });
        }
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { db.ChangeTracker.Clear(); return 0; }
        return due.Count;
    }

    /// <summary>Đảm bảo các yêu cầu mở đã chọn công ty (kể cả dữ liệu cũ trước khi sửa) đều có bản tour chia sẻ v1.</summary>
    public async Task EnsureSelectedOfferTours(IEnumerable<int> requestIds, CancellationToken ct)
    {
        var ids = requestIds.Distinct().ToArray();
        if (ids.Length == 0) return;
        var missing = await db.TourRequestOffers.AsNoTracking()
            .Where(o => ids.Contains(o.TourDesignRequestId) && o.Status == "selected" && o.PlanJson != null
                && o.TourDesignRequest.Status == CustomRequestStatus.InProgress
                && o.TourDesignRequest.AgencyId == o.AgencyId
                && !db.Tours.Any(t => t.DesignRequestId == o.TourDesignRequestId && t.Status != TourStatus.Deleted))
            .Select(o => new { o.Id, o.TourDesignRequestId, o.AgencyId, o.PlanJson, o.UpdatedAt, o.SentAt, o.PricePerGuest, SharedAt = o.TourDesignRequest.RespondedAt ?? o.SentAt ?? DateTime.UtcNow })
            .ToListAsync(ct);
        foreach (var item in missing)
        {
            if (ResolveConfiguration(item.PlanJson, preferShared: true) is not { } plan) continue;
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            if (!await db.Tours.AnyAsync(t => t.DesignRequestId == item.TourDesignRequestId && t.Status != TourStatus.Deleted, ct))
            {
                var store = ReadPlanStore(item.PlanJson, item.UpdatedAt, item.SentAt is not null, item.PricePerGuest);
                var chosenVersion = store?.SharedVersion ?? store?.CurrentVersion ?? 1;
                var offerPartners = await db.TourRequestOfferAgencies.AsNoTracking()
                    .Where(a => a.TourRequestOfferId == item.Id && a.VersionNumber == chosenVersion && !a.IsHost && a.Status == "accepted")
                    .ToListAsync(ct);
                foreach (var partner in offerPartners.Where(p => p.AgencyId != item.AgencyId))
                {
                    if (!await db.TourDesignRequestAgencies.AnyAsync(a => a.TourDesignRequestId == item.TourDesignRequestId && a.AgencyId == partner.AgencyId, ct))
                    {
                        db.TourDesignRequestAgencies.Add(new TourDesignRequestAgency
                        {
                            TourDesignRequestId = item.TourDesignRequestId,
                            AgencyId = partner.AgencyId,
                            IsHost = false,
                            Status = "accepted",
                            StageArea = partner.StageArea,
                            SuggestedBudget = partner.SuggestedBudget,
                            CommunicationNotes = partner.CommunicationNotes,
                            AssignedAt = partner.AssignedAt,
                            RespondedAt = partner.RespondedAt ?? DateTime.UtcNow
                        });
                    }
                }
                await db.SaveChangesAsync(ct);
                await tours.CreateSharedFromOpenOffer(item.AgencyId, item.TourDesignRequestId, plan, DateTime.SpecifyKind(item.SharedAt, DateTimeKind.Utc), ct);
                await tx.CommitAsync(ct);
            }
        }
    }
}
