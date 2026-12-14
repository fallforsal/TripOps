using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Accounts;
using TripOps.Service.Tours;

namespace TripOps.Service.Chat;

public sealed partial class ChatService
{
    public async Task<TourDto> TourFromMessage(string actor, int conversationId, int messageId, TourService tours, CancellationToken ct)
    {
        await Access(actor, conversationId, ct);
        var data = await Db.ChatMessages.AsNoTracking().Where(m => m.Id == messageId && m.ConversationId == conversationId && m.IsDeleted != true)
            .Select(m => m.ContextData).SingleOrDefaultAsync(ct);
        var card = ReadContext(data);
        if (card?.Kind != "tour") throw new AccountException(404, "Tin nhắn không có thông tin tour.");
        var tour = await Db.Tours.AsNoTracking().SingleOrDefaultAsync(t => t.Id == card.Id, ct)
            ?? throw new AccountException(404, "Tour không còn khả dụng.");
        if (!tour.DesignRequestId.HasValue) {
            var detail = await tours.PublicGet(tour.Id, ct);
            return new(tour.Id, tour.AgencyId, tour.Code, "completed", "public", false, tour.IsAiGenerated == true,
                detail.Version, detail.Configuration, tour.CreatedAt ?? DateTime.UnixEpoch, tour.UpdatedAt ?? DateTime.UnixEpoch, Agency: detail.Agency);
        }
        var request = await Db.TourDesignRequests.AsNoTracking().SingleAsync(r => r.Id == tour.DesignRequestId, ct);
        var version = card.Version ?? tour.SharedVersion;
        var admin = await Db.Users.AnyAsync(u => u.Id == actor && u.Role == UserRole.Admin, ct);
        if (request.CustomerId == actor) {
            if (!version.HasValue || !tour.SharedVersion.HasValue || !await Db.TourVersions.AnyAsync(v=>v.TourId==tour.Id && v.VersionNumber==version && (v.SharedAt!=null || v.VersionNumber==tour.SharedVersion),ct))
                throw new AccountException(403, "Phiên bản này chưa được Agency cho phép xem. Vui lòng kiểm tra yêu cầu thiết kế.");
        } else if (!admin && tour.AgencyId != actor && !await Db.TourVersionAgencies.AnyAsync(a => a.AgencyId == actor && a.Status == "accepted" &&
            a.TourVersion.TourId == tour.Id && a.TourVersion.VersionNumber == version, ct))
            throw new AccountException(403, "Bạn không có quyền xem phiên bản tour này.");
        var saved = await Db.TourVersions.AsNoTracking().SingleOrDefaultAsync(v => v.TourId == tour.Id && v.VersionNumber == version, ct)
            ?? throw new AccountException(404, "Phiên bản tour không còn khả dụng.");
        var snapshot = JsonSerializer.Deserialize<TourSnapshot>(saved.SnapshotData, new JsonSerializerOptions(JsonSerializerDefaults.Web))
            ?? throw new AccountException(404, "Không đọc được thông tin tour.");
        var agency = await Db.Users.Where(u => u.Id == tour.AgencyId).Select(u => new TourAgencyContact(u.Id,
            u.BusinessProfile != null ? u.BusinessProfile.BusinessName ?? u.Name : u.Name,
            u.BusinessProfile != null ? u.BusinessProfile.LogoUrl ?? u.Avatar : u.Avatar, u.Phone, u.Email)).SingleAsync(ct);
        return new(tour.Id, tour.AgencyId, tour.Code, "completed", "hidden", true, tour.IsAiGenerated == true,
            saved.VersionNumber, DesignRequestService.CustomerConfiguration(await tours.EnrichAgencyLogos(snapshot.Configuration,ct)), tour.CreatedAt ?? DateTime.UnixEpoch,
            saved.CreatedAt ?? DateTime.UnixEpoch, tour.DesignRequestId, tour.SharedVersion, tour.Revision, Agency: agency);
    }
    static ChatContextDto? ReadContext(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try { return JsonSerializer.Deserialize<ChatContextDto>(json); }
        catch (JsonException) { return null; }
    }

    static string? FirstImage(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try { return JsonSerializer.Deserialize<string[]>(json)?.FirstOrDefault(); }
        catch (JsonException) { return null; }
    }

