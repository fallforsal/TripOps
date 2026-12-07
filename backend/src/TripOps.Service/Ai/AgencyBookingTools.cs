using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using TripOps.Data;
using TripOps.Data.Entities;
using TripOps.Data.Enums;

namespace TripOps.Service.Ai;

/// <summary>
/// Công cụ CHỈ ĐỌC cho trợ lý AI của Agency: tra cứu booking của chính Agency đang đăng nhập.
/// Quyền được kiểm tra ở đây (lọc theo agencyId lấy từ phiên đăng nhập), không dựa vào lời dặn trong prompt:
/// AI không thể đọc booking của Agency khác dù được yêu cầu. Không trả số điện thoại, email, CCCD của khách.
/// </summary>
public sealed class AgencyBookingTools(TripOpsDbContext db)
{
    public const int MaxRows = 15;
    private static readonly TimeSpan Vietnam = TimeSpan.FromHours(7);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public static readonly JsonArray Definitions = JsonNode.Parse("""
        [
          {
            "type": "function",
            "function": {
              "name": "list_my_bookings",
              "description": "Liệt kê booking của Agency đang đăng nhập (tối đa 15), lọc theo ngày khởi hành và trạng thái. Trả về mã booking, tour, ngày khởi hành, số khách, trạng thái, thanh toán, đợt thu chưa trả kế tiếp, đã phân hướng dẫn viên chưa.",
              "parameters": {
                "type": "object",
                "properties": {
                  "departure_from": { "type": "string", "description": "Ngày khởi hành từ (yyyy-MM-dd, giờ Việt Nam)." },
                  "departure_to": { "type": "string", "description": "Ngày khởi hành đến (yyyy-MM-dd)." },
                  "status": { "type": "string", "enum": ["Pending", "Confirmed", "InProgress", "Completed", "Cancelled", "Rejected"], "description": "Trạng thái booking. Pending = chờ Agency duyệt." },
                  "unpaid_only": { "type": "boolean", "description": "true = chỉ booking còn đợt thu chưa trả (cọc hoặc phần còn lại)." },
                  "without_guide_only": { "type": "boolean", "description": "true = chỉ booking chưa phân hướng dẫn viên." }
                },
                "additionalProperties": false
              }
            }
          },
          {
            "type": "function",
            "function": {
              "name": "get_my_booking",
              "description": "Xem chi tiết một booking của Agency theo mã booking (vd BK261201093015482): các đợt thu, hướng dẫn viên, sự cố, yêu cầu hoàn tiền, quyết toán phần của Agency.",
              "parameters": {
                "type": "object",
                "properties": { "booking_code": { "type": "string", "description": "Mã booking." } },
                "required": ["booking_code"],
                "additionalProperties": false
              }
            }
          }
        ]
        """)!.AsArray();

    public async Task<string> Run(string agencyId, string name, string arguments, CancellationToken ct)
    {
        JsonObject args;
        try { args = JsonNode.Parse(string.IsNullOrWhiteSpace(arguments) ? "{}" : arguments) as JsonObject ?? []; }
        catch (JsonException) { args = []; }
        object result = name switch
        {
            "list_my_bookings" => await List(agencyId, Date(args["departure_from"]), Date(args["departure_to"]), Text(args["status"]),
                Bool(args["unpaid_only"]), Bool(args["without_guide_only"]), ct),
            "get_my_booking" => await Detail(agencyId, Text(args["booking_code"]) ?? "", ct) ?? (object)new { error = "Không tìm thấy booking này trong các booking của bạn." },
            _ => new { error = "Công cụ không tồn tại." },
        };
        return JsonSerializer.Serialize(result, Json);
    }

    private IQueryable<Booking> Mine(string agencyId) => db.Bookings.AsNoTracking()
        .Where(b => b.Tour != null && (b.Tour.AgencyId == agencyId || b.BookingAgencies.Any(a => a.AgencyId == agencyId)));

    public async Task<object> List(string agencyId, DateOnly? from, DateOnly? to, string? status, bool unpaidOnly, bool withoutGuideOnly, CancellationToken ct)
    {
        var query = Mine(agencyId);
        if (from is { } f) { var start = f.ToDateTime(TimeOnly.MinValue); query = query.Where(b => b.StartDate >= start); }
        if (to is { } t) { var end = t.ToDateTime(TimeOnly.MaxValue); query = query.Where(b => b.StartDate <= end); }
        if (Enum.TryParse<BookingStatus>(status, true, out var s)) query = query.Where(b => b.Status == s);
        if (unpaidOnly) query = query.Where(b => b.PaymentRequests.Any(p => p.Status == PaymentRequestStatus.Pending || p.Status == PaymentRequestStatus.Overdue));
        if (withoutGuideOnly) query = query.Where(b => !b.AssignedGuides.Any());
        var rows = await query.OrderBy(b => b.StartDate).ThenBy(b => b.Id).Take(MaxRows)
            .Select(b => new
            {
                b.BookingCode, Tour = b.Tour!.Name, b.StartDate, b.Status, b.PaymentStatus, b.TotalAmount,
                Guests = b.Participants.Count(p => p.Status == null || p.Status != "CANCELLED"),
                Guides = b.AssignedGuides.Count(),
                Next = b.PaymentRequests.Where(p => p.Status == PaymentRequestStatus.Pending || p.Status == PaymentRequestStatus.Overdue)
                    .OrderBy(p => p.DueAt).Select(p => new { p.Stage, p.Amount, p.CreditAmount, p.DueAt, p.Status }).FirstOrDefault(),
            }).ToListAsync(ct);
        return new
        {
            count = rows.Count,
            truncated = rows.Count == MaxRows,
            bookings = rows.Select(r => new
            {
                code = r.BookingCode, tour = r.Tour, departure = Day(r.StartDate), status = r.Status?.ToString(),
                payment = r.PaymentStatus?.ToString(), total_vnd = r.TotalAmount, guests = r.Guests, guide_assigned = r.Guides > 0,
                next_payment = r.Next is null ? null : new
                {
                    stage = Stage(r.Next.Stage), amount_vnd = Math.Max(0, r.Next.Amount - r.Next.CreditAmount),
                    due = Moment(r.Next.DueAt), overdue = r.Next.Status == PaymentRequestStatus.Overdue,
                },
            }),
        };
    }

