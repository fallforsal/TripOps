using Microsoft.EntityFrameworkCore;
using TripOps.Data.Entities;
using TripOps.Data.Enums;

namespace TripOps.Data.Repositories;

public sealed class TourRepository(TripOpsDbContext db)
{
    private IQueryable<Tour> Details() => db.Tours
        .Include(t => t.PricingTiers)
        .Include(t => t.Timelines).ThenInclude(d => d.Attractions)
        .Include(t => t.Timelines).ThenInclude(d => d.Meals)
        .Include(t => t.Accommodations)
        .Include(t => t.Provinces)
        .Include(t => t.Versions.OrderByDescending(v => v.VersionNumber).Take(1)).AsSplitQuery();

    private static IQueryable<Tour> Public(IQueryable<Tour> query) => query.Where(t =>
        t.Status == TourStatus.Completed && t.Visibility == TourVisibility.Public && t.IsRequest != true &&
        t.Agency.Status == UserStatus.Active && t.Agency.Role == UserRole.TravelAgency &&
        t.Agency.BusinessProfile != null && t.Agency.BusinessProfile.Status == BusinessProfileStatus.Approved &&
        // Agency chưa nộp đủ ký quỹ: tour không mở bán công khai.
        t.Agency.BusinessProfile.DepositBalance >= t.Agency.BusinessProfile.DepositRequired);

    /// <summary>Danh sách tour đang mở bán công khai (kèm Agency và giá theo độ tuổi) cho chatbot khách vãng lai.</summary>
    public Task<List<Tour>> PublicCatalogue(int take, CancellationToken ct) => Public(db.Tours.AsNoTracking()
            .Include(t => t.Agency).ThenInclude(a => a.BusinessProfile)
            .Include(t => t.PricingTiers)
            .Include(t => t.Provinces)
            // Khách sạn và bữa ăn để chatbot biết tour nào cho khách tự chọn dịch vụ.
            .Include(t => t.Accommodations)
            .Include(t => t.Timelines).ThenInclude(d => d.Meals))
        .OrderByDescending(t => t.CreatedAt).ThenBy(t => t.Id)
        .Take(take).AsSplitQuery().ToListAsync(ct);

    /// <summary>Số tour đang mở bán công khai (cùng điều kiện với trang "Khám phá tour").</summary>
    public Task<int> PublicCount(CancellationToken ct) => Public(db.Tours.AsNoTracking()).CountAsync(ct);

    /// <summary>
    /// Số đơn đã hoàn thành của từng tour (từ <paramref name="since"/>, null = không giới hạn thời gian).
    /// Chỉ đếm, không đọc thông tin khách; chatbot dùng để xếp hạng "tour được đặt nhiều".
    /// </summary>
    public async Task<Dictionary<int, int>> BookingCounts(IReadOnlyCollection<int> tourIds, DateTime? since, CancellationToken ct)
    {
        if (tourIds.Count == 0) return [];
        var rows = await db.Bookings.AsNoTracking()
            // Cùng cách đếm với mục "Điểm đến nổi bật" ở trang chủ: một lượt đặt = một đơn đã hoàn thành chuyến đi.
            .Where(b => b.TourId != null && tourIds.Contains(b.TourId.Value) && (since == null || b.CreatedAt >= since)
                && b.Status == BookingStatus.Completed)
            .GroupBy(b => b.TourId!.Value)
            .Select(g => new { TourId = g.Key, Count = g.Count() })
            .ToListAsync(ct);
        return rows.ToDictionary(r => r.TourId, r => r.Count);
    }

    /// <summary>Điểm đánh giá công khai (trung bình, số lượt) của từng tour, chỉ tính đánh giá đang hiển thị.</summary>
    public async Task<Dictionary<int, (decimal Average, int Count)>> Ratings(IReadOnlyCollection<int> tourIds, CancellationToken ct)
    {
        if (tourIds.Count == 0) return [];
        var rows = await db.Feedbacks.AsNoTracking()
            .Where(f => f.Status == FeedbackStatus.Visible && f.Booking.TourId != null && tourIds.Contains(f.Booking.TourId.Value))
            .Select(f => new { TourId = f.Booking.TourId!.Value, f.Rating })
            .ToListAsync(ct);
        return rows.GroupBy(r => r.TourId)
            .ToDictionary(g => g.Key, g => (Math.Round((decimal)g.Sum(r => r.Rating) / g.Count(), 1), g.Count()));
    }