    async Task<bool> BookingContextAccess(string userId, int id, CancellationToken ct) =>
        await Db.Users.AnyAsync(u => u.Id == userId && u.Role == UserRole.Admin, ct) ||
        await Db.Bookings.AnyAsync(b => b.Id == id && (b.CustomerId == userId || b.Tour!.AgencyId == userId ||
            b.BookingAgencies.Any(a => a.AgencyId == userId) || b.AssignedGuides.Any(g => g.GuideId == userId)), ct) ||
        await Db.BookingSupplierRequests.AnyAsync(r => r.BookingId == id && r.ProviderId == userId, ct);

    async Task<bool> ComplaintContextAccess(string userId, Complaint complaint, CancellationToken ct) =>
        complaint.ComplainantId == userId ||
        await Db.Users.AnyAsync(u => u.Id == userId && u.Role == UserRole.Admin, ct) ||
        (complaint.Type == ComplaintTypes.Trip && complaint.BookingId is int bookingId &&
         (complaint.TargetId == userId || await Db.Bookings.AnyAsync(b => b.Id == bookingId &&
             (b.Tour!.AgencyId == userId || b.BookingAgencies.Any(a => a.AgencyId == userId)), ct)));

    async Task<bool> DesignContextAccess(string userId, int id, CancellationToken ct) =>
        await Db.Users.AnyAsync(u => u.Id == userId && u.Role == UserRole.Admin, ct) ||
        await Db.TourDesignRequests.AnyAsync(r => r.Id == id && (r.CustomerId == userId || r.AgencyId == userId), ct) ||
        await Db.TourDesignRequestAgencies.AnyAsync(a => a.TourDesignRequestId == id && a.AgencyId == userId &&
            (a.Status == "accepted" || a.Status == "pending"), ct) ||
        // Yêu cầu mở: Agency đã bấm trao đổi (hoặc được khách chọn) chat được với khách.
        await Db.TourRequestOffers.AnyAsync(o => o.TourDesignRequestId == id && o.AgencyId == userId &&
            (o.Status == "active" || o.Status == "selected"), ct);

