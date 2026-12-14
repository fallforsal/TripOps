import { useState, type FormEvent } from "react";
import { BedDouble, CalendarDays, CheckCircle2, Loader2, MapPin, RefreshCw, Send, SquarePen, Users, UtensilsCrossed } from "lucide-react";
import type { TourConfiguration } from "@/app/services/wf02Tours";
import { AI_TOUR_MAX_DAYS, AI_TOUR_MAX_GUESTS, type AiTourDraftRequest } from "@/app/services/aiTourDraft";
import { briefViolations } from "@/app/lib/aiTourBrief";
import { formatVnd, type TourCostEstimate } from "@/app/lib/tourReview";

/**
 * UC-038: form trong khung chat AI để Agency nhập điểm đến, số ngày, số khách và (tùy chọn) "Mô tả thêm".
 * Mô tả thêm gồm lựa chọn nhanh theo nhóm + ô "Bắt buộc có" / "Tránh" / "Ghi chú khác", ghép thành các dòng "Nhãn: nội dung"
 * để AI áp dụng đúng từng loại yêu cầu. Ô nhập là giao diện vẽ sẵn; AI chỉ chạy khi Agency bấm "Tạo".
 */
export function AiTourDesignForm({
  initial,
  disabled,
  onSubmit,
}: {
  initial?: AiTourDraftRequest;
  disabled: boolean;
  onSubmit: (request: AiTourDraftRequest) => void;
}) {
  const [destination, setDestination] = useState(initial?.destination ?? "");
  const [days, setDays] = useState(String(initial?.durationDays ?? 3));
  // "Mô tả khác": Agency gõ tự do yêu cầu thêm (nơi phải đi, nơi cần tránh, ăn uống, giờ khởi hành...). Bấm "Tạo lại" giữ mô tả cũ.
  const [note, setNote] = useState(initial?.style ?? "");
  const [guests, setGuests] = useState(initial?.groupSize ? String(initial.groupSize) : "");
  const [problem, setProblem] = useState("");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const place = destination.trim();
    const count = Number(days);
    if (!place) return setProblem("Vui lòng nhập điểm đến.");
    if (!Number.isInteger(count) || count < 1 || count > AI_TOUR_MAX_DAYS)
      return setProblem(`Số ngày phải từ 1 đến ${AI_TOUR_MAX_DAYS}.`);
    const size = Number(guests);
    if (!guests.trim() || !Number.isInteger(size) || size < 1 || size > AI_TOUR_MAX_GUESTS)
      return setProblem(`Số khách phải từ 1 đến ${AI_TOUR_MAX_GUESTS}.`);
    setProblem("");
    onSubmit({ destination: place, durationDays: count, groupSize: size, style: note.trim() || null });
  };

  return (
    <form className="ai-design-form" onSubmit={submit} noValidate>
      <label>
        <span>Điểm đến <b aria-hidden="true">*</b></span>
        <input
          value={destination}
          onChange={(e) => setDestination(e.target.value.slice(0, 255))}
          placeholder="Ví dụ: Đà Lạt"
          disabled={disabled}
          required
        />
      </label>
      <label>
        <span>Số ngày <b aria-hidden="true">*</b></span>
        <input
          type="number"
          min={1}
          max={AI_TOUR_MAX_DAYS}
          value={days}
          onChange={(e) => setDays(e.target.value)}
          disabled={disabled}
          required
        />
      </label>
      <label>
        <span>Số khách <b aria-hidden="true">*</b></span>
        <input
          type="number"
          min={1}
          max={AI_TOUR_MAX_GUESTS}
          value={guests}
          onChange={(e) => setGuests(e.target.value)}
          placeholder="Ví dụ: 40"
          disabled={disabled}
          required
        />
      </label>
      <label>
        <span>Mô tả khác</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 2000))}
          placeholder="Điểm tham quan mong muốn,...."
          rows={3}
          disabled={disabled}
        />
      </label>
      {problem && <p className="ai-design-problem" role="alert">{problem}</p>}
      <button type="submit" disabled={disabled}>
        {disabled ? <Loader2 size={14} className="ai-spin" aria-hidden="true" /> : null}
        Tạo
      </button>
    </form>
  );
}