    /// <summary>Tour công khai theo danh sách ID (kèm lịch trình, giá, Agency) cho ngữ cảnh chatbot khách vãng lai.</summary>
    public Task<List<Tour>> PublicByIds(IReadOnlyCollection<int> ids, CancellationToken ct) =>
        Public(Details().Include(t => t.Agency).ThenInclude(a => a.BusinessProfile)).AsNoTracking()
            .Where(t => ids.Contains(t.Id)).ToListAsync(ct);

    public Task<Tour?> Find(int id, string? owner, bool publicOnly, CancellationToken ct, bool includeDeleted = false)
    {
        var query = Details();
        if (includeDeleted) query = query.IgnoreQueryFilters();
        query = query.Where(t => t.Id == id);
        if (owner != null) query = query.Where(t => t.AgencyId == owner);
        if (publicOnly) query = Public(query).AsNoTracking();
        return query.SingleOrDefaultAsync(ct);
    }

    public async Task<(List<Tour> Rows, int Total)> List(string? owner, bool publicOnly,
        TourStatus? status, string? search, string? destination,
        decimal? maxPrice, int? headcount, int page, int pageSize, CancellationToken ct,
        string[]? provinceCodes = null)
    {
        var query = db.Tours.AsNoTracking().Include(t => t.Provinces).AsQueryable();
        if (owner != null) query = query.Where(t => t.AgencyId == owner);
        if (publicOnly) query = Public(query);
        if (status != null) query = query.Where(t => t.Status == status);
        if (!string.IsNullOrWhiteSpace(search)) query = query.Where(t => t.Name != null && t.Name.Contains(search));
        if (!string.IsNullOrWhiteSpace(destination)) query = query.Where(t => t.Destination != null && t.Destination.Contains(destination));
        if (provinceCodes is { Length: > 0 }) query = query.Where(t => t.Provinces.Any(p => provinceCodes.Contains(p.ProvinceCode)));
        if (maxPrice != null) query = query.Where(t => t.BasePrice <= maxPrice);
        if (headcount != null) query = query.Where(t => (t.MinGuests == null || t.MinGuests <= headcount) && (t.MaxGuests == null || t.MaxGuests >= headcount));
        var total = await query.CountAsync(ct);
        var rows = await query.OrderByDescending(t => t.CreatedAt).ThenBy(t => t.Id)
            .Skip((page - 1) * pageSize).Take(pageSize).ToListAsync(ct);
        return (rows, total);
    }

    public Task<List<Tour>> PublishedToursByProvinces(string[] provinceCodes, string? excludeAgencyId, CancellationToken ct)
    {
        var query = Public(db.Tours.AsNoTracking()
            .Include(t => t.Agency).ThenInclude(a => a.BusinessProfile)
            .Include(t => t.Provinces))
            .Where(t => t.Provinces.Any(p => provinceCodes.Contains(p.ProvinceCode)));
        if (!string.IsNullOrWhiteSpace(excludeAgencyId))
            query = query.Where(t => t.AgencyId != excludeAgencyId);
        return query.ToListAsync(ct);
    }

    public Task<List<Entities.Service>> EligibleServices(int[] ids, CancellationToken ct) => db.Services.AsNoTracking()
        .Where(s => ids.Contains(s.Id) && s.Status == ServiceStatus.Approved && !s.IsPaused &&
            s.Provider.Status == UserStatus.Active && s.Provider.Role == UserRole.Provider &&
            s.Provider.BusinessProfile != null && s.Provider.BusinessProfile.Status == BusinessProfileStatus.Approved)
        .ToListAsync(ct);

    public async Task<(List<Entities.Service> Rows, int Total)> Catalogue(ServiceCategory? category,
        string? search, int page, int pageSize, CancellationToken ct)
    {
        var query = db.Services.AsNoTracking().Where(s => s.Status == ServiceStatus.Approved && !s.IsPaused &&
            s.Provider.Status == UserStatus.Active && s.Provider.Role == UserRole.Provider &&
            s.Provider.BusinessProfile != null && s.Provider.BusinessProfile.Status == BusinessProfileStatus.Approved);
        if (category != null) query = query.Where(s => s.Category == category);
        if (!string.IsNullOrWhiteSpace(search)) query = query.Where(s => s.Name.Contains(search));
        var total = await query.CountAsync(ct);
        return (await query.OrderBy(s => s.Name).ThenBy(s => s.Id).Skip((page - 1) * pageSize).Take(pageSize).ToListAsync(ct), total);
    }