    public async Task<object?> Detail(string agencyId, string code, CancellationToken ct)
    {
        code = code.Trim();
        if (code.Length is 0 or > 50) return null;
        var b = await Mine(agencyId).Where(x => x.BookingCode == code)
            .Select(x => new
            {
                x.BookingCode, Tour = x.Tour!.Name, x.StartDate, x.Status, x.PaymentStatus, x.TotalAmount, x.CancelReason,
                Guests = x.Participants.Count(p => p.Status == null || p.Status != "CANCELLED"),
                CheckedIn = x.Participants.Count(p => p.AttendanceStatus == AttendanceStatus.CheckedIn),
                Payments = x.PaymentRequests.OrderBy(p => p.DueAt).Select(p => new { p.Stage, p.Amount, p.CreditAmount, p.DueAt, p.Status, p.PaidAt }).ToList(),
                Guides = x.AssignedGuides.Select(g => new { g.Guide.Name, g.Role }).ToList(),
                Incidents = x.Incidents.Select(i => new { i.Title, i.IncidentType, i.CreatedAt, i.ResolvedAt }).ToList(),
                Refunds = x.RefundRequests.Select(r => new { r.Status, r.ApprovedRefundAmount }).ToList(),
                Share = x.BookingAgencies.Where(a => a.AgencyId == agencyId)
                    .Select(a => new { a.IsHost, a.FinalAmount, a.FeePercent, a.NetPayout, a.SettlementStatus, a.PayoutNote }).FirstOrDefault(),
            }).FirstOrDefaultAsync(ct);
        if (b is null) return null;
        return new
        {
            code = b.BookingCode, tour = b.Tour, departure = Day(b.StartDate), status = b.Status?.ToString(),
            payment = b.PaymentStatus?.ToString(), total_vnd = b.TotalAmount, cancel_reason = b.CancelReason,
            guests = b.Guests, checked_in = b.CheckedIn,
            payments = b.Payments.Select(p => new
            {
                stage = Stage(p.Stage), amount_vnd = Math.Max(0, p.Amount - p.CreditAmount), due = Moment(p.DueAt),
                status = p.Status?.ToString(), paid_at = Moment(p.PaidAt),
            }),
            guides = b.Guides.Select(g => new { name = g.Name, role = g.Role }),
            incidents = b.Incidents.Select(i => new { title = i.Title, type = i.IncidentType, reported = Moment(i.CreatedAt), resolved = i.ResolvedAt != null }),
            refunds = b.Refunds.Select(r => new { status = r.Status.ToString(), approved_vnd = r.ApprovedRefundAmount }),
            my_share = b.Share is null ? null : new
            {
                host = b.Share.IsHost == true, amount_vnd = b.Share.FinalAmount, fee_percent = b.Share.FeePercent,
                net_payout_vnd = b.Share.NetPayout, settlement = b.Share.SettlementStatus?.ToString(), note = b.Share.PayoutNote,
            },
        };
    }

    private static string Day(DateTime date) => date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    private static string? Moment(DateTime? utc) => utc is { } v
        ? new DateTimeOffset(DateTime.SpecifyKind(v, DateTimeKind.Utc)).ToOffset(Vietnam).ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture)
        : null;
    private static string Stage(string? stage) => stage switch
    {
        "deposit" => "đặt cọc",
        "balance" => "phần còn lại",
        null or "" => "thanh toán",
        _ when stage.StartsWith("fee:", StringComparison.Ordinal) => "phụ thu",
        _ => stage,
    };
    private static string? Text(JsonNode? node) => node is JsonValue v && v.TryGetValue<string>(out var s) && !string.IsNullOrWhiteSpace(s) ? s.Trim() : null;
    private static bool Bool(JsonNode? node) => node is JsonValue v && v.TryGetValue<bool>(out var b) && b;
    private static DateOnly? Date(JsonNode? node) =>
        DateOnly.TryParseExact(Text(node), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;

    /// <summary>Hôm nay theo giờ Việt Nam, để AI hiểu "tuần này", "ngày mai".</summary>
    public static string Today(DateTime utcNow) =>
        new DateTimeOffset(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc)).ToOffset(Vietnam).ToString("yyyy-MM-dd (dddd)", CultureInfo.GetCultureInfo("vi-VN"));
}
