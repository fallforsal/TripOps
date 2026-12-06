using Microsoft.EntityFrameworkCore;
using System.Text.Json;
using TripOps.Data.Entities;
using TripOps.Data.Enums;

namespace TripOps.Data.Repositories;

public sealed record GuideBookingSummary(
    int Id, string BookingCode, string? TourName, string? ThumbnailUrls, string? TourImages,
    string? CustomerName, string? ContactPhone, DateTime StartDate, int Guests,
    decimal TotalAmount, decimal PaidAmount, BookingStatus? Status, PaymentStatus? PaymentStatus, DateTime? CreatedAt);

public sealed class BookingRepository(TripOpsDbContext db)
{
    public void Notify(string recipient, string message, int? bookingId = null, string? actor = null) =>
        WorkflowNotice.Queue(db, recipient, message, bookingId: bookingId, actorId: actor);

    public Task NotifyAdmins(string message, CancellationToken ct, int? bookingId = null, string? actor = null) =>
        WorkflowNotice.QueueAdminsAsync(db, message, ct, bookingId, actor);

    public void NotifyAgencies(Booking booking, string message, string? actor = null)
    {
        foreach (var agency in booking.BookingAgencies.Select(a => a.AgencyId)
                     .Append(booking.Tour!.AgencyId).Distinct())
            Notify(agency, message, booking.Id, actor);
    }

    public Task<Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction> BeginGuideAssignment(CancellationToken ct) => db.Database.BeginTransactionAsync(ct);
    public Task<int> LockGuide(string guideId, CancellationToken ct) => db.Users.Where(u => u.Id == guideId)
        .ExecuteUpdateAsync(s => s.SetProperty(u => u.UpdatedAt, u => u.UpdatedAt), ct);
    public Task<int> LockBooking(int bookingId, CancellationToken ct) => db.Bookings.IgnoreQueryFilters().Where(b => b.Id == bookingId)
        .ExecuteUpdateAsync(s => s.SetProperty(b => b.UpdatedAt, b => b.UpdatedAt), ct);
    public async Task<bool> GuideHasConflict(string guideId, int bookingId, DateTime start, DateTime end, CancellationToken ct)
    {
        var trips = await db.Bookings.AsNoTracking().IgnoreQueryFilters().Include(b => b.Timelines).Include(b => b.Tour)
            .Where(b => b.Id != bookingId && b.AssignedGuides.Any(g => g.GuideId == guideId)
                && b.Status != BookingStatus.Cancelled && b.Status != BookingStatus.Rejected && b.Status != BookingStatus.Completed)
            .ToListAsync(ct);
        return trips.Any(b => b.StartDate.Date <= end.Date &&
            b.StartDate.Date.AddDays(Math.Max(1, b.Timelines.Select(t => t.DayNumber).DefaultIfEmpty(b.Tour?.DurationDays ?? 1).Max()) - 1) >= start.Date);
    }
    private IQueryable<Booking> Details() => db.Bookings
        .Include(b => b.BookingAgencies).ThenInclude(a=>a.Agency).ThenInclude(a=>a.BusinessProfile)
        .Include(b => b.Customer)
        .Include(b => b.Tour!).ThenInclude(t => t.Agency).ThenInclude(a => a.BusinessProfile)
        .Include(b => b.Participants!).ThenInclude(p => p.AssignedGuide)
        .Include(b => b.AssignedGuides!).ThenInclude(ag => ag.Guide)
        .Include(b => b.Incidents!).ThenInclude(i => i.Reporter)
        .Include(b => b.PaymentTransactions)
        .Include(b => b.PaymentRequests)
        .Include(b => b.RefundRequests)
        .Include(b => b.Contracts)
        .Include(b => b.PriceAdjustments).ThenInclude(a => a.Adjuster)
        .Include(b => b.Timelines).ThenInclude(t => t.Attractions)
        .Include(b => b.Timelines).ThenInclude(t => t.Attractions).ThenInclude(a=>a.Checkins).ThenInclude(c=>c.Guide)
        .Include(b => b.Timelines).ThenInclude(t => t.Meals)
        .Include(b => b.Accommodations)
        .AsSplitQuery();

    public Task<Booking?> Find(int id, CancellationToken ct) =>
        Details().SingleOrDefaultAsync(b => b.Id == id, ct);

