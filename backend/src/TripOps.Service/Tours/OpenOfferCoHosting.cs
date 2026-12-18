using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TripOps.Data.Entities;
using TripOps.Data.Enums;

namespace TripOps.Service.Tours;

public sealed partial class OpenTourRequestService
{
    private static TourException OfferConflict() => new(409, "Phương án vừa được cập nhật. Vui lòng tải lại trước khi lưu.");

    private static void ExpectedRevision(TourRequestOffer offer, int revision)
    {
        if (offer.Revision != revision) throw OfferConflict();
    }

    private async Task<IReadOnlyList<TourRequestOfferAgency>> LoadOfferMembers(int offerId, int versionNumber, CancellationToken ct) =>
        await db.TourRequestOfferAgencies.AsNoTracking()
            .Where(a => a.TourRequestOfferId == offerId && a.VersionNumber == versionNumber)
            .OrderBy(a => a.Id)
            .ToListAsync(ct);

    private async Task<DesignCoHostDto[]> OfferCoHosts(TourRequestOffer offer, int versionNumber, bool includeHistory, CancellationToken ct)
    {
        var rows = (await LoadOfferMembers(offer.Id, versionNumber, ct))
            .Where(a => !a.IsHost && a.AgencyId != offer.AgencyId)
            .ToList();
        var ids = rows.Select(a => a.AgencyId).Prepend(offer.AgencyId).Distinct().ToArray();
        var agencies = await db.Users.AsNoTracking().Include(u => u.BusinessProfile)
            .Where(u => ids.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, ct);

        var list = new List<DesignCoHostDto>();
        if (agencies.TryGetValue(offer.AgencyId, out var leadUser))
        {
            list.Add(new DesignCoHostDto(
                offer.AgencyId,
                leadUser.BusinessProfile?.BusinessName ?? leadUser.Name ?? "Agency",
                "lead",
                "accepted",
                [],
                AssignedSegments: null,
                EstimatedBudgetPerGuest: null,
                CompanyPhone: leadUser.Phone,
                CompanyEmail: leadUser.Email,
                Version: versionNumber,
                CompanyLogo: leadUser.BusinessProfile?.LogoUrl ?? leadUser.Avatar));
        }

        foreach (var row in rows.Where(a => includeHistory || a.Status != "excluded"))
        {
            if (!agencies.TryGetValue(row.AgencyId, out var user)) continue;
            var status = row.Status == "excluded" ? "removed" : row.Status;
            list.Add(new DesignCoHostDto(
                row.AgencyId,
                user.BusinessProfile?.BusinessName ?? user.Name ?? "Agency",
                "partner",
                status,
                [],
                row.StageArea,
                row.SuggestedBudget,
                Notes: row.Status is "rejected" or "excluded" ? null : row.CommunicationNotes,
                RejectionReason: row.Status is "rejected" or "excluded" ? row.CommunicationNotes : null,
                InvitedAt: TourService.SpecifyUtc(row.AssignedAt),
                RespondedAt: TourService.SpecifyUtc(row.RespondedAt),
                CompanyPhone: user.Phone,
                CompanyEmail: user.Email,
                Version: versionNumber,
                CompanyLogo: user.BusinessProfile?.LogoUrl ?? user.Avatar));
        }

        return list.ToArray();
    }

    private async Task<TourConfiguration> ApplyOfferCollaboration(TourRequestOffer offer, int versionNumber, TourConfiguration config, CancellationToken ct)
    {
        var hosts = await OfferCoHosts(offer, versionNumber, includeHistory: false, ct);
        var members = hosts.Where(h => h.Status is "accepted" or "pending").ToArray();
        foreach (var owner in (config.CoHosts ?? []).Select(h => h.CompanyId)
            .Concat((config.AgencyPricing ?? []).Select(p => p.AgencyId))
            .Distinct()
            .Where(id => id != offer.AgencyId && members.All(m => m.CompanyId != id)))
        {
            config = TourService.WithoutCoHost(config, owner);
        }

        var seededTiers = config.PricingTiers is { Length: > 0 }
            ? config.PricingTiers
            : config.BasePrice > 0
                ? [new PricingTierInput("Người lớn (từ 12 tuổi)", 12, 120, config.BasePrice, 0)]
                : [];
        var existing = config.AgencyPricing ?? [new AgencyPricingInput(offer.AgencyId, seededTiers)];
        var pricing = existing.Where(p => members.Any(h => h.CompanyId == p.AgencyId)).ToList();
        foreach (var member in members.Where(h => pricing.All(p => p.AgencyId != h.CompanyId)))
            pricing.Add(new AgencyPricingInput(member.CompanyId, []));

        return TourService.WithTotalPricing(
            TourService.EnsureOwnership(config, offer.AgencyId) with { CoHosts = members, AgencyPricing = pricing.ToArray() },
            offer.AgencyId);
    }