    public Task<bool> HasVersion(int id, int number, CancellationToken ct) =>
        db.TourVersions.AnyAsync(v => v.TourId == id && v.VersionNumber == number, ct);

    public Task<TourVersion?> Version(int id, int number, CancellationToken ct) => db.TourVersions.AsNoTracking()
        .SingleOrDefaultAsync(v => v.TourId == id && v.VersionNumber == number, ct);

    public async Task<(List<TourVersion> Rows, int Total)> VersionPage(int id, int page, int pageSize, CancellationToken ct)
    {
        var query = db.TourVersions.AsNoTracking().Where(v => v.TourId == id);
        var total = await query.CountAsync(ct);
        // History lists do not load potentially large configuration snapshots.
        var rows = await query.OrderByDescending(v => v.VersionNumber).Skip((page - 1) * pageSize).Take(pageSize)
            .Select(v => new TourVersion { VersionNumber = v.VersionNumber, ChangeLog = v.ChangeLog,
                CreatedBy = v.CreatedBy, Price = v.Price, CreatedAt = v.CreatedAt }).ToListAsync(ct);
        return (rows, total);
    }

    public void Add(Tour tour) => db.Tours.Add(tour);
    public Task<TourDesignRequest?> DesignRequest(string actor, int id, CancellationToken ct) =>
        db.TourDesignRequests.SingleOrDefaultAsync(r => r.Id == id && r.AgencyId == actor, ct);
    public Task<bool> HasRequestTour(int requestId, CancellationToken ct) =>
        db.Tours.IgnoreQueryFilters().AnyAsync(t => t.DesignRequestId == requestId && t.Status != TourStatus.Deleted, ct);
    public Task<List<AgencySupplier>> SuppliersOwnedBy(string actor, int[] ids, CancellationToken ct) =>
        db.AgencySuppliers.AsNoTracking().Where(s => s.AgencyId == actor && ids.Contains(s.Id)).ToListAsync(ct);
    public Task<List<AgencySupplier>> SupplierDirectory(string actor, string? type, string? search, CancellationToken ct) =>
        db.AgencySuppliers.AsNoTracking().Where(s => s.AgencyId == actor && s.Status == AgencySupplier.Active &&
            (type == null || s.SupplierType == type) && (search == null || s.Name.Contains(search) ||
                (s.Area != null && s.Area.Contains(search)) || (s.Address != null && s.Address.Contains(search)) ||
                (s.ContactName != null && s.ContactName.Contains(search)) ||
                (s.ContactPhone != null && s.ContactPhone.Contains(search)) ||
                (s.ContactEmail != null && s.ContactEmail.Contains(search))))
            .OrderBy(s => s.Name).ThenBy(s => s.Id).ToListAsync(ct);
    public Task<AgencySupplier?> Supplier(string actor, int id, CancellationToken ct) =>
        db.AgencySuppliers.SingleOrDefaultAsync(s => s.AgencyId == actor && s.Id == id, ct);
    public void AddSupplier(AgencySupplier supplier) => db.AgencySuppliers.Add(supplier);
    public Task<bool> CodeExists(string code,int exceptId,CancellationToken ct)=>db.Tours.IgnoreQueryFilters().AnyAsync(t=>t.Code==code&&t.Id!=exceptId,ct);
    public void AddVersion(Tour tour, TourVersion version) => tour.Versions.Add(version);
    public void RemoveConfiguration(Tour tour)
    {
        db.TouristAttractions.RemoveRange(tour.Timelines.SelectMany(t => t.Attractions));
        db.TourMeals.RemoveRange(tour.Timelines.SelectMany(t => t.Meals));
        db.TourPricingTiers.RemoveRange(tour.PricingTiers);
        db.TourAccommodations.RemoveRange(tour.Accommodations);
        db.TourTimelines.RemoveRange(tour.Timelines);
        db.TourProvinces.RemoveRange(tour.Provinces);
        tour.PricingTiers.Clear();
        tour.Accommodations.Clear();
        tour.Timelines.Clear();
        tour.Provinces.Clear();
    }
    // One SaveChanges transaction includes the aggregate, children, and immutable history.
    public Task<int> Save(CancellationToken ct) => db.SaveChangesAsync(ct);
}
