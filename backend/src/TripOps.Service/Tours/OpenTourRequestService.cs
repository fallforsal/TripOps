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
public sealed class OpenTourRequestService(TripOpsDbContext db, AccountService accounts, TourService tours,
    AgencyDiscoveryService discovery, CloudinaryStorage storage)
{
    public const int OpenDays = 7;
    public const string ExpiredReason = "Hết 7 ngày mà chưa chọn công ty lữ hành nào.";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static void Require(bool ok, string message) { if (!ok) throw new TourException(422, message); }
    public static DateTime ExpiresAt(TourDesignRequest r) => TourService.SpecifyUtc(r.CreatedAt ?? DateTime.UtcNow).AddDays(OpenDays);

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
                extra.Add($"Đi {days} ngày thì thấp nhất khoảng {TourReviewService.Vnd(fit.Breakdown.Total)}/khách; bạn có thể tăng ngân sách hoặc bớt ngày");
            var candidate = Dto(fit.Plan, request.GroupSize, request.BudgetPerPerson, stars, price, notes.Concat(extra));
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
            HotelRatingRequirement = $"{stars} sao", SpecialRequirements = OpenNote(input.AdditionalInfo, priced),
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

    /// <summary>Ghi chú cho Agency: mong muốn của khách + tiêu chuẩn và giá tham khảo hệ thống đã tính.</summary>
    private static string OpenNote(string? note, CustomerPlanDto p)
    {
        var b = p.Breakdown;
        var lines = new List<string>();
        if (!string.IsNullOrWhiteSpace(note)) lines.Add(note.Trim());
        lines.Add($"Tiêu chuẩn: khách sạn {p.HotelStars} sao, {CustomerPlanRates.GuestsPerRoom} khách/phòng; {b.MealCount} bữa chính ~{TourReviewService.Vnd(b.MealPerPerson)}/người; {b.Vehicle}.");
        lines.Add($"Giá tổng dự kiến (hệ thống tính): {TourReviewService.Vnd(b.Total)}/khách.");
        var text = string.Join("\n", lines);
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
        var rows = offers.Select(o =>
        {
            var e = evidence.GetValueOrDefault(o.AgencyId);
            var user = names.GetValueOrDefault(o.AgencyId);
            var logo = e?.LogoUrl ?? user?.BusinessProfile?.LogoUrl;
            var sent = o.SentAt is not null && o.PlanJson is not null;
            var plan = sent ? DesignRequestService.CustomerConfiguration(JsonSerializer.Deserialize<TourConfiguration>(o.PlanJson!, Json)!) : null;
            return new OpenOfferDto(o.Id, o.AgencyId, e?.Name ?? user?.BusinessProfile?.BusinessName ?? user?.Name ?? "Công ty lữ hành",
                logo is null ? null : storage.DeliveryUrl(logo), e?.Evidence.RatingAverage, e?.Evidence.ReviewCount ?? 0,
                e?.Evidence.PublishedTourCount ?? 0, e?.Evidence.CompletedTrips ?? 0,
                sent ? o.PricePerGuest : null, o.Note, TourService.SpecifyUtc(o.SentAt), o.Status, sent, plan);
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
        offer.Status = "selected"; offer.UpdatedAt = now;
        db.TourDesignRequestAgencies.Add(new TourDesignRequestAgency { TourDesignRequestId = id, AgencyId = agency.Id, IsHost = true,
            Status = "accepted", RespondedAt = now, SuggestedBudget = offer.PricePerGuest, CommunicationNotes = offer.Note });
        var others = await db.TourRequestOffers.Where(o => o.TourDesignRequestId == id && o.Id != offer.Id && o.Status == "active").ToListAsync(ct);
        foreach (var other in others)
        {
            other.Status = "declined"; other.UpdatedAt = now;
            db.WorkflowNotifications.Add(new WorkflowNotification { UserId = other.AgencyId, RequestId = id,
                Message = $"Khách đã chọn công ty khác cho yêu cầu mở #{id} ({request.Destination}). Cảm ơn bạn đã gửi lộ trình." });
        }
        db.WorkflowNotifications.Add(new WorkflowNotification { UserId = agency.Id, RequestId = id,
            Message = $"Khách đã chọn công ty bạn cho yêu cầu #{id} ({request.Destination}). Lộ trình bạn đã gửi là bản gốc để hoàn thiện tour trong mục Thiết kế tour theo yêu cầu." });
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
        var mine = db.TourRequestOffers.Where(o => o.AgencyId == actor && o.Status != "skipped").Select(o => o.TourDesignRequestId);
        var skipped = db.TourRequestOffers.Where(o => o.AgencyId == actor && o.Status == "skipped").Select(o => o.TourDesignRequestId);
        // Yêu cầu đã "Bỏ qua" không hiện nữa.
        var requests = await db.TourDesignRequests.AsNoTracking().Include(r => r.Customer)
            .Where(r => !skipped.Contains(r.Id) && (r.Status == CustomRequestStatus.Open || mine.Contains(r.Id) && r.CreatedAt >= since))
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

    /// <summary>Agency bấm "Nhận": có bản lộ trình riêng lấy lộ trình AI của khách làm gốc, và chat được với khách.</summary>
    public async Task<OpenRequestDto> Accept(string actor, int id, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        var request = await db.TourDesignRequests.AsNoTracking().Include(r => r.Customer).SingleOrDefaultAsync(r => r.Id == id, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        var offer = await db.TourRequestOffers.SingleOrDefaultAsync(o => o.TourDesignRequestId == id && o.AgencyId == actor, ct);
        if (offer is { Status: not "skipped" }) return ToAgency(request, offer, actor, true);
        Require(request.Status == CustomRequestStatus.Open, "Yêu cầu đã đóng.");
        if (offer is null) { offer = new TourRequestOffer { TourDesignRequestId = id, AgencyId = actor }; db.TourRequestOffers.Add(offer); }
        offer.Status = "active"; offer.UpdatedAt = DateTime.UtcNow;
        offer.PlanJson ??= request.SourceSnapshotJson;
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException)
        {
            // Bấm hai lần cùng lúc: dòng đã có, dùng lại.
            db.ChangeTracker.Clear();
            offer = await db.TourRequestOffers.AsNoTracking().SingleAsync(o => o.TourDesignRequestId == id && o.AgencyId == actor, ct);
        }
        return ToAgency(request, offer, actor, true);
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
    public async Task<TourConfiguration?> AgencyPlan(string actor, int id, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        var (request, offer) = await Visible(actor, id, ct);
        var json = offer is { Status: "active" or "selected" or "declined", PlanJson: not null } ? offer.PlanJson : request.SourceSnapshotJson;
        return json is null ? null : JsonSerializer.Deserialize<TourConfiguration>(json, Json);
    }

    /// <summary>Agency lưu bản lộ trình của mình (giờ, điểm tham quan, khách sạn, nhà hàng, giá ở tab Bảng giá).</summary>
    public async Task<OpenRequestDto> SavePlan(string actor, int id, OpenPlanInput input, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        var request = await db.TourDesignRequests.AsNoTracking().Include(r => r.Customer).SingleOrDefaultAsync(r => r.Id == id, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        Require(request.Status == CustomRequestStatus.Open, "Yêu cầu đã đóng, không sửa lộ trình được nữa.");
        var offer = await db.TourRequestOffers.SingleOrDefaultAsync(o => o.TourDesignRequestId == id && o.AgencyId == actor && o.Status == "active", ct)
            ?? throw new TourException(422, "Bấm \"Nhận\" yêu cầu trước khi chỉnh lộ trình.");
        var plan = input.Configuration with { CoHosts = null, AgencyPricing = null, MaxGuests = input.Configuration.MaxGuests ?? request.NumberOfGuests };
        await tours.ValidateAgencyPlan(actor, plan, ct);
        offer.PlanJson = JsonSerializer.Serialize(plan, Json);
        offer.PricePerGuest = PricePerGuest(plan);
        offer.UpdatedAt = DateTime.UtcNow;
        if (offer.SentAt is not null)
        {
            offer.QuotedAt = DateTime.UtcNow;
            db.WorkflowNotifications.Add(new WorkflowNotification { UserId = request.CustomerId!, RequestId = id,
                Message = $"{await AgencyName(actor, ct)} đã cập nhật lộ trình cho yêu cầu #{id}: {TourReviewService.Vnd(offer.PricePerGuest ?? 0)}/khách." });
        }
        await db.SaveChangesAsync(ct);
        return ToAgency(request, offer, actor, true);
    }

    /// <summary>Gửi bản lộ trình và giá mỗi khách cho khách xem. Sau khi gửi, mỗi lần lưu khách thấy ngay bản mới.</summary>
    public async Task<OpenRequestDto> Send(string actor, int id, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        var request = await db.TourDesignRequests.AsNoTracking().Include(r => r.Customer).SingleOrDefaultAsync(r => r.Id == id, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        Require(request.Status == CustomRequestStatus.Open, "Yêu cầu đã đóng.");
        var offer = await db.TourRequestOffers.SingleOrDefaultAsync(o => o.TourDesignRequestId == id && o.AgencyId == actor && o.Status == "active", ct)
            ?? throw new TourException(422, "Bấm \"Nhận\" yêu cầu trước khi gửi.");
        Require(offer.PlanJson is not null && offer.PricePerGuest is > 0, "Hãy mở lộ trình, điền giá mỗi khách ở tab Bảng giá rồi lưu trước khi gửi.");
        var first = offer.SentAt is null;
        offer.SentAt ??= DateTime.UtcNow; offer.QuotedAt = DateTime.UtcNow; offer.UpdatedAt = DateTime.UtcNow;
        db.WorkflowNotifications.Add(new WorkflowNotification { UserId = request.CustomerId!, RequestId = id,
            Message = $"{await AgencyName(actor, ct)} {(first ? "đã gửi" : "đã gửi lại")} lộ trình cho yêu cầu #{id}: {TourReviewService.Vnd(offer.PricePerGuest ?? 0)}/khách." });
        await db.SaveChangesAsync(ct);
        return ToAgency(request, offer, actor, true);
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
            "skipped" => "new",
            _ when offer?.SentAt is not null => "sent",
            _ when offer is not null => "accepted",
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
            offer?.PricePerGuest, offer?.Note, TourService.SpecifyUtc(offer?.SentAt), withPlan ? plan : null);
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
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { db.ChangeTracker.Clear(); return 0; }
        return due.Count;
    }
}
