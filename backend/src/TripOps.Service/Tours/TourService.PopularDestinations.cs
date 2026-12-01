using Microsoft.EntityFrameworkCore;
using TripOps.Data.Enums;

namespace TripOps.Service.Tours;

/// <summary>Một tỉnh/thành và số lượt đặt tour có đi qua tỉnh đó.</summary>
public sealed record PopularDestinationItem(string ProvinceCode, int BookingCount);

public sealed partial class TourService
{
    /// <summary>Xếp hạng tỉnh/thành theo số lượt đặt tour, dùng cho mục "Điểm đến nổi bật" ở trang chủ.</summary>
    public async Task<IReadOnlyList<PopularDestinationItem>> PopularDestinations(int limit, CancellationToken ct)
    {
        limit = Math.Clamp(limit, 1, 34);
        var rows = await db.Bookings.AsNoTracking()
            // Chỉ tính booking đã được khách cam kết (đã cọc trở lên), bỏ đơn chờ/hủy/bị từ chối.
            .Where(b => b.TourId != null && (b.Status == BookingStatus.Deposited || b.Status == BookingStatus.Confirmed
                || b.Status == BookingStatus.Paid || b.Status == BookingStatus.InProgress || b.Status == BookingStatus.Completed))
            .Join(db.TourProvinces.AsNoTracking(), b => b.TourId, p => (int?)p.TourId, (b, p) => p.ProvinceCode)
            .GroupBy(code => code)
            .Select(g => new { ProvinceCode = g.Key, BookingCount = g.Count() })
            .OrderByDescending(x => x.BookingCount)
            .ThenBy(x => x.ProvinceCode)
            .Take(limit)
            .ToListAsync(ct);
        return rows.Select(x => new PopularDestinationItem(x.ProvinceCode, x.BookingCount)).ToList();
    }
}