    private async Task<TourRequestOffer> ResolveOfferForCollaboration(string actor, int requestId, int? offerId, int? version, bool leadOnly, CancellationToken ct)
    {
        if (offerId.HasValue)
        {
            var specific = await db.TourRequestOffers.SingleOrDefaultAsync(o => o.Id == offerId.Value && o.TourDesignRequestId == requestId, ct)
                ?? throw new TourException(404, "Không tìm thấy báo giá yêu cầu mở.");
            if (leadOnly)
                Require(specific.AgencyId == actor, "Chỉ Agency chủ trì mới có quyền thao tác này.");
            else if (specific.AgencyId != actor)
            {
                var hasRow = await db.TourRequestOfferAgencies.AnyAsync(a =>
                    a.TourRequestOfferId == specific.Id && a.AgencyId == actor && !a.IsHost &&
                    (!version.HasValue || a.VersionNumber == version.Value), ct);
                if (!hasRow) throw new TourException(404, "Không tìm thấy lời mời đồng tổ chức.");
            }
            return specific;
        }

        if (leadOnly)
        {
            return await db.TourRequestOffers.SingleOrDefaultAsync(o => o.TourDesignRequestId == requestId && o.AgencyId == actor && o.Status != "skipped", ct)
                ?? throw new TourException(422, "Bấm \"Nhận\" yêu cầu trước khi mời đối tác.");
        }

        var ownLead = await db.TourRequestOffers.SingleOrDefaultAsync(o => o.TourDesignRequestId == requestId && o.AgencyId == actor && o.Status != "skipped", ct);
        if (ownLead is not null) return ownLead;

        var matchedOfferIds = await db.TourRequestOfferAgencies.AsNoTracking()
            .Where(a => a.TourRequestOffer.TourDesignRequestId == requestId && a.AgencyId == actor && !a.IsHost &&
                        (!version.HasValue || a.VersionNumber == version.Value))
            .Select(a => a.TourRequestOfferId)
            .Distinct()
            .ToListAsync(ct);

        if (matchedOfferIds.Count == 0)
            throw new TourException(404, "Không tìm thấy lời mời đồng tổ chức trong yêu cầu mở này.");
        Require(matchedOfferIds.Count == 1, "Có nhiều hơn một lời mời trong yêu cầu này, vui lòng chọn đúng mã báo giá (offerId).");
        return await db.TourRequestOffers.SingleAsync(o => o.Id == matchedOfferIds[0], ct);
    }

    public async Task<DesignCoHostDto[]> GetOfferCoHosts(string actor, int requestId, int? offerId, int? version, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        var offer = await ResolveOfferForCollaboration(actor, requestId, offerId, version, leadOnly: false, ct);
        var store = ReadPlanStore(offer.PlanJson, offer.UpdatedAt, offer.SentAt is not null, offer.PricePerGuest);
        Require(store is { Versions.Count: > 0 }, "Chưa có phiên bản lộ trình.");
        var targetVersion = version ?? (store!.CurrentVersion > 0 ? store.CurrentVersion : store.Versions.Max(v => v.Version));
        Require(store!.Versions.Any(v => v.Version == targetVersion), $"Không tìm thấy phiên bản v{targetVersion}.");

        var hosts = await OfferCoHosts(offer, targetVersion, includeHistory: true, ct);
        if (actor == offer.AgencyId || hosts.Any(h => h.CompanyId == actor && h.Status == "accepted"))
            return hosts;
        if (!hosts.Any(h => h.CompanyId == actor))
            throw new TourException(404, "Bạn chưa được mời vào phiên bản này.");
        return hosts.Where(h => h.Role == "lead" || h.CompanyId == actor).ToArray();
    }