    /// <summary>
    /// Đơn đã duyệt có đợt thu (cọc/phần còn lại) tới hạn mà chưa đóng — ứng viên cho tác vụ tự hủy;
    /// dịch vụ khóa và kiểm tra lại từng đơn trước khi hủy.
    /// </summary>
    public Task<List<int>> ConfirmedWithPastDuePayments(DateTime now, CancellationToken ct) =>
        db.Bookings.AsNoTracking()
            .Where(b => b.Status == BookingStatus.Confirmed && b.PaymentRequests.Any(p =>
                (p.Status == PaymentRequestStatus.Pending || p.Status == PaymentRequestStatus.Overdue)
                && (p.DueAt != null ? p.DueAt < now : p.DueDate != null && p.DueDate < now)))
            .OrderBy(b => b.Id).Select(b => b.Id).Take(200).ToListAsync(ct);

    public Task<Booking?> FindByCode(string code, CancellationToken ct) =>
        Details().SingleOrDefaultAsync(b => b.BookingCode == code, ct);

    public async Task<(List<Booking> Rows, int Total)> ListForCustomer(
        string customerId, BookingStatus? status, int page, int pageSize, CancellationToken ct)
    {
        var query = db.Bookings.AsNoTracking()
            .Include(b => b.Tour)
            .Include(b => b.Customer)
            .Include(b => b.Participants)
            .Include(b => b.PaymentTransactions)
            .Include(b => b.RefundRequests)
            .Include(b => b.Contracts)
            .Include(b => b.PaymentRequests).AsSplitQuery()
            .Where(b => b.CustomerId == customerId);

        if (status.HasValue)
            query = query.Where(b => b.Status == status.Value);

        var total = await query.CountAsync(ct);
        var rows = await query.OrderByDescending(b => b.CreatedAt)
            .Skip((page - 1) * pageSize).Take(pageSize)
            .ToListAsync(ct);

        return (rows, total);
    }

    public async Task<(List<Booking> Rows, int Total)> ListForAgency(
        string agencyId, BookingStatus? status, string? search, int page, int pageSize, CancellationToken ct)
    {
        var query = db.Bookings.AsNoTracking().Include(b=>b.BookingAgencies)
            .Include(b => b.Tour)
            .Include(b => b.Customer)
            .Include(b => b.Participants)
            .Include(b => b.PaymentTransactions)
            .Include(b => b.RefundRequests)
            .Include(b => b.Contracts)
            .Include(b => b.PaymentRequests).AsSplitQuery()
            .Where(b => b.Tour != null && (b.Tour.AgencyId == agencyId || b.BookingAgencies.Any(a=>a.AgencyId==agencyId)));

        if (status.HasValue)
            query = query.Where(b => b.Status == status.Value);

        if (!string.IsNullOrWhiteSpace(search))
        {
            var s = search.Trim();
            query = query.Where(b => b.BookingCode.Contains(s) ||
                                     (b.ContactName != null && b.ContactName.Contains(s)) ||
                                     (b.ContactPhone != null && b.ContactPhone.Contains(s)) ||
                                     (b.Tour != null && b.Tour.Name != null && b.Tour.Name.Contains(s)));
        }

        var total = await query.CountAsync(ct);
        var rows = await query.OrderByDescending(b => b.CreatedAt)
            .Skip((page - 1) * pageSize).Take(pageSize)
            .ToListAsync(ct);

        return (rows, total);
    }

    public async Task<(List<GuideBookingSummary> Rows, int Total)> ListForGuide(
        string guideId, int page, int pageSize, CancellationToken ct)
    {
        var baseQuery = db.Bookings.AsNoTracking()
            .Where(b => b.AssignedGuides.Any(ag => ag.GuideId == guideId));

        var total = await baseQuery.CountAsync(ct);
        var rows = await baseQuery
            .OrderByDescending(b => b.StartDate)
            .Skip((page - 1) * pageSize).Take(pageSize)
            .Select(b => new GuideBookingSummary(
                b.Id,
                b.BookingCode,
                b.Tour != null ? b.Tour.Name : null,
                b.Tour != null ? b.Tour.ThumbnailUrls : null,
                b.Tour != null ? b.Tour.Images : null,
                b.Customer != null ? b.Customer.Name : null,
                b.ContactPhone,
                b.StartDate,
                b.Participants
                    .Where(p => p.Status != "INACTIVE" &&
                                b.AssignedGuides.Any(ag => ag.GuideId == guideId && ag.AgencyId == p.AgencyId))
                    .Select(p => p.ParticipantIndex)
                    .Distinct()
                    .Count(),
                b.TotalAmount,
                b.PaymentTransactions
                    .Where(t => t.Status == PaymentTransactionStatus.Success)
                    .Sum(t => (decimal?)t.Amount) ?? 0m,
                b.Status,
                b.PaymentStatus,
                b.CreatedAt))
            .ToListAsync(ct);

        return (rows, total);
    }

