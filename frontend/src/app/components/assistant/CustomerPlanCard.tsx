import { BedDouble, Bus, CalendarDays, CheckCircle2, Loader2, MapPin, RefreshCw, Send, Ticket, Users, UtensilsCrossed } from "lucide-react";
import { formatVnd } from "@/app/lib/tourReview";
import type { CustomerPlan } from "@/app/services/openRequests";

/**
 * Phương án AI lên cho khách. Chỉ ghi đích danh điểm tham quan; khách sạn, ăn uống ghi tiêu chuẩn và giá trung bình,
 * không ghi tên nơi nào (công ty lữ hành được chọn sẽ tự chọn nhà cung cấp). Giá trọn gói do hệ thống tính.
 */
export function CustomerPlanCard({ data, latest, busy, sent, onSend, onRegenerate }: {
  data: CustomerPlan;
  /** Chỉ bản mới nhất mới có nút; bản cũ giữ lại để khách so sánh. */
  latest: boolean;
  busy: boolean;
  sent: boolean;
  onSend: () => void;
  onRegenerate: () => void;
}) {
  const { plan, breakdown: b } = data;
  const days = [...(plan.timelines || [])].sort((x, y) => x.dayNumber - y.dayNumber);
  const rows: [string, number][] = [
    [`Chỗ ở (${data.hotelStars} sao, ${b.nights} đêm)`, b.hotel],
    [`Ăn uống (${b.mealCount} bữa trưa, tối${b.nights ? `; ${b.nights} bữa sáng tại khách sạn` : ""})`, b.meals],
    ["Vé tham quan", b.tickets],
    [`Xe (${b.vehicle})`, b.transport],
    ["Bảo hiểm du lịch", b.insurance],
    ["Chi phí tổ chức (hướng dẫn viên, điều hành)", b.organization],
  ];
  return (
    <div className="ai-draft-card">
      <strong>{plan.name}</strong>
      <span className="ai-draft-meta">
        <CalendarDays size={12} aria-hidden="true" /> {plan.durationDays} ngày {plan.durationNights} đêm
        <Users size={12} aria-hidden="true" /> {data.groupSize} khách
        {plan.destination && <><MapPin size={12} aria-hidden="true" /> {plan.destination}</>}
      </span>

      <ol className="ai-draft-days">
        {days.map((day) => (
          <li key={day.dayNumber}>
            <b>Ngày {day.dayNumber}:</b> {day.title}
            {(day.activities || []).map((a) => (
              <span className="ai-draft-service" key={a.name}>
                <Ticket size={12} aria-hidden="true" /> {a.name}
                {a.ticketPriceKind === "estimated" && a.ticketPricePerPerson
                  ? <em className="ai-source platform">vé ~{formatVnd(a.ticketPricePerPerson)}</em>
                  : a.ticketPriceKind === "free" ? <em className="ai-source platform">miễn phí</em> : null}
              </span>
            ))}
          </li>
        ))}
      </ol>

      <div className="ai-plan-standard">
        <span><BedDouble size={12} aria-hidden="true" /> Khách sạn {data.hotelStars} sao, 2 khách/phòng, có bữa sáng (~{formatVnd(b.roomPerNight)}/phòng/đêm)</span>
        <span><UtensilsCrossed size={12} aria-hidden="true" /> Bữa trưa, tối tại nhà hàng địa phương (~{formatVnd(b.mealPerPerson)}/người/bữa)</span>
        <span><Bus size={12} aria-hidden="true" /> {b.vehicle} đưa đón suốt tuyến, có hướng dẫn viên</span>
        <small>Nơi ở, nơi ăn cụ thể do công ty lữ hành bạn chọn sắp xếp theo đúng tiêu chuẩn trên.</small>
      </div>

      <div className="ai-draft-cost">
        <b>Giá trọn gói: {formatVnd(b.total)}/khách</b>
        <table className="ai-plan-table">
          <tbody>
            {rows.filter(([, v]) => v > 0).map(([label, value]) => (
              <tr key={label}><td>{label}</td><td>{formatVnd(value)}</td></tr>
            ))}
            <tr className="total"><td>Tổng mỗi khách</td><td>{formatVnd(b.total)}</td></tr>
          </tbody>
        </table>
      </div>

      {latest && !sent && (
        <small className="ai-plan-hint">Muốn đổi? Cứ nhắn, ví dụ: "thay {days[0]?.activities?.[0]?.name || "điểm A"} bằng chỗ khác", "bỏ …", "khách sạn 4 sao", "đi 4 ngày".</small>
      )}
      {latest && (
        <div className="ai-draft-actions">
          {sent ? (
            <button type="button" className="primary" disabled><CheckCircle2 size={14} aria-hidden="true" /> Đã gửi cho các công ty</button>
          ) : (
            <button type="button" className="primary" onClick={onSend} disabled={busy}>
              {busy ? <Loader2 size={14} className="ai-spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />}
              Gửi phương án này cho các công ty lữ hành
            </button>
          )}
          <button type="button" onClick={onRegenerate} disabled={busy || sent}><RefreshCw size={14} aria-hidden="true" /> Lên phương án khác</button>
        </div>
      )}
    </div>
  );
}