    async Task<ChatContextDto> ResolveContext(string actor, string recipient, ChatContextInput context, CancellationToken ct)
    {
        if (context.Id <= 0 || context.Version is <= 0) throw new AccountException(400, "Thông tin đính kèm không hợp lệ.");
        if (context.Kind == "booking")
        {
            if (!await BookingContextAccess(actor, context.Id, ct) || !await BookingContextAccess(recipient, context.Id, ct))
                throw new AccountException(403, "Chỉ chia sẻ booking với người tham gia booking đó.");
            var booking = await Db.Bookings.AsNoTracking().Include(b => b.Tour).SingleAsync(b => b.Id == context.Id, ct);
            var serviceReq = context.Version is { } reqId
                ? await (from r in Db.BookingSupplierRequests.AsNoTracking()
                         where r.Id == reqId && r.BookingId == booking.Id
                         join s in Db.Services.AsNoTracking() on r.ServiceId equals s.Id into sj
                         from s in sj.DefaultIfEmpty()
                         select new { r.Id, Name = s != null ? s.Name : null }).FirstOrDefaultAsync(ct)
                : null;
            var subtitle = serviceReq is not null && !string.IsNullOrWhiteSpace(serviceReq.Name)
                ? $"{booking.Tour?.Name} · {serviceReq.Name}"
                : booking.Tour?.Name;
            return new("booking", booking.Id, $"Booking {booking.BookingCode}", FirstImage(booking.Tour?.ThumbnailUrls) ?? FirstImage(booking.Tour?.Images), subtitle, serviceReq?.Id);
        }
        if (context.Kind == "complaint")
        {
            var complaint = await Db.Complaints.AsNoTracking().Include(c => c.Booking)
                .SingleOrDefaultAsync(c => c.Id == context.Id, ct)
                ?? throw new AccountException(404, "Không tìm thấy khiếu nại.");
            // Thẻ khiếu nại chỉ gắn trong chat có Admin, với người gửi khiếu nại hoặc Agency của booking bị khiếu nại.
            if (!await ComplaintContextAccess(actor, complaint, ct) || !await ComplaintContextAccess(recipient, complaint, ct) ||
                !await Db.Users.AnyAsync(u => (u.Id == actor || u.Id == recipient) && u.Role == UserRole.Admin, ct))
                throw new AccountException(403, "Chỉ Admin chia sẻ khiếu nại với khách hoặc Agency liên quan.");
            var subtitle = complaint.Booking is null ? "Khiếu nại về nền tảng" : $"Booking {complaint.Booking.BookingCode}";
            return new("complaint", complaint.Id, $"Khiếu nại #{complaint.Id}: {complaint.Title}", Subtitle: subtitle);
        }
        if (context.Kind == "design-request")
        {
            if (!await DesignContextAccess(actor, context.Id, ct) || !await DesignContextAccess(recipient, context.Id, ct))
                throw new AccountException(403, "Người nhận không thuộc yêu cầu thiết kế này.");
            var request = await Db.TourDesignRequests.AsNoTracking().SingleAsync(r => r.Id == context.Id, ct);
            var label = request.Status == CustomRequestStatus.Open ? "Yêu cầu mở" : "Yêu cầu thiết kế";
            return new("design-request", request.Id, $"{label} #{request.Id}", Subtitle: request.Destination);
        }
        if (context.Kind == "service")
        {
            var service = await Db.Services.AsNoTracking().SingleOrDefaultAsync(s => s.Id == context.Id, ct)
                ?? throw new AccountException(404, "Không tìm thấy bài đăng dịch vụ.");
            var admin = await Db.Users.AnyAsync(u => (u.Id == actor || u.Id == recipient) && u.Role == UserRole.Admin, ct);
            if (!admin && service.ProviderId != actor && service.ProviderId != recipient)
                throw new AccountException(403, "Hãy trao đổi về dịch vụ với đúng nhà cung cấp.");
            return new("service", service.Id, service.Name, service.ThumbnailUrl ?? FirstImage(service.Images), service.Province);
        }
        if (context.Kind == "tour")
        {
            var tour = await Db.Tours.AsNoTracking().SingleOrDefaultAsync(t => t.Id == context.Id && t.Status != TourStatus.Deleted, ct)
                ?? throw new AccountException(404, "Không tìm thấy tour.");
            if (tour.DesignRequestId.HasValue)
            {
                var requestId = tour.DesignRequestId.Value;
                if (!await DesignContextAccess(actor, requestId, ct) || !await DesignContextAccess(recipient, requestId, ct))
                    throw new AccountException(403, "Người nhận không thuộc yêu cầu thiết kế của tour.");
                var version = context.Version ?? tour.SharedVersion ?? tour.Version;
                var customerInConversation = await Db.TourDesignRequests.AnyAsync(r => r.Id == requestId && (r.CustomerId == actor || r.CustomerId == recipient), ct);
                var shareAll = !string.IsNullOrWhiteSpace(tour.ConfigurationData) && JsonDocument.Parse(tour.ConfigurationData).RootElement.TryGetProperty("shareAllVersions", out var sa) && sa.ValueKind == JsonValueKind.True;
                if (customerInConversation && (!tour.SharedVersion.HasValue || (!shareAll && version != tour.SharedVersion)))
                    throw new AccountException(403, "Chỉ gửi phiên bản tour Agency đã cho phép khách xem.");
                var snapshot = await Db.TourVersions.Where(v => v.TourId == tour.Id && v.VersionNumber == version).Select(v => v.SnapshotData).SingleOrDefaultAsync(ct)
                    ?? throw new AccountException(404, "Không tìm thấy phiên bản tour.");
                using var doc = JsonDocument.Parse(snapshot);
                var config = doc.RootElement.GetProperty("configuration");
                var title = (config.TryGetProperty("name", out var name) ? name.GetString() : null) ?? tour.Name ?? "Tour riêng";
                var image = config.TryGetProperty("images", out var images) ? FirstImage(images.GetRawText()) : null;
                return new("tour", tour.Id, title, image, tour.Destination, version);
            }
            if (tour.Visibility != TourVisibility.Public || tour.Status != TourStatus.Completed)
                throw new AccountException(403, "Tour chưa mở bán công khai.");
            return new("tour", tour.Id, tour.Name ?? "Tour du lịch", FirstImage(tour.ThumbnailUrls) ?? FirstImage(tour.Images), tour.Destination);
        }
        throw new AccountException(400, "Chỉ đính kèm tour, dịch vụ, booking, yêu cầu thiết kế hoặc khiếu nại.");
    }
}
