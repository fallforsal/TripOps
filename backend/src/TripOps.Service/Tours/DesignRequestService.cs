using Microsoft.EntityFrameworkCore;
using Microsoft.Identity.Client.Extensions.Msal;
using System.Text.Json;
using TripOps.Data;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Accounts;

namespace TripOps.Service.Tours;

public sealed partial class DesignRequestService(TripOpsDbContext db, AccountService accounts, TourService tours, CloudinaryStorage storage, AgencyDiscoveryService discovery, OpenTourRequestService openRequests)
{
    private static void Require(bool ok, string message) { if (!ok) throw new TourException(422, message); }
    private async Task Customer(string actor, CancellationToken ct)
    {
        if ((await accounts.Current(actor, ct)).Role != UserRole.Customer)
            throw new TourException(403, "Cần tài khoản khách hàng.");
    }
    public async Task<IReadOnlyList<AgencyChoiceDto>> Agencies(CancellationToken ct, string? provinceCode = null)
    {
        var rows = await discovery.List(provinceCode, ct);
        return rows.Select(r => new AgencyChoiceDto(r.Id, r.Name, r.Address, r.Phone, r.Email,
            r.LogoUrl is null ? null : storage.DeliveryUrl(r.LogoUrl), r.Description,
            r.Evidence with { Examples = r.Evidence.Examples.Select(t => t with {
                ThumbnailUrl = t.ThumbnailUrl is null ? null : storage.DeliveryUrl(t.ThumbnailUrl)
            }).ToArray() })).ToArray();
    }