    public async Task<Dictionary<int, Booking>> GuideSchedules(IEnumerable<int> ids, CancellationToken ct)
    {
        var list = ids.ToArray();
        if (list.Length == 0) return [];
        return (await db.Bookings.AsNoTracking()
            .Include(b => b.Tour)
            .Include(b => b.BookingAgencies)
            .Include(b => b.AssignedGuides)
            .Include(b => b.Timelines).ThenInclude(t => t.Attractions).ThenInclude(a => a.Checkins)
            .Include(b => b.Timelines).ThenInclude(t => t.Meals)
            .Include(b => b.Accommodations)
            .AsSplitQuery()
            .Where(b => list.Contains(b.Id))
            .ToListAsync(ct))
            .ToDictionary(b => b.Id);
    }

    public Task<Tour?> FindBookableTour(int tourId, string customerId, CancellationToken ct) =>
        db.Tours.AsNoTracking().Include(t => t.PricingTiers)
            .Include(t => t.Agency)
            .Include(t => t.Timelines).ThenInclude(t => t.Attractions)
            .Include(t => t.Timelines).ThenInclude(t => t.Meals)
            .Include(t => t.Accommodations).AsSplitQuery()
            .SingleOrDefaultAsync(t => t.Id == tourId &&
                                       t.Status != TourStatus.Deleted &&
                                       ((t.Status == TourStatus.Completed && t.Visibility == TourVisibility.Public && t.IsRequest != true) ||
                                        (t.IsRequest == true && t.SharedVersion.HasValue && t.DesignRequestId.HasValue &&
                                         db.TourDesignRequests.Any(r => r.Id == t.DesignRequestId && r.CustomerId == customerId && (r.Status == CustomRequestStatus.InProgress || r.Status == CustomRequestStatus.Closed || r.Status == CustomRequestStatus.Booked)))) &&
                                       t.Agency.Status == UserStatus.Active && t.Agency.BusinessProfile != null &&
                                       t.Agency.BusinessProfile.Status == BusinessProfileStatus.Approved, ct);

    public Task<int> EligibleServiceCount(int[] ids,CancellationToken ct)=>db.Services.CountAsync(s=>ids.Contains(s.Id)&&s.Status==ServiceStatus.Approved&&!s.IsPaused&&s.Provider.Status==UserStatus.Active&&s.Provider.BusinessProfile!=null&&s.Provider.BusinessProfile.Status==BusinessProfileStatus.Approved,ct);

    public Task<User?> FindUser(string userId, CancellationToken ct) =>
        db.Users.SingleOrDefaultAsync(u => u.Id == userId, ct);

    public Task<List<User>> AvailableGuides(string agencyId, CancellationToken ct) =>
        db.Users.AsNoTracking().Include(u => u.GuideProfile)
            .Where(u => u.Role == UserRole.TourGuide && u.Status == UserStatus.Active && u.AgencyId == agencyId)
            .OrderBy(u => u.Name).ToListAsync(ct);

    public Task<BookingParticipant?> FindParticipant(int participantId, CancellationToken ct) =>
        db.BookingParticipants.Include(p => p.Booking)
            .SingleOrDefaultAsync(p => p.Id == participantId, ct);

    public async Task MarkDesignBooked(int? requestId,CancellationToken ct)
    {
        if(!requestId.HasValue)return;
        var request=await db.TourDesignRequests.SingleAsync(r=>r.Id==requestId,ct);
        request.Status=CustomRequestStatus.Booked;request.UpdatedAt=DateTime.UtcNow;
    }
    public async Task<bool> CanStartDesignBooking(Tour tour, string customerId, CancellationToken ct, int? expectedVersion = null, int? expectedRevision = null)
    {
        if (!tour.DesignRequestId.HasValue) return true;
        var shareAllVersions = false;
        if (!string.IsNullOrWhiteSpace(tour.ConfigurationData))
        {
            using var configuration = JsonDocument.Parse(tour.ConfigurationData);
            shareAllVersions = configuration.RootElement.TryGetProperty("shareAllVersions", out var shareAll) &&
                shareAll.ValueKind == JsonValueKind.True;
        }
        await db.TourDesignRequests.Where(r => r.Id == tour.DesignRequestId).ExecuteUpdateAsync(s => s.SetProperty(r => r.Revision, r => r.Revision + 1), ct);
        var request = await db.TourDesignRequests.AsNoTracking().SingleOrDefaultAsync(r => r.Id == tour.DesignRequestId && r.CustomerId == customerId, ct);
        return request != null && request.Status == CustomRequestStatus.InProgress && expectedVersion.HasValue && expectedRevision.HasValue && tour.Revision == expectedRevision && tour.SharedVersion.HasValue &&
            await db.Tours.AnyAsync(t => t.Id == tour.Id && t.SharedVersion.HasValue && t.Revision == expectedRevision, ct) &&
            await db.TourVersions.AnyAsync(v=>v.TourId==tour.Id && v.VersionNumber==expectedVersion && (shareAllVersions || v.SharedAt!=null || v.VersionNumber==tour.SharedVersion),ct) &&
            !await db.Bookings.AnyAsync(b => b.DesignRequestId == request.Id && b.Status != BookingStatus.Cancelled && b.Status != BookingStatus.Rejected, ct);
    }
    public void NotifyPayment(Booking booking)
    {
        db.WorkflowNotifications.Add(new WorkflowNotification { UserId = booking.CustomerId!, BookingId = booking.Id, Message = "Backend đã xác nhận thanh toán cho Booking." });
        db.WorkflowNotifications.Add(new WorkflowNotification { UserId = booking.Tour!.AgencyId, BookingId = booking.Id, Message = "Booking đã nhận thanh toán; tiếp tục đặt dịch vụ chính thức." });
    }
    public void Add(Booking booking) => db.Bookings.Add(booking);
    public Task<Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction> BeginCreate(CancellationToken ct) =>
        db.Database.BeginTransactionAsync(ct);

