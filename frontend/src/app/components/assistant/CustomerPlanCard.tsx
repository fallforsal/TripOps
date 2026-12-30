import { CalendarDays, CheckCircle2, Loader2, MapPin, RefreshCw, Send, Ticket, Users } from "lucide-react";
import { formatVnd } from "@/app/lib/tourReview";
import { LONG_DISTANCE_PRICE_NOTE } from "@/app/lib/travelDistance";
import type { CustomerPlan } from "@/app/services/openRequests";

/**
 * Phương án AI lên cho khách: chỉ lộ trình (tên điểm theo từng ngày, không ghi giờ) và giá tổng dự kiến.
 * Không hiện giá vé từng điểm, tiêu chuẩn khách sạn/ăn uống/xe hay cách chia giá.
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
              </span>
            ))}
          </li>
        ))}
      </ol>

      <div className="ai-draft-cost">
        <b>Giá tổng dự kiến: {formatVnd(b.total)}/khách</b>
        {data.budgetPerPerson > 0 && b.total > data.budgetPerPerson && (
          <small className="ai-plan-over">
            Vượt ngân sách {formatVnd(data.budgetPerPerson)}/khách khoảng {formatVnd(b.total - data.budgetPerPerson)}
          </small>
        )}
        <small className="ai-plan-hint">{LONG_DISTANCE_PRICE_NOTE}</small>
      </div>

      {latest && !sent && (
        <small className="ai-plan-hint">Muốn đổi? Nhắn bên dưới, ví dụ: "đổi {days[0]?.activities?.[0]?.name || "điểm A"} thành …", "bỏ …", "thêm … vào ngày 2", "khách sạn 4 sao", "đi 4 ngày".</small>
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
