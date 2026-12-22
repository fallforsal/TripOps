using Microsoft.EntityFrameworkCore;
using TripOps.Data.Entities;
using TripOps.Data.Enums;

namespace TripOps.Service.Settlements;

// Hoàn tiền ứng (khoản Agency phải trả lại TripOps):
//  - Khách hủy đơn khi Agency đã nhận ứng: Agency trả lại đủ số đã ứng trong RepaymentDays (mặc định 7) ngày.
//    Trả xong, phần phí hủy của Agency (trừ phí sàn) được quyết toán như bình thường.
//    VD tour 100tr, khách hủy mất 20tr, Agency đã nhận ứng 20tr: Agency trả lại 20tr, TripOps quyết toán 20tr − 10% = 18tr.
//  - Agency xin hủy tour đã nhận ứng: phải trả đủ số đã ứng trong AgencyCancelHours (mặc định 48) giờ thì đơn mới được hủy
//    và khách được hoàn 100%. Hết hạn chưa trả: yêu cầu hủy mất hiệu lực, Agency vẫn phải tổ chức tour.
// Các hàm ở đây chỉ thêm/sửa dữ liệu, người gọi tự SaveChanges (dùng chung DbContext với BookingService).
public sealed partial class AgencySettlementService
{
    public const string RepaymentExpired = "expired";
    public const string RepaymentWithdrawn = "withdrawn";
    public const string RepaymentOverdue = "overdue";
    public const string RepaymentDefaulted = "defaulted";

    /// <summary>Tiền ứng Agency (dòng chủ trì) đang giữ của một booking, đọc thẳng từ DB.</summary>
    public async Task<(BookingAgency? Row, decimal Outstanding)> AgencyAdvanceOutstanding(int bookingId, string agencyId, CancellationToken ct)
    {
        var row = await db.BookingAgencies.Include(a => a.Advances).Include(a => a.Repayments)
            .FirstOrDefaultAsync(a => a.BookingId == bookingId && a.AgencyId == agencyId, ct);
        return (row, row is null ? 0 : AdvanceOutstanding(row));
    }

    /// <summary>
    /// Agency xin hủy tour mà đang giữ tiền ứng: mở (hoặc dùng lại) khoản phải hoàn hạn 48 giờ. Trả null khi Agency không giữ đồng ứng nào
    /// (hủy ngay như cũ).
    /// </summary>
    public async Task<AgencyRepayment?> OpenAgencyCancelRepayment(Booking booking, string agencyId, string reason, CancellationToken ct)
    {
        var (row, outstanding) = await AgencyAdvanceOutstanding(booking.Id, agencyId, ct);
        if (row is null || outstanding <= 0) return null;
        var now = UtcNow;
        var open = row.Repayments.FirstOrDefault(r => r.Kind == RepaymentAgencyCancel && r.Status == RepaymentPending);
        if (open is not null)
        {
            open.CancelReason = Truncate(reason, 1000);
            open.UpdatedAt = now;
            return open;
        }
        var repayment = new AgencyRepayment
        {
            BookingAgencyId = row.Id,
            BookingId = booking.Id,
            AgencyId = agencyId,
            Kind = RepaymentAgencyCancel,
            Amount = outstanding,
            Status = RepaymentPending,
            DueAt = now.AddHours(options.AgencyCancelHours),
            CancelReason = Truncate(reason, 1000),
            CreatedAt = now,
            UpdatedAt = now,
        };
        db.AgencyRepayments.Add(repayment);
        db.WorkflowNotifications.Add(new WorkflowNotification
        {
            UserId = agencyId,
            BookingId = booking.Id,
            Message = $"Yêu cầu hủy booking {booking.BookingCode} đang chờ bạn hoàn {Vnd(outstanding)} tiền đã ứng trước " +
                      $"(hạn {VietnamText(repayment.DueAt)}). Đơn chỉ được hủy khi TripOps nhận đủ tiền; quá hạn thì yêu cầu hủy mất hiệu lực " +
                      "và bạn vẫn phải tổ chức tour."
        });
        return repayment;
    }

    /// <summary>
    /// Đơn bị hủy không do Agency (khách hủy, khách quá hạn thanh toán): mỗi Agency đang giữ tiền ứng phải hoàn lại trong 7 ngày.
    /// </summary>
    public async Task OpenCustomerCancelRepayments(Booking booking, CancellationToken ct)
    {
        if (booking.Status != BookingStatus.Cancelled) return;
        var rows = await db.BookingAgencies.Include(a => a.Advances).Include(a => a.Repayments)
            .Where(a => a.BookingId == booking.Id).ToListAsync(ct);
        var now = UtcNow;
        foreach (var row in rows)
        {
            // Agency đang xin hủy (chờ hoàn tiền ứng) mà đơn đã bị hủy theo đường khác: yêu cầu xin hủy không còn ý nghĩa.
            foreach (var pending in row.Repayments.Where(r => r.Kind == RepaymentAgencyCancel && r.Status == RepaymentPending))
            {
                pending.Status = RepaymentWithdrawn;
                pending.Note = "Đơn đã bị hủy theo yêu cầu khác.";
                pending.UpdatedAt = now;
            }
            var outstanding = AdvanceOutstanding(row);
            if (outstanding <= 0 || row.Repayments.Any(r => r.Kind == RepaymentCustomerCancel && r.Status != RepaymentWithdrawn)) continue;
            var repayment = new AgencyRepayment
            {
                BookingAgencyId = row.Id,
                BookingId = booking.Id,
                AgencyId = row.AgencyId,
                Kind = RepaymentCustomerCancel,
                Amount = outstanding,
                Status = RepaymentPending,
                DueAt = now.AddDays(options.RepaymentDays),
                CreatedAt = now,
                UpdatedAt = now,
            };
            db.AgencyRepayments.Add(repayment);
            db.WorkflowNotifications.Add(new WorkflowNotification
            {
                UserId = row.AgencyId,
                BookingId = booking.Id,
                Message = $"Booking {booking.BookingCode} đã bị hủy. Bạn cần hoàn lại {Vnd(outstanding)} tiền đã ứng trước cho TripOps " +
                          $"trước {VietnamText(repayment.DueAt)}. Sau khi nhận đủ, TripOps quyết toán phần phí hủy của bạn (trừ phí sàn). " +
                          "Quá hạn chưa hoàn: TripOps giữ tiền ký quỹ và khóa tài khoản."
            });
        }
    }
}