    /// <summary>Đơn của một phiên ký trực tuyến (tìm theo mã băm của mã phiên).</summary>
    public Task<int?> BookingIdForSignToken(string tokenHash, CancellationToken ct) =>
        db.ContractSignSessions.Where(s => s.TokenHash == tokenHash).Select(s => (int?)s.Contract.BookingId).SingleOrDefaultAsync(ct);

    public Task<ContractSignSession?> FindSignSession(string tokenHash, CancellationToken ct) =>
        db.ContractSignSessions.SingleOrDefaultAsync(s => s.TokenHash == tokenHash, ct);

    public Task<List<ContractSignSession>> OpenSignSessions(int contractId, DateTime now, CancellationToken ct) =>
        db.ContractSignSessions.Where(s => s.ContractId == contractId && s.CompletedAt == null && s.ExpiresAt > now).ToListAsync(ct);

    public void AddSignSession(ContractSignSession session) => db.ContractSignSessions.Add(session);

    /// <summary>
    /// Mở giao dịch DB và khóa dòng booking (UPDATE giả) để các thao tác tiền trên cùng một đơn chạy tuần tự:
    /// hai lần bấm thanh toán, IPN và trang return của VNPAY đến cùng lúc sẽ không ghi trùng.
    /// </summary>
    public async Task<Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction> BeginPaymentChange(int bookingId, CancellationToken ct)
    {
        var transaction = await db.Database.BeginTransactionAsync(ct);
        await db.Bookings.IgnoreQueryFilters().Where(b => b.Id == bookingId)
            .ExecuteUpdateAsync(s => s.SetProperty(b => b.UpdatedAt, b => b.UpdatedAt), ct);
        return transaction;
    }

    /// <summary>Bỏ các entity đang theo dõi để lần đọc kế tiếp (sau khi đã khóa đơn) lấy dữ liệu mới nhất từ DB.</summary>
    public void ResetTracking() => db.ChangeTracker.Clear();

    public Task<PaymentTransaction?> FindTransaction(string code, CancellationToken ct) =>
        db.PaymentTransactions.AsNoTracking().SingleOrDefaultAsync(t => t.TransactionCode == code, ct);

    /// <summary>Yêu cầu hủy/hoàn tiền cho màn hình Admin, mới nhất trước (chờ duyệt lên đầu).</summary>
    public Task<List<RefundRequest>> ListRefunds(RefundStatus? status, CancellationToken ct)
    {
        IQueryable<RefundRequest> query = db.RefundRequests.AsNoTracking()
            .Include(r => r.Booking).ThenInclude(b => b.Customer)
            .Include(r => r.Booking).ThenInclude(b => b.Tour!).ThenInclude(t => t.Agency)
            .Include(r => r.Booking).ThenInclude(b => b.PaymentTransactions)
            .AsSplitQuery();
        if (status is { } value)
            query = query.Where(r => r.Status == value);
        return query
            .OrderBy(r => r.Status == RefundStatus.Pending ? 0 : 1).ThenByDescending(r => r.CreatedAt).ThenByDescending(r => r.Id)
            .Take(500)
            .ToListAsync(ct);
    }

    public Task<int?> RefundBookingId(int refundId, CancellationToken ct) =>
        db.RefundRequests.Where(r => r.Id == refundId).Select(r => (int?)r.BookingId).SingleOrDefaultAsync(ct);

    public void AddIncident(BookingIncident incident) => db.BookingIncidents.Add(incident);

    public Task SaveChangesAsync(CancellationToken ct) => db.SaveChangesAsync(ct);
}
