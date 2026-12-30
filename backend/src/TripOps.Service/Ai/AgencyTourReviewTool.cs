using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using TripOps.Data;
using TripOps.Data.Enums;
using TripOps.Service.Tours;

namespace TripOps.Service.Ai;

/// <summary>
/// Công cụ "review_tour" của trợ lý Agency: kiểm tra một tour của chính Agency (theo mã/tên) hoặc khung tour vừa soạn
/// trong khung chat, và tính giá tạm tính theo số khách. Kiểm tra và tính tiền do TourReviewService (code) làm;
/// AI chỉ trình bày lại kết quả và hỏi Agency các khoản còn thiếu.
/// </summary>
public sealed class AgencyTourReviewTool(TripOpsDbContext db, TourService tours, TourReviewService review)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public static readonly JsonObject Definition = JsonNode.Parse("""
        {
          "type": "function",
          "function": {
            "name": "review_tour",
            "description": "Kiểm tra tour trước khi đăng (thiếu ngày, thiếu bữa, thiếu đêm nghỉ, ngày quá dày, nhà cung cấp không hợp lệ hoặc thiếu chỗ, giá thấp hơn chi phí) và tính GIÁ TẠM TÍNH theo số khách từ giá nhà cung cấp. Dùng cho tour của chính Agency (mã hoặc tên) hoặc khung tour vừa soạn trong khung chat. Gọi lại với extra_costs khi Agency cho biết giá xe, vé tham quan, hướng dẫn viên, bảo hiểm.",
            "parameters": {
              "type": "object",
              "properties": {
                "tour": { "type": "string", "description": "Mã tour (vd DL3N2D) hoặc tên tour của Agency. Bỏ trống = khung tour AI vừa soạn trong khung chat." },
                "group_sizes": { "type": "array", "items": { "type": "integer" }, "description": "Các cỡ đoàn muốn thử giá, tối đa 5, vd [10, 20, 30]. Bỏ trống = số khách tối thiểu, giữa, tối đa của tour." },
                "margin_percent": { "type": "number", "description": "Lợi nhuận mong muốn trên chi phí (%). Mặc định 20." },
                "extra_costs": {
                  "type": "array",
                  "description": "Các khoản hệ thống chưa có giá do Agency cung cấp trong hội thoại.",
                  "items": {
                    "type": "object",
                    "properties": {
                      "key": { "type": "string", "enum": ["transport", "tickets", "guide", "insurance", "other"], "description": "transport = xe, tickets = vé tham quan, guide = hướng dẫn viên, insurance = bảo hiểm, other = khoản khác." },
                      "name": { "type": "string", "description": "Tên khoản (bắt buộc với other)." },
                      "unit": { "type": "string", "enum": ["per_group", "per_person", "per_group_day", "per_person_day"], "description": "per_group = cả đoàn cả tour; per_person = mỗi khách; per_group_day = cả đoàn mỗi ngày; per_person_day = mỗi khách mỗi ngày." },
                      "amount": { "type": "number", "description": "Số tiền VND theo đơn vị trên." },
                      "excluded": { "type": "boolean", "description": "true = Agency nói khoản này không bao gồm trong giá tour." }
                    },
                    "required": ["key"],
                    "additionalProperties": false
                  }
                }
              },
              "additionalProperties": false
            }
          }
        }
        """)!.AsObject();

    public async Task<string> Run(string agencyId, TourConfiguration? draft, string arguments, CancellationToken ct)
    {
        JsonObject args;
        try { args = JsonNode.Parse(string.IsNullOrWhiteSpace(arguments) ? "{}" : arguments) as JsonObject ?? []; }
        catch (JsonException) { args = []; }

        var wanted = Text(args["tour"]);
        TourConfiguration? configuration;
        string? code = null;
        if (wanted is null)
        {
            configuration = draft;
            if (configuration is null)
                return Serialize(new { error = "Chưa biết tour nào: hỏi Agency mã hoặc tên tour, hoặc gợi ý bấm \"Lên thiết kế tour\" để AI soạn khung tour." });
        }
        else
        {
            var matches = await db.Tours.AsNoTracking()
                .Where(t => t.AgencyId == agencyId && t.Status != TourStatus.Deleted && (t.Code == wanted || (t.Name != null && t.Name.Contains(wanted))))
                .OrderByDescending(t => t.Code == wanted).ThenByDescending(t => t.UpdatedAt)
                .Select(t => new { t.Id, t.Code, t.Name }).Take(6).ToListAsync(ct);
            if (matches.Count == 0)
                return Serialize(new { error = $"Không tìm thấy tour \"{wanted}\" trong các tour của Agency." });
            var exact = matches.FirstOrDefault(m => m.Code == wanted);
            if (exact is null && matches.Count > 1)
                return Serialize(new { error = "Có nhiều tour khớp, hãy hỏi Agency chọn một mã tour.", tours = matches.Select(m => new { code = m.Code, name = m.Name }) });
            var pick = exact ?? matches[0];
            configuration = (await tours.Get(agencyId, pick.Id, false, ct)).Configuration;
            code = pick.Code;
        }

        var extras = (args["extra_costs"] as JsonArray ?? []).OfType<JsonObject>().Take(20).Select(e => new TourExtraCostInput(
            Text(e["key"]) ?? "other",
            Text(e["name"]),
            Text(e["unit"]) is "per_person" or "per_group_day" or "per_person_day" ? Text(e["unit"])! : "per_group",
            Math.Max(0m, Number(e["amount"]) ?? 0m),
            e["excluded"] is JsonValue x && x.TryGetValue<bool>(out var excluded) && excluded)).ToArray();
        var sizes = (args["group_sizes"] as JsonArray ?? []).Select(n => (int?)Number(n)).OfType<int>().ToArray();
        var margin = Math.Clamp(Number(args["margin_percent"]) ?? 20m, 0m, 200m);

        var result = await review.Review(agencyId, new TourReviewRequest(configuration, sizes, margin, extras, Explain: false), ct);
        var e2 = result.Estimate;
        return Serialize(new
        {
            tour = new { code, name = configuration.Name, days = configuration.DurationDays, nights = configuration.DurationNights,
                price_per_guest_vnd = TourReviewService.CurrentPrice(configuration), min_guests = configuration.MinGuests, max_guests = configuration.MaxGuests },
            issues = result.Issues.Take(20).Select(i => new { severity = i.Severity, message = i.Message }),
            provisional = e2.Provisional,
            fee_percent = e2.FeePercent,
            margin_percent = e2.MarginPercent,
            scenarios = e2.Scenarios.Select(s => new
            {
                guests = s.Guests, total_cost_vnd = s.TotalCost, cost_per_guest_vnd = s.CostPerGuest,
                suggested_price_per_guest_vnd = s.SuggestedPricePerGuest, agency_net_per_guest_vnd = s.AgencyNetPerGuest, below_cost = s.BelowCost,
            }),
            known_costs_for_guests = e2.ReferenceGuests,
            known_costs = e2.Items.Take(20).Select(i => new { name = i.Name, day = i.Day, quantity = i.Quantity, unit = i.Unit, unit_cost_vnd = i.UnitCost, total_vnd = i.Total, source = i.Source, note = i.Note }),
            missing = e2.Missing.Select(m => m.Name),
            assumptions = e2.Assumptions,
        });
    }

    private static string Serialize(object value) => JsonSerializer.Serialize(value, Json);
    private static string? Text(JsonNode? node) => node is JsonValue v && v.TryGetValue<string>(out var s) && !string.IsNullOrWhiteSpace(s) ? s.Trim() : null;
    private static decimal? Number(JsonNode? node) => node is JsonValue v && v.TryGetValue<decimal>(out var d) ? d : null;
}