    public async Task<DesignCoHostDto[]> InviteOfferCoHost(string actor, int requestId, InviteDesignCoHost input, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        TourService.ValidateObject(input);
        await ExpireDue(ct);
        await using var tx = await db.Database.BeginTransactionAsync(ct);

        var request = await db.TourDesignRequests.AsNoTracking().SingleOrDefaultAsync(r => r.Id == requestId, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        Require(request.Status == CustomRequestStatus.Open, "Yêu cầu mở đã đóng hoặc đã chọn công ty.");

        var offer = await ResolveOfferForCollaboration(actor, requestId, offerId: null, version: null, leadOnly: true, ct);
        Require(offer.Status == "active", "Trạng thái báo giá hiện không cho phép mời đối tác.");
        Require(input.AgencyId != actor, "Hãy chọn Agency đối tác khác.");
        Require(await db.Users.AnyAsync(u => u.Id == input.AgencyId && u.Role == UserRole.TravelAgency && u.Status == UserStatus.Active &&
            u.BusinessProfile != null && u.BusinessProfile.Status == BusinessProfileStatus.Approved, ct),
            "Đối tác chưa được phê duyệt hoặc ngừng hoạt động.");

        var store = ReadPlanStore(offer.PlanJson, offer.UpdatedAt, offer.SentAt is not null, offer.PricePerGuest);
        Require(store is { Versions.Count: > 0 }, "Chưa có phiên bản lộ trình.");
        var targetVersion = input.Version ?? (store!.CurrentVersion > 0 ? store.CurrentVersion : store.Versions.Max(v => v.Version));
        var entry = store!.Versions.FirstOrDefault(v => v.Version == targetVersion)
            ?? throw new TourException(404, $"Không tìm thấy phiên bản v{targetVersion}.");

        var existing = await db.TourRequestOfferAgencies.SingleOrDefaultAsync(a =>
            a.TourRequestOfferId == offer.Id && a.VersionNumber == targetVersion && a.AgencyId == input.AgencyId, ct);
        Require(existing is null || existing.Status is "rejected" or "excluded",
            "Đối tác đã tham gia hoặc đang có lời mời trong phiên bản này.");

        var now = DateTime.UtcNow;
        if (existing is null)
        {
            existing = new TourRequestOfferAgency
            {
                TourRequestOfferId = offer.Id,
                VersionNumber = targetVersion,
                AgencyId = input.AgencyId,
                IsHost = false,
            };
            db.TourRequestOfferAgencies.Add(existing);
        }
        existing.Status = "pending";
        existing.StageArea = input.Segment?.Trim() ?? string.Empty;
        existing.SuggestedBudget = input.Budget;
        existing.CommunicationNotes = input.Notes?.Trim();
        existing.AssignedAt = now;
        existing.RespondedAt = null;
        await db.SaveChangesAsync(ct);

        var updatedConfig = await ApplyOfferCollaboration(offer, targetVersion, entry.Configuration, ct);
        var updatedVersions = store.Versions
            .Select(v => v.Version == targetVersion ? v with { Configuration = updatedConfig, PricePerGuest = PricePerGuest(updatedConfig), UpdatedAt = now } : v)
            .ToArray();
        var nextStore = store with { Versions = updatedVersions };
        offer.PlanJson = JsonSerializer.Serialize(nextStore, Json);
        offer.Revision++;
        offer.UpdatedAt = now;

        db.WorkflowNotifications.Add(new WorkflowNotification
        {
            UserId = input.AgencyId,
            RequestId = requestId,
            Message = $"Có lời mời đồng tổ chức yêu cầu mở #{requestId}, phiên bản v{targetVersion}"
        });
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { throw OfferConflict(); }
        await tx.CommitAsync(ct);
        return await OfferCoHosts(offer, targetVersion, includeHistory: true, ct);
    }

    public async Task DecideOfferCoHost(string actor, int requestId, int? offerId, DesignCoHostDecision input, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        TourService.ValidateObject(input);
        await ExpireDue(ct);
        await using var tx = await db.Database.BeginTransactionAsync(ct);

        var request = await db.TourDesignRequests.AsNoTracking().SingleOrDefaultAsync(r => r.Id == requestId, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        Require(request.Status == CustomRequestStatus.Open, "Yêu cầu mở đã đóng hoặc đã chọn công ty.");

        var offer = await ResolveOfferForCollaboration(actor, requestId, offerId, input.Version, leadOnly: false, ct);
        Require(offer.AgencyId != actor, "Agency chủ trì không phản hồi lời mời của chính mình.");
        Require(offer.Status == "active", "Báo giá của Agency chủ trì không còn mở.");

        var store = ReadPlanStore(offer.PlanJson, offer.UpdatedAt, offer.SentAt is not null, offer.PricePerGuest)
            ?? throw new TourException(404, "Không tìm thấy phương án báo giá.");
        var targetVersion = input.Version ?? (await db.TourRequestOfferAgencies
            .Where(a => a.TourRequestOfferId == offer.Id && a.AgencyId == actor && !a.IsHost && a.Status == "pending")
            .OrderByDescending(a => a.VersionNumber)
            .Select(a => (int?)a.VersionNumber)
            .FirstOrDefaultAsync(ct) ?? store.CurrentVersion);

        var row = await db.TourRequestOfferAgencies.SingleOrDefaultAsync(a =>
            a.TourRequestOfferId == offer.Id && a.VersionNumber == targetVersion && a.AgencyId == actor && !a.IsHost, ct)
            ?? throw new TourException(404, "Không có lời mời.");
        Require(row.Status == "pending", "Lời mời đã được phản hồi hoặc bị gỡ.");
        Require(input.Action != "reject" || !string.IsNullOrWhiteSpace(input.Reason), "Hãy nhập lý do từ chối.");

        var now = DateTime.UtcNow;
        var nextStatus = input.Action == "accept" ? "accepted" : "rejected";
        row.Status = nextStatus;
        row.RespondedAt = now;
        if (nextStatus == "rejected") row.CommunicationNotes = input.Reason!.Trim();
        await db.SaveChangesAsync(ct);

        var entry = store.Versions.FirstOrDefault(v => v.Version == targetVersion);
        if (entry is not null)
        {
            var updatedConfig = await ApplyOfferCollaboration(offer, targetVersion, entry.Configuration, ct);
            var updatedVersions = store.Versions
                .Select(v => v.Version == targetVersion ? v with { Configuration = updatedConfig, PricePerGuest = PricePerGuest(updatedConfig), UpdatedAt = now } : v)
                .ToArray();
            offer.PlanJson = JsonSerializer.Serialize(store with { Versions = updatedVersions }, Json);
        }
        offer.Revision++;
        offer.UpdatedAt = now;

        db.WorkflowNotifications.Add(new WorkflowNotification
        {
            UserId = offer.AgencyId,
            RequestId = requestId,
            Message = $"Đối tác đã {(nextStatus == "accepted" ? "chấp nhận" : "từ chối")} lời mời đồng tổ chức trong yêu cầu mở #{requestId}, phiên bản v{targetVersion}"
        });
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { throw OfferConflict(); }
        await tx.CommitAsync(ct);
    }

    public async Task RemoveOfferCoHost(string actor, int requestId, string partnerId, int? version, string? reason, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        await using var tx = await db.Database.BeginTransactionAsync(ct);

        var request = await db.TourDesignRequests.AsNoTracking().SingleOrDefaultAsync(r => r.Id == requestId, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        Require(request.Status == CustomRequestStatus.Open, "Yêu cầu mở đã đóng hoặc đã chọn công ty.");

        var offer = await ResolveOfferForCollaboration(actor, requestId, offerId: null, version: null, leadOnly: true, ct);
        Require(offer.Status == "active", "Trạng thái báo giá hiện không cho phép gỡ đối tác.");
        Require(partnerId != offer.AgencyId, "Không thể gỡ Agency chủ trì.");
        Require(reason is null || !string.IsNullOrWhiteSpace(reason) && reason.Trim().Length <= 2000,
            "Hãy nhập lý do gỡ đối tác (tối đa 2000 ký tự).");

        var store = ReadPlanStore(offer.PlanJson, offer.UpdatedAt, offer.SentAt is not null, offer.PricePerGuest)
            ?? throw new TourException(404, "Không tìm thấy phương án báo giá.");
        var targetVersion = version ?? throw new TourException(422, "Hãy chọn phiên bản cần gỡ đối tác.");
        var entry = store.Versions.FirstOrDefault(v => v.Version == targetVersion)
            ?? throw new TourException(404, $"Không tìm thấy phiên bản v{targetVersion}.");

        var row = await db.TourRequestOfferAgencies.SingleOrDefaultAsync(a =>
            a.TourRequestOfferId == offer.Id && a.VersionNumber == targetVersion && a.AgencyId == partnerId && !a.IsHost, ct)
            ?? throw new TourException(404, "Đối tác không có trong phiên bản này.");
        Require(row.Status != "excluded", "Đối tác đã bị gỡ khỏi phiên bản này.");

        var now = DateTime.UtcNow;
        var cleanReason = string.IsNullOrWhiteSpace(reason) ? "Thay đổi đối tác trong phiên bản báo giá" : reason.Trim();
        row.Status = "excluded";
        row.RespondedAt = now;
        row.CommunicationNotes = cleanReason;
        await db.SaveChangesAsync(ct);

        var stripped = TourService.WithoutCoHost(entry.Configuration, partnerId);
        var hasRemainingPartners = await db.TourRequestOfferAgencies.AnyAsync(a =>
            a.TourRequestOfferId == offer.Id && a.VersionNumber == targetVersion && !a.IsHost && a.Status != "excluded" && a.Status != "rejected", ct);
        var updatedConfig = hasRemainingPartners
            ? await ApplyOfferCollaboration(offer, targetVersion, stripped, ct)
            : stripped with { CoHosts = null, AgencyPricing = null };
        var updatedPrice = PricePerGuest(updatedConfig);
        var updatedVersions = store.Versions
            .Select(v => v.Version == targetVersion ? v with { Configuration = updatedConfig, PricePerGuest = updatedPrice, UpdatedAt = now } : v)
            .ToArray();

        var nextShared = store.SharedVersion == targetVersion ? null : store.SharedVersion;
        if (store.SharedVersion == targetVersion)
        {
            offer.SentAt = null;
            offer.PricePerGuest = updatedPrice;
        }
        offer.PlanJson = JsonSerializer.Serialize(store with { SharedVersion = nextShared, Versions = updatedVersions }, Json);
        offer.Revision++;
        offer.UpdatedAt = now;

        db.WorkflowNotifications.Add(new WorkflowNotification
        {
            UserId = partnerId,
            RequestId = requestId,
            Message = $"Agency chủ trì đã gỡ bạn khỏi phiên bản v{targetVersion} của yêu cầu mở #{requestId}. Lý do: {cleanReason}. Nội dung và bảng giá của bạn trong phiên bản này đã được gỡ."
        });
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { throw OfferConflict(); }
        await tx.CommitAsync(ct);
    }

    public async Task<TourDto> WorkingOffer(string actor, int requestId, int? offerId, int? version, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);
        var offer = await ResolveOfferForCollaboration(actor, requestId, offerId, version, leadOnly: false, ct);
        var request = await db.TourDesignRequests.AsNoTracking().SingleAsync(r => r.Id == requestId, ct);
        var store = ReadPlanStore(offer.PlanJson, offer.UpdatedAt, offer.SentAt is not null, offer.PricePerGuest)
            ?? throw new TourException(404, "Chưa có phương án báo giá.");
        var targetVersion = version ?? (store.CurrentVersion > 0 ? store.CurrentVersion : store.Versions.Max(v => v.Version));
        var entry = store.Versions.FirstOrDefault(v => v.Version == targetVersion)
            ?? throw new TourException(404, $"Không tìm thấy phiên bản v{targetVersion}.");

        if (actor != offer.AgencyId)
        {
            var allowed = await db.TourRequestOfferAgencies.AnyAsync(a =>
                a.TourRequestOfferId == offer.Id && a.VersionNumber == targetVersion && a.AgencyId == actor && a.Status == "accepted", ct);
            Require(allowed, "Bạn chưa chấp nhận tham gia phiên bản này.");
        }

        var config = await ApplyOfferCollaboration(offer, targetVersion, entry.Configuration, ct);
        return new TourDto(
            offer.Id,
            offer.AgencyId,
            null,
            "draft",
            "hidden",
            true,
            true,
            targetVersion,
            config,
            TourService.SpecifyUtc(offer.CreatedAt),
            TourService.SpecifyUtc(entry.UpdatedAt),
            requestId,
            store.SharedVersion,
            offer.Revision,
            false);
    }

    public async Task<TourDto> SaveOfferSegment(string actor, int requestId, int? offerId, DesignSegmentInput input, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        TourService.ValidateObject(input);
        await ExpireDue(ct);
        await using var tx = await db.Database.BeginTransactionAsync(ct);

        var request = await db.TourDesignRequests.AsNoTracking().Include(r => r.Customer).SingleOrDefaultAsync(r => r.Id == requestId, ct)
            ?? throw new TourException(404, "Không tìm thấy yêu cầu.");
        Require(request.Status == CustomRequestStatus.Open, "Yêu cầu mở đã đóng hoặc đã chọn công ty.");

        var offer = await ResolveOfferForCollaboration(actor, requestId, offerId, input.Version, leadOnly: false, ct);
        Require(offer.AgencyId != actor, "Agency chủ trì hãy dùng Lưu lộ trình.");
        Require(offer.Status == "active", "Báo giá của Agency chủ trì không còn mở.");
        ExpectedRevision(offer, input.Revision);

        var store = ReadPlanStore(offer.PlanJson, offer.UpdatedAt, offer.SentAt is not null, offer.PricePerGuest)
            ?? throw new TourException(404, "Chưa có phương án báo giá.");
        var targetVersion = input.Version ?? (store.CurrentVersion > 0 ? store.CurrentVersion : store.Versions.Max(v => v.Version));
        var entry = store.Versions.FirstOrDefault(v => v.Version == targetVersion)
            ?? throw new TourException(404, $"Không tìm thấy phiên bản v{targetVersion}.");

        var allowed = await db.TourRequestOfferAgencies.AnyAsync(a =>
            a.TourRequestOfferId == offer.Id && a.VersionNumber == targetVersion && a.AgencyId == actor && a.Status == "accepted", ct);
        Require(allowed, "Bạn chưa tham gia phiên bản này.");

        var current = await ApplyOfferCollaboration(offer, targetVersion, entry.Configuration, ct);
        var incoming = current with
        {
            Timelines = input.Timelines,
            PricingTiers = input.PricingTiers,
            OwnedHighlights = input.OwnedHighlights ?? current.OwnedHighlights,
            OwnedInclusions = input.OwnedInclusions ?? current.OwnedInclusions,
            OwnedExclusions = input.OwnedExclusions ?? current.OwnedExclusions,
            OwnedCancellationPolicy = input.OwnedCancellationPolicy ?? current.OwnedCancellationPolicy,
            OwnedImages = input.OwnedImages ?? current.OwnedImages,
        };

        var merged = await ApplyOfferCollaboration(offer, targetVersion, TourService.MergeDesign(current, incoming, actor, offer.AgencyId), ct);
        var acceptedPartnerIds = (merged.CoHosts ?? []).Where(h => h.Status == "accepted").Select(h => h.CompanyId).ToArray();
        await tours.ValidateAgencyPlan(offer.AgencyId, merged, ct, complete: false, partnerIds: acceptedPartnerIds);

        var now = DateTime.UtcNow;
        var price = PricePerGuest(merged);
        var updatedVersions = store.Versions
            .Select(v => v.Version == targetVersion ? v with { Configuration = merged, PricePerGuest = price, UpdatedAt = now } : v)
            .ToArray();
        var nextStore = store with { Versions = updatedVersions };
        offer.PlanJson = JsonSerializer.Serialize(nextStore, Json);
        offer.Revision++;
        offer.UpdatedAt = now;
        if (offer.SentAt is not null && nextStore.SharedVersion == targetVersion && price is > 0)
        {
            offer.PricePerGuest = price;
            offer.QuotedAt = now;
        }

        var partnerName = await AgencyName(actor, ct);
        db.WorkflowNotifications.Add(new WorkflowNotification
        {
            UserId = offer.AgencyId,
            RequestId = requestId,
            Message = $"{partnerName} đã cập nhật nội dung và bảng giá chặng trong yêu cầu mở #{requestId} (v{targetVersion})."
        });
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { throw OfferConflict(); }
        await tx.CommitAsync(ct);

        return new TourDto(
            offer.Id,
            offer.AgencyId,
            null,
            "draft",
            "hidden",
            true,
            true,
            targetVersion,
            merged,
            TourService.SpecifyUtc(offer.CreatedAt),
            TourService.SpecifyUtc(now),
            requestId,
            nextStore.SharedVersion,
            offer.Revision,
            false);
    }

    public async Task<IReadOnlyList<OpenPartnerInvitationDto>> PartnerInvitations(string actor, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await ExpireDue(ct);

        var rows = await db.TourRequestOfferAgencies.AsNoTracking()
            .Include(a => a.TourRequestOffer)
                .ThenInclude(o => o.TourDesignRequest)
            .Where(a => a.AgencyId == actor && !a.IsHost)
            .OrderByDescending(a => a.AssignedAt)
            .Take(200)
            .ToListAsync(ct);

        if (rows.Count == 0) return [];

        var leadIds = rows.Select(a => a.TourRequestOffer.AgencyId).Distinct().ToArray();
        var leads = await db.Users.AsNoTracking().Include(u => u.BusinessProfile)
            .Where(u => leadIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, ct);

        var result = new List<OpenPartnerInvitationDto>();
        foreach (var group in rows.GroupBy(a => a.TourRequestOfferId).OrderByDescending(g => g.Max(x => x.AssignedAt)))
        {
            var offer = group.First().TourRequestOffer;
            var request = offer.TourDesignRequest;
            var lead = leads.GetValueOrDefault(offer.AgencyId);
            var store = ReadPlanStore(offer.PlanJson, offer.UpdatedAt, offer.SentAt is not null, offer.PricePerGuest);

            var versions = group.Select(x => x.VersionNumber).Distinct().OrderByDescending(v => v).ToArray();
            var preferredVersion = group
                .Where(x => x.Status is "accepted" or "pending")
                .OrderByDescending(x => x.VersionNumber)
                .Select(x => (int?)x.VersionNumber)
                .FirstOrDefault() ?? versions.FirstOrDefault(1);

            var hosts = await OfferCoHosts(offer, preferredVersion, includeHistory: true, ct);
            if (!hosts.Any(h => h.CompanyId == actor && h.Status == "accepted"))
                hosts = hosts.Where(h => h.Role == "lead" || h.CompanyId == actor).ToArray();

            var invitations = group.OrderByDescending(x => x.VersionNumber).Select(x => new DesignInvitationDto(
                x.AgencyId,
                x.VersionNumber,
                x.Status == "excluded" ? "removed" : x.Status,
                x.StageArea,
                TourService.SpecifyUtc(x.AssignedAt),
                TourService.SpecifyUtc(x.RespondedAt),
                x.SuggestedBudget,
                x.Status is "rejected" or "excluded" ? null : x.CommunicationNotes,
                x.Status is "rejected" or "excluded" ? x.CommunicationNotes : null)).ToArray();

            var reqStatus = request.Status switch
            {
                CustomRequestStatus.Open => "reviewing",
                CustomRequestStatus.InProgress => "designed",
                CustomRequestStatus.Booked => "booked",
                CustomRequestStatus.Rejected => "rejected",
                CustomRequestStatus.Cancelled => "cancelled",
                _ => "closed",
            };

            result.Add(new OpenPartnerInvitationDto(
                offer.Id,
                request.Id,
                offer.AgencyId,
                lead?.BusinessProfile?.BusinessName ?? lead?.Name ?? "Agency chủ trì",
                lead?.BusinessProfile?.LogoUrl is { } logo ? storage.DeliveryUrl(logo) : (lead?.Avatar is { } av ? storage.DeliveryUrl(av) : null),
                lead?.Phone,
                lead?.Email,
                request.Destination,
                request.StartDate,
                request.EndDate,
                request.NumberOfGuests ?? 0,
                request.BudgetPerPerson,
                reqStatus,
                offer.Status,
                ExpiresAt(request),
                store?.CurrentVersion ?? preferredVersion,
                store?.SharedVersion,
                offer.Revision,
                versions,
                hosts,
                invitations));
        }

        return result;
    }

    private async Task ValidateOfferVersionMembers(TourRequestOffer offer, int targetVersion, CancellationToken ct)
    {
        var activeRows = (await LoadOfferMembers(offer.Id, targetVersion, ct))
            .Where(r => !r.IsHost && r.Status != "excluded")
            .ToArray();
        if (activeRows.Length == 0) return;
        Require(!activeRows.Any(r => r.Status == "pending"),
            "Phiên bản còn đối tác chưa phản hồi lời mời. Hãy đợi đối tác chấp nhận hoặc gỡ khỏi phiên bản này trước khi gửi.");
        Require(activeRows.All(r => r.Status == "accepted"),
            "Phiên bản còn đối tác đã từ chối lời mời. Hãy mời đối tác khác hoặc gỡ đối tác này khỏi phiên bản trước khi gửi.");
    }
}