    public async Task<DesignRequestDto> Create(string actor, CreateDesignRequestInput input, CancellationToken ct)
    {
        await Customer(actor, ct);
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        Require(input.DepartureDate.Date >= DateTime.UtcNow.Date && input.ReturnDate.Date >= input.DepartureDate.Date,
            "Ngày đi/về không hợp lệ.");
        Require(!string.IsNullOrWhiteSpace(input.Destination) && !string.IsNullOrWhiteSpace(input.ContactName),
            "Vui lòng nhập điểm đến và người liên hệ.");
        var departureProvince = string.IsNullOrWhiteSpace(input.DepartureProvinceCode) ? null : VietnamProvinceCatalog.Find(input.DepartureProvinceCode);
        Require(string.IsNullOrWhiteSpace(input.DepartureProvinceCode) || departureProvince is not null, "Tỉnh/thành khởi hành không hợp lệ.");
        var agency = await db.Users.Include(u => u.BusinessProfile).SingleOrDefaultAsync(u => u.Id == input.AgencyId &&
            u.Role == UserRole.TravelAgency && u.Status == UserStatus.Active && u.BusinessProfile != null &&
            u.BusinessProfile.Status == BusinessProfileStatus.Approved, ct)
            ?? throw new TourException(422, "Agency đã chọn không khả dụng.");
        var request = new TourDesignRequest {
            CustomerId = actor, AgencyId = agency.Id, ContactName = input.ContactName.Trim(),
            ContactEmail = input.ContactEmail.Trim(), ContactPhone = input.ContactPhone.Trim(),
            Destination = input.Destination.Trim(), StartDate = input.DepartureDate.Date,
            DepartureProvinceCode = departureProvince?.Code,
            EndDate = input.ReturnDate.Date, NumberOfGuests = input.NumberOfPeople,
            BudgetPerPerson = input.BudgetPerPerson, HotelRatingRequirement = input.HotelStars,
            SpecialRequirements = input.AdditionalInfo, BusinessName = input.BusinessName,
            Status = CustomRequestStatus.Pending
        };
        if (input.SourceTourId.HasValue)
        {
            var source = await tours.PublicGet(input.SourceTourId.Value, ct);
            Require(source.Configuration != null, "Tour mẫu không khả dụng.");
            Require(await db.Tours.AnyAsync(t => t.Id == source.Id && t.AgencyId == agency.Id && t.IsRequest != true, ct), "Hãy gửi tới Agency sở hữu Tour mẫu.");
            request.SourceTourId = source.Id;
            request.SourceSnapshotJson = JsonSerializer.Serialize(source.Configuration, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        }
        if (input.InitialChanges.HasValue)
        {
            Require(input.SourceTourId.HasValue && input.InitialChanges.Value.ValueKind == JsonValueKind.Object && input.InitialChanges.Value.GetRawText().Length <= 100000, "Đề xuất tùy chỉnh không hợp lệ.");
            request.InitialChangesJson = input.InitialChanges.Value.GetRawText();
        }
        db.TourDesignRequests.Add(request);
        db.TourDesignRequestAgencies.Add(new TourDesignRequestAgency {TourDesignRequest=request,AgencyId=agency.Id,IsHost=true,Status="pending"});
        await db.SaveChangesAsync(ct);
        db.WorkflowNotifications.Add(new WorkflowNotification { UserId = agency.Id, RequestId = request.Id, Message = "Có yêu cầu thiết kế Tour mới." });
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return Map(request, agency, null);
    }
    public async Task<IReadOnlyList<DesignRequestDto>> List(string actor, bool agencyView, CancellationToken ct)
    {
        if (agencyView) await tours.Agency(actor, ct); else await Customer(actor, ct);
        await openRequests.ExpireDue(ct);
        var requests = await db.TourDesignRequests.AsNoTracking()
            .Where(r => agencyView ? r.AgencyId == actor || db.TourDesignRequestAgencies.Any(a => a.TourDesignRequestId == r.Id && a.AgencyId == actor && !a.IsHost) : r.CustomerId == actor)
            .OrderByDescending(r => r.CreatedAt).Take(200).ToListAsync(ct);
        var agencyIds = requests.Select(r => r.AgencyId).Where(id => id != null).Distinct().ToArray();
        var agencies = await db.Users.AsNoTracking().Include(u => u.BusinessProfile)
            .Where(u => agencyIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, ct);
        var ids = requests.Select(r => r.Id).ToArray();
        await openRequests.EnsureSelectedOfferTours(ids, ct);
        var designedTours = await db.Tours.AsNoTracking().Where(t => t.DesignRequestId.HasValue && ids.Contains(t.DesignRequestId.Value) &&
            t.Status != TourStatus.Deleted).ToListAsync(ct);
        var sharedPlans=await db.TourVersions.AsNoTracking().Where(v=>v.Tour.DesignRequestId.HasValue && ids.Contains(v.Tour.DesignRequestId.Value) && v.VersionNumber==v.Tour.SharedVersion)
            .ToDictionaryAsync(v=>v.TourId,v=>v.SnapshotData,ct);
        var result = new List<DesignRequestDto>();
        foreach (var request in requests) {
            var mapped = Map(request, agencies.GetValueOrDefault(request.AgencyId ?? ""), designedTours.FirstOrDefault(t => t.DesignRequestId == request.Id));
            if(mapped.DesignedTourId is int planId && sharedPlans.TryGetValue(planId,out var snapshotJson)) {
                var shared=System.Text.Json.JsonSerializer.Deserialize<TourSnapshot>(snapshotJson,new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web))!;
                mapped=mapped with {SharedTourThumbnail=shared.Configuration.Images?.FirstOrDefault(),SharedTourName=shared.Configuration.Name};
            }
            var booking=await db.Bookings.AsNoTracking().Where(b=>b.DesignRequestId==request.Id && b.Status!=BookingStatus.Cancelled && b.Status!=BookingStatus.Rejected).OrderByDescending(b=>b.Id).Select(b=>(int?)b.Id).FirstOrDefaultAsync(ct);
            var membership=agencyView?await db.TourDesignRequestAgencies.AsNoTracking().SingleOrDefaultAsync(a=>a.TourDesignRequestId==request.Id && a.AgencyId==actor,ct):null;
            var versions=agencyView?await db.TourVersionAgencies.AsNoTracking().Where(a=>a.TourVersion.Tour.DesignRequestId==request.Id && (request.AgencyId==actor || a.AgencyId==actor && a.Status!="uninvited")).Select(a=>a.TourVersion.VersionNumber).Distinct().OrderByDescending(n=>n).ToArrayAsync(ct):null;
            if(agencyView && request.AgencyId!=actor && mapped.DesignedTourId.HasValue && versions!.Length==0)continue;
            var selectedVersion=mapped.CurrentVersion;
            if(agencyView && request.AgencyId!=actor) {
                selectedVersion=await db.TourVersionAgencies.AsNoTracking()
                    .Where(a=>a.TourVersion.Tour.DesignRequestId==request.Id && a.AgencyId==actor && (a.Status=="accepted" || a.Status=="pending"))
                    .OrderByDescending(a=>a.TourVersion.VersionNumber).Select(a=>(int?)a.TourVersion.VersionNumber).FirstOrDefaultAsync(ct)
                    ?? versions!.Cast<int?>().FirstOrDefault();
            }
            var hosts=await tours.CoHosts(request.Id,ct,selectedVersion,agencyView);
            var rawInvitations=agencyView?await db.TourVersionAgencies.AsNoTracking()
                .Where(a=>a.TourVersion.Tour.DesignRequestId==request.Id && !a.IsHost && a.Status!="uninvited" && (request.AgencyId==actor || a.AgencyId==actor))
                .OrderByDescending(a=>a.TourVersion.VersionNumber)
                .Select(a=>new DesignInvitationDto(a.AgencyId,a.TourVersion.VersionNumber,a.Status=="excluded" || a.Status=="cancelled" || db.TourDesignRequestAgencies.Any(g=>g.TourDesignRequestId==request.Id && g.AgencyId==a.AgencyId && g.Status=="cancelled")?"removed":a.Status,a.StageArea,a.AssignedAt,a.RespondedAt,a.SuggestedBudget,a.Status=="rejected"||a.Status=="excluded"||a.Status=="cancelled"?null:a.CommunicationNotes,a.Status=="rejected"||a.Status=="excluded"||a.Status=="cancelled"?a.CommunicationNotes:null)).ToArrayAsync(ct):null;
            var invitations=rawInvitations?.Select(i=>i with {InvitedAt=TourService.SpecifyUtc(i.InvitedAt),RespondedAt=TourService.SpecifyUtc(i.RespondedAt)}).ToArray();
            var status=booking.HasValue?"booked":request.Status==CustomRequestStatus.Booked?"closed":mapped.Status;
            mapped=mapped with {Status=status,BookingId=booking,ArchivedAt=TourService.SpecifyUtc(membership?.ArchivedAt),ClosedAt=TourService.SpecifyUtc(request.ClosedAt),
                CloseReason=request.CloseReason??(request.Status==CustomRequestStatus.Booked && !booking.HasValue?"Booking đã hủy hoặc bị từ chối. Agency có thể mở lại yêu cầu.":null),
                CoHosts=agencyView?hosts:null,CurrentVersion=agencyView?selectedVersion:mapped.SharedVersion,CollaborationVersions=versions,CollaborationInvitations=invitations,HasCollaborations=await db.TourVersionAgencies.AnyAsync(a=>a.TourVersion.Tour.DesignRequestId==request.Id && !a.IsHost && a.Status!="uninvited",ct)};
            if(agencyView && request.AgencyId!=actor && !hosts.Any(h=>h.CompanyId==actor && h.Status=="accepted"))
                mapped=mapped with {ContactEmail="",ContactPhone="",ContactName="Khách đoàn",AdditionalInfo=null,CoHosts=hosts.Where(h=>h.Role=="lead" || h.CompanyId==actor).ToArray()};
            result.Add(mapped);
        }
        return result;
    }
    public async Task<DesignRequestDto> Cancel(string actor, int id, CancellationToken ct)
    {
        await Customer(actor, ct);
        var request = await db.TourDesignRequests.SingleOrDefaultAsync(r => r.Id == id && r.CustomerId == actor, ct)
            ?? throw new TourException(404, "Yêu cầu không tồn tại.");
        if (request.Status == CustomRequestStatus.Open)
        {
            // Yêu cầu mở chưa có Agency phụ trách: hủy và báo các Agency đang trao đổi.
            request.Status = CustomRequestStatus.Cancelled; request.UpdatedAt = DateTime.UtcNow;
            await openRequests.CancelOffers(id, ct);
            await db.SaveChangesAsync(ct);
            return Map(request, null, null);
        }
        Require(request.Status is CustomRequestStatus.Pending or CustomRequestStatus.InProgress, "Yêu cầu không thể hủy lúc này.");
        Require(!await db.Tours.AnyAsync(t => t.DesignRequestId == id && t.Status != TourStatus.Deleted, ct),
            "Agency đã bắt đầu thiết kế tour; hãy liên hệ agency.");
        request.Status = CustomRequestStatus.Cancelled; request.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        var agency = await db.Users.Include(u => u.BusinessProfile).SingleAsync(u => u.Id == request.AgencyId, ct);
        return Map(request, agency, null);
    }
    internal static DesignRequestDto MapPublic(TourDesignRequest r, User? agency, Tour? tour) => Map(r, agency, tour);
    public async Task<DesignRequestDto> Act(string actor, int id, DesignRequestAction action, CancellationToken ct)
    {
        await tours.Agency(actor, ct);
        await using var transaction=await db.Database.BeginTransactionAsync(ct);
        var request = await db.TourDesignRequests.SingleOrDefaultAsync(r => r.Id == id && r.AgencyId == actor, ct)
            ?? throw new TourException(404, "Yêu cầu không tồn tại.");
        Require(request.Status is CustomRequestStatus.Pending or CustomRequestStatus.InProgress, "Yêu cầu không thể thay đổi trạng thái.");
        Require(action.Action is "review" or "reject", "Thao tác không hợp lệ.");
        if (action.Action == "reject") {
            Require(request.Status == CustomRequestStatus.Pending,
                "Yêu cầu đã tiếp nhận không thể từ chối. Hãy dùng Đóng yêu cầu nếu không thể tiếp tục.");
            Require(!await db.Tours.AnyAsync(t => t.DesignRequestId == id && t.Status != TourStatus.Deleted, ct),
                "Yêu cầu đã có tour thiết kế.");
        }
        Require(action.Action != "reject" || !string.IsNullOrWhiteSpace(action.Reason), "Vui lòng nhập lý do từ chối.");
        request.Status = action.Action == "review" ? CustomRequestStatus.InProgress : CustomRequestStatus.Rejected;
        request.RejectionReason = action.Action == "reject" ? action.Reason!.Trim() : null;
        request.RespondedAt = DateTime.UtcNow;
        // A request has one lead: stale host rows never become partner invitations.
        await db.TourDesignRequestAgencies.Where(a=>a.TourDesignRequestId==id && a.IsHost && a.AgencyId!=actor && a.Status!="cancelled")
            .ExecuteUpdateAsync(set=>set.SetProperty(a=>a.Status,"cancelled").SetProperty(a=>a.RespondedAt,DateTime.UtcNow),ct);
        var host=await db.TourDesignRequestAgencies.SingleOrDefaultAsync(a=>a.TourDesignRequestId==id && a.AgencyId==actor,ct);
        if(host==null){host=new TourDesignRequestAgency{TourDesignRequestId=id,AgencyId=actor,IsHost=true};db.TourDesignRequestAgencies.Add(host);}
        if(host!=null){host.IsHost=true;host.Status=action.Action=="review"?"accepted":"rejected";host.RespondedAt=DateTime.UtcNow;}
        db.WorkflowNotifications.Add(new WorkflowNotification { UserId = request.CustomerId!, RequestId = id,
            Message = action.Action == "reject" ? "Agency đã từ chối yêu cầu thiết kế: " + request.RejectionReason![..Math.Min(900, request.RejectionReason!.Length)] : "Agency đã tiếp nhận yêu cầu thiết kế tour." });
        request.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        var agency = await db.Users.Include(u => u.BusinessProfile).SingleAsync(u => u.Id == actor, ct);
        await transaction.CommitAsync(ct);
        return Map(request, agency, null);
    }
    private static DesignRequestDto Map(TourDesignRequest r, User? agency, Tour? tour)
    {
        var status = r.Status switch {
            CustomRequestStatus.Open => "open",
            CustomRequestStatus.Closed => "closed",
            CustomRequestStatus.Booked => "booked",
            CustomRequestStatus.Cancelled => "cancelled",
            CustomRequestStatus.Rejected => "rejected",
            _ when tour?.SharedVersion.HasValue == true => "designed",
            CustomRequestStatus.InProgress => "reviewing",
            _ => "pending"
        };
        var visibleTour = tour?.SharedVersion.HasValue == true;
        var shareAll = visibleTour && !string.IsNullOrWhiteSpace(tour!.ConfigurationData)
            && System.Text.Json.JsonDocument.Parse(tour.ConfigurationData).RootElement.TryGetProperty("shareAllVersions", out var sa)
            && sa.ValueKind == System.Text.Json.JsonValueKind.True;
        return new DesignRequestDto(r.Id, r.CustomerId ?? "", r.AgencyId ?? "",
            agency?.BusinessProfile?.BusinessName ?? agency?.Name ?? (r.AgencyId is null ? "Chưa chọn công ty" : "Agency"),
            r.ContactName, r.ContactEmail, r.ContactPhone, r.Destination,
            r.StartDate, r.EndDate, r.NumberOfGuests ?? 0, r.BudgetPerPerson,
            r.HotelRatingRequirement, r.SpecialRequirements, r.BusinessName, status, TourService.SpecifyUtc(r.CreatedAt ?? DateTime.UnixEpoch),
            tour?.Id, tour?.Version, null, r.RejectionReason, TourService.SpecifyUtc(r.RespondedAt), tour?.SharedVersion, ShareAllVersions: shareAll,
            DepartureProvinceCode: r.DepartureProvinceCode,
            DepartureProvinceName: VietnamProvinceCatalog.Find(r.DepartureProvinceCode)?.Name,
            OpenUntil: r.Status == CustomRequestStatus.Open ? OpenTourRequestService.ExpiresAt(r) : null);
    }
}