const MEAL_LABEL: Record<string, string> = { breakfast: "Sáng", lunch: "Trưa", dinner: "Tối" };

type ServiceItem = { supplierSource?: string | null; serviceId?: number | null; agencySupplierId?: number | null };

/** Nguồn của chỗ ở/nhà hàng AI chọn: đối tác đã liên kết → trên TripOps → bên ngoài (cần xác minh). */
function SourceBadge({ item }: { item: ServiceItem }) {
  if (item.supplierSource === "PLATFORM_PARTNER" || item.serviceId) return <em className="ai-source platform">trên TripOps</em>;
  if (item.agencySupplierId) return <em className="ai-source own">đối tác của bạn</em>;
  return <em className="ai-source outside">bên ngoài, cần xác minh</em>;
}

/** Thẻ tóm tắt khung tour AI vừa soạn, kèm "Mở để chỉnh sửa" và "Tạo lại". */
export function AiTourDraftCard({
  draft,
  style,
  busy,
  saving,
  savedTourId,
  estimate,
  onOpen,
  onRegenerate,
  audience = "agency",
  sent = false,
}: {
  /** "customer": khách xem phương án, bấm gửi cho các công ty lữ hành thay vì tạo tour. */
  audience?: "agency" | "customer";
  /** Khách đã gửi phương án này thành yêu cầu mở. */
  sent?: boolean;
  draft: TourConfiguration;
  /** "Mô tả thêm" đã gửi cho AI, để cảnh báo mục bắt buộc còn thiếu / mục cần tránh vẫn có. */
  style?: string | null;
  busy: boolean;
  saving: boolean;
  savedTourId?: number;
  estimate?: TourCostEstimate;
  onOpen: () => void;
  onRegenerate: () => void;
}) {
  const days = [...(draft.timelines || [])].sort((a, b) => a.dayNumber - b.dayNumber);
  const highlights = (draft.highlights || "").split("\n").filter(Boolean).slice(0, 3);
  const violations = briefViolations(style, draft);
  return (
    <div className="ai-draft-card">
      <strong>{draft.name}</strong>
      <span className="ai-draft-meta">
        <CalendarDays size={12} aria-hidden="true" /> {draft.durationDays} ngày {draft.durationNights} đêm
        {draft.maxGuests ? (
          <>
            <Users size={12} aria-hidden="true" /> {draft.maxGuests} khách
          </>
        ) : null}
        {draft.destination && (
          <>
            <MapPin size={12} aria-hidden="true" /> {draft.destination}
          </>
        )}
      </span>
      {(violations.missing.length > 0 || violations.forbidden.length > 0) && (
        <p className="ai-draft-warning" role="status">
          {violations.missing.length > 0 && <>Chưa có trong lịch trình: {violations.missing.join(", ")}. </>}
          {violations.forbidden.length > 0 && <>Vẫn có mục cần tránh: {violations.forbidden.join(", ")}. </>}
          Bấm "Tạo lại" hoặc sửa khi mở tour.
        </p>
      )}
      <ol className="ai-draft-days">
        {days.map((day) => (
          <li key={day.dayNumber}>
            <b>Ngày {day.dayNumber}:</b> {day.title}
            {day.activities?.length ? <small> · {day.activities.length} hoạt động</small> : null}
            {(day.accommodations || []).filter((a) => a.isDefault !== false).map((a) => (
              <span className="ai-draft-service" key={`stay-${a.hotelName}`}>
                <BedDouble size={12} aria-hidden="true" /> {a.hotelName}
                {a.nightsCount > 1 ? ` (${a.nightsCount} đêm)` : ""} <SourceBadge item={a} />
              </span>
            ))}
            {(day.meals || []).filter((m) => m.isDefault !== false).map((m) => (
              <span className="ai-draft-service" key={`meal-${m.mealType}`}>
                <UtensilsCrossed size={12} aria-hidden="true" /> {MEAL_LABEL[m.mealType] ?? m.mealType}: {m.restaurantName} <SourceBadge item={m} />
              </span>
            ))}
          </li>
        ))}
      </ol>
      {highlights.length > 0 && (
        <ul className="ai-draft-highlights">
          {highlights.map((item) => <li key={item}>{item}</li>)}
        </ul>
      )}

      {estimate && (() => {
        const scenario = estimate.scenarios.find((s) => s.guests === draft.maxGuests) ?? estimate.scenarios[0];
        const tickets = estimate.items.filter((item) => item.category === "Vé tham quan");
        const part = (category: string) => estimate.items.filter((item) => item.category === category)
          .reduce((sum, item) => sum + item.total, 0) / (scenario?.guests || 1);
        const parts = [["Chỗ ở", part("Khách sạn")], ["Ăn uống", part("Ăn uống")], ["Vé tham quan", part("Vé tham quan")]]
          .filter(([, amount]) => Number(amount) > 0).map(([label, amount]) => `${label} ${formatVnd(Number(amount))}`);
        if (audience === "customer") return scenario && scenario.suggestedPricePerGuest > 0 ? (
          <div className="ai-draft-cost">
            <b>Giá tham khảo: {formatVnd(scenario.suggestedPricePerGuest)}/khách</b>
            <small>{parts.join(" + ")}/khách, đã cộng chi phí tổ chức.</small>
            <small>Hệ thống tính từ giá dịch vụ trên TripOps. Các công ty lữ hành sẽ gửi báo giá thực tế để bạn chọn.</small>
            {estimate.missing.length > 0 && <small>Chưa tính: {estimate.missing.map((item) => item.name).join(", ")}.</small>}
          </div>
        ) : (
          <div className="ai-draft-cost"><small>Chưa đủ giá dịch vụ để tính giá tham khảo. Các công ty lữ hành sẽ báo giá cho bạn.</small></div>
        );
        return scenario && scenario.costPerGuest > 0 ? (
          <div className="ai-draft-cost">
            <b>Chi phí đã tính: {formatVnd(scenario.costPerGuest)}/khách</b>
            <small>{parts.join(" + ")}/khách.</small>
            <b>Giá tour nháp người lớn: {formatVnd(scenario.suggestedPricePerGuest)}/khách</b>
            <small>Trẻ em 2–11 tuổi: {formatVnd(Math.round(scenario.suggestedPricePerGuest * 0.8))}/khách (giảm 20%).</small>
            <small>Giá gợi ý đã cộng lợi nhuận {estimate.marginPercent}% và phí sàn {estimate.feePercent}%; Agency có thể sửa khi mở tour.</small>
            {tickets.some((item) => item.source === "AI ước tính") && <small>Giá vé AI ước tính; cần xác nhận với điểm tham quan.</small>}
            {estimate.missing.length > 0 && <small>Chưa tính: {estimate.missing.map((item) => item.name).join(", ")}. Cần xác nhận trước khi chốt giá bán.</small>}
          </div>
        ) : null;
      })()}

      <div className="ai-draft-actions">
        {audience === "customer" ? (
          sent ? (
            <button type="button" className="primary" disabled>
              <CheckCircle2 size={14} aria-hidden="true" /> Đã gửi cho các công ty
            </button>
          ) : (
            <button type="button" className="primary" onClick={onOpen} disabled={busy || saving}>
              <Send size={14} aria-hidden="true" /> Gửi phương án này cho các công ty lữ hành
            </button>
          )
        ) : savedTourId ? (
          <button type="button" className="primary" onClick={onOpen}>
            <SquarePen size={14} aria-hidden="true" /> Đã lưu nháp, mở lại
          </button>
        ) : (
          <button type="button" className="primary" onClick={onOpen} disabled={busy || saving}>
            {saving ? <Loader2 size={14} className="ai-spin" aria-hidden="true" /> : <SquarePen size={14} aria-hidden="true" />}
            Tạo tour
          </button>
        )}
        <button type="button" onClick={onRegenerate} disabled={busy || saving || sent}>
          <RefreshCw size={14} aria-hidden="true" /> Tạo lại
        </button>
      </div>
    </div>
  );
}
