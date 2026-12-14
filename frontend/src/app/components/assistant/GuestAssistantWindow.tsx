import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { MapPin, RotateCcw, Send, Sparkles, Users, X } from "lucide-react";
import { useAuth } from "@/app/contexts/AuthContext";
import { ApiError } from "@/app/lib/http";
import { askAgencyAssistant, askGuestAssistant, type AiTourCard } from "@/app/services/aiAssistant";
import type { TourConfiguration } from "@/app/services/wf02Tours";
import { aiAttractionOption, aiHotelOptions, aiMealOptions, openAiDraftEditor, previewAiTour, reviewAiDraft, saveAiTour, withAiSuggestedPrices, type AiHotelOption, type AiMealOption, type AiTourDraftRequest } from "@/app/services/aiTourDraft";
import { AiTourDesignForm, AiTourDraftCard } from "./AiTourDesigner";
import { OpenRequestSendForm, type OpenRequestSendValues } from "./OpenRequestSendForm";
import { customerAiPlan, sendOpenRequest } from "@/app/services/openRequests";
import { mealChangeTarget, mealTypeReply, replaceDraftMeal, selectedMealOption, type MealTarget } from "@/app/lib/aiDraftMealEdit";
import { attractionChangeTarget, replaceAttractionReference, replaceDraftAttraction, type AttractionChange } from "@/app/lib/aiDraftAttractionEdit";
import type { TourCostEstimate } from "@/app/lib/tourReview";
import { nextTourContext } from "@/app/lib/guestTourContext";

interface Turn {
  id: number;
  role: "user" | "assistant";
  content: string;
  tours?: AiTourCard[];
  offline?: boolean;
  /** Lượt thuộc phần soạn tour: chỉ hiển thị, không gửi vào chatbot. */
  local?: boolean;
  /** UC-038 (chỉ Agency): ô nhập thông tin tour, hoặc khung tour AI vừa soạn. Không gửi vào chatbot. */
  design?: { kind: "form"; initial?: AiTourDraftRequest }
    | { kind: "draft"; request: AiTourDraftRequest; draft: TourConfiguration; estimate?: TourCostEstimate; savedTourId?: number; sentRequestId?: number }
    /** Khách: form xác nhận gửi phương án (turn nguồn ở sourceId) thành yêu cầu mở. */
    | { kind: "send"; sourceId: number };
  /** Khách đã gửi yêu cầu mở: nút xem yêu cầu. */
  openRequestId?: number;
  hotelOptions?: AiHotelOption[];
  mealOptions?: AiMealOption[];
  mealChoiceDay?: number;
  targetMeal?: MealTarget;
  targetDraftId?: number;
}

const WELCOME =
  "Xin chào! Mình là Trợ lý TripOps. Mình có thể gợi ý tour theo điểm đến, ngân sách, số người và giải thích cách đặt tour, thanh toán, chính sách hủy.";

const CUSTOMER_WELCOME =
  "Xin chào! Mình có thể gợi ý tour có sẵn, giải thích đặt tour, thanh toán, chính sách hủy. Đi theo đoàn mà chưa thấy tour hợp? Bấm \"Lên phương án tour cho đoàn\": mình lên lịch trình kèm giá tham khảo, bạn ưng thì gửi cho các công ty lữ hành báo giá.";

const SUGGESTIONS = [
  "Tour Đà Lạt 3 ngày dưới 5 triệu",
  "Gợi ý tour cho đoàn 20 người",
  "Chính sách hủy tour thế nào?",
  "Đặt tour và đặt cọc ra sao?",
];

const DESIGN_TOUR = "Lên thiết kế tour";
const PLAN_TOUR = "Lên phương án tour cho đoàn";
const CUSTOMER_SUGGESTIONS = [PLAN_TOUR, ...SUGGESTIONS.slice(0, 3)];
/** Khách gõ "lên lịch trình", "thiết kế tour"...: mở form để AI lên phương án. */
const PLAN_INTENT = /(thiết kế|tạo|soạn|lên)\s+(1\s+|một\s+)?(khung\s+|phương án\s+|lịch trình\s*)?(tour|lịch trình|phương án)/i;
const AGENCY_WELCOME =
  "Xin chào! Mình có thể giúp bạn lên tour, chọn dịch vụ, rà tour và ước tính giá (gõ mã tour hoặc “kiểm tra tour này”), tra cứu booking và giải đáp chính sách.";
const AGENCY_SUGGESTIONS = [DESIGN_TOUR, "Kiểm tra & tính giá tạm một tour của tôi", "Booking nào sắp khởi hành trong 7 ngày tới?", "Booking nào còn chưa thanh toán đủ?"];
/** Agency gõ tay "thiết kế tour", "tạo tour"... cũng mở form thay vì hỏi chatbot. */
const DESIGN_INTENT = /(thiết kế|tạo|soạn|lên)\s+(1\s+|một\s+)?(khung\s+)?tour/i;
const HOTEL_CHANGE_INTENT = /(?:đổi|thay|gợi ý|tìm).{0,45}khách\s*sạn|khách\s*sạn.{0,45}(?:khác|thay|đổi)/i;
const CREATE_CURRENT_DRAFT = /^(?:tạo(?: lại)? tour(?: này| cho tôi)?|lưu tour(?: này)?)$/i;

const MAX_LENGTH = 1000;

/** Phòng khi model vẫn dùng Markdown: bỏ **đậm** và # tiêu đề vì khung chat chỉ hiển thị chữ thường. */
function plainText(text: string) {
  return text
    .replace(/\*\*|__/g, "")
    .replace(/^\s*#{1,6}\s*/gm, "")
    .replace(/^(\s*)[*•]\s+/gm, "$1- ");
}

/** Khung tour AI soạn gần nhất trong cửa sổ (để trợ lý Agency góp ý cho đúng tour đó). */
function latestDraft(turns: Turn[]): TourConfiguration | null {
  for (let i = turns.length - 1; i >= 0; i--) {
    const design = turns[i].design;
    if (design?.kind === "draft") return design.draft;
  }
  return null;
}
function latestDraftTurn(turns: Turn[]): Turn | undefined {
  return [...turns].reverse().find((turn) => turn.design?.kind === "draft");
}
const money = (value: number) => `${Math.round(value).toLocaleString("vi-VN")}đ`;

function errorText(error: unknown) {
  if (error instanceof ApiError && error.status === 429) return "Bạn hỏi hơi nhanh, vui lòng đợi khoảng một phút rồi thử lại.";
  if (error instanceof ApiError) return error.message;
  if (error instanceof DOMException && error.name === "AbortError") return "Trợ lý phản hồi quá lâu. Vui lòng thử lại.";
  return "Không kết nối được máy chủ. Vui lòng thử lại.";
}

function openTour(id: number) {
  const target = `#/tours/${id}`;
  if (window.location.hash === target) window.dispatchEvent(new HashChangeEvent("hashchange"));
  else window.location.hash = target;
}

function TourCard({ tour, onOpen }: { tour: AiTourCard; onOpen: () => void }) {
  const [imageFailed, setImageFailed] = useState(false);
  const duration = tour.durationDays
    ? `${tour.durationDays} ngày${tour.durationNights ? ` ${tour.durationNights} đêm` : ""}`
    : null;
  return (
    <button type="button" className="ai-tour-card" onClick={onOpen} aria-label={`Xem tour ${tour.name}`}>
      {tour.imageUrl && !imageFailed ? (
        <img src={tour.imageUrl} alt="" loading="lazy" onError={() => setImageFailed(true)} />
      ) : (
        <span className="ai-tour-card-placeholder" aria-hidden="true"><MapPin size={18} /></span>
      )}
      <span className="ai-tour-card-body">
        <strong>{tour.name}</strong>
        <span className="ai-tour-card-meta">
          {[tour.destination, duration].filter(Boolean).join(" · ") || "Tour trọn gói"}
        </span>
        <span className="ai-tour-card-meta">
          {tour.price ? <b>Từ {money(tour.price)}/khách</b> : <b>Liên hệ giá</b>}
          {tour.maxGuests ? <span className="ai-tour-card-guests"><Users size={12} aria-hidden="true" /> {tour.minGuests ?? 1}–{tour.maxGuests}</span> : null}
        </span>
        {tour.agencyName && <span className="ai-tour-card-agency">{tour.agencyName}</span>}
      </span>
    </button>
  );
}

/**
 * Cửa sổ chat với Trợ lý AI (khách vãng lai). Hội thoại giữ nguyên khi chuyển trang,
 * tự xóa khi đăng nhập/đăng xuất để người sau không thấy câu hỏi của người trước.
 */
export function GuestAssistantWindow({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useAuth();
  const isAgency = user?.role === "agency" || user?.role === "company_admin";
  const isCustomer = user?.role === "user";
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [designing, setDesigning] = useState(false);
  const [error, setError] = useState("");
  const [lastQuestion, setLastQuestion] = useState("");
  const [savingTurn, setSavingTurn] = useState<number | null>(null);
  // ID danh sách tour AI gợi ý gần nhất: gửi kèm câu hỏi sau để "tour rẻ nhất", "tour thứ hai" hiểu đúng danh sách đó.
  const contextTourIds = useRef<number[]>([]);
  // "Thử lại" gọi lại đúng thao tác vừa lỗi: câu hỏi chatbot hoặc lượt soạn tour.
  const retry = useRef<(() => void) | null>(null);
  const sequence = useRef(0);
  const request = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const reset = () => {
    request.current?.abort();
    request.current = null;
    setTurns([]);
    setDraft("");
    setError("");
    setSending(false);
    setDesigning(false);
    setSavingTurn(null);
    retry.current = null;
    contextTourIds.current = [];
  };

  // Đổi tài khoản (đăng nhập/đăng xuất) thì bắt đầu cuộc trò chuyện mới.
  useEffect(reset, [user?.id]);
  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [turns, sending, error, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  /** Hiện form nhập thông tin tour trong khung chat (Agency chọn "Lên thiết kế tour"). */
  const showDesignForm = (question: string, initial?: AiTourDraftRequest) => {
    setError("");
    setDraft("");
    setTurns((old) => [
      ...old,
      { id: ++sequence.current, role: "user", content: question, local: true },
      { id: ++sequence.current, role: "assistant", content: "Bạn cho mình vài thông tin để soạn khung tour nhé:", design: { kind: "form", initial }, local: true },
    ]);
  };

  /** Gửi thông tin cho AI soạn khung tour. Chỉ xem trước, chưa lưu. */
  const designTour = async (input: AiTourDraftRequest, formTurnId?: number) => {
    if (sending) return;
    const summary = [
      `Điểm đến: ${input.destination}`,
      `${input.durationDays} ngày`,
      input.groupSize ? `${input.groupSize} khách` : null,
      input.style,
    ].filter(Boolean).join(" · ");
    // Form đã gửi thì thu lại thành tin nhắn tóm tắt, tránh bấm "Tạo" hai lần.
    setTurns((old) => [
      ...old.map((t) => (t.id === formTurnId ? { ...t, design: undefined } : t)),
      { id: ++sequence.current, role: "user", content: summary, local: true },
    ]);
    setError("");
    setSending(true);
    setDesigning(true);
    retry.current = () => void designTour(input);
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    // Soạn lịch trình nhiều ngày lâu hơn trả lời chat; backend tự thử lại khi AI quá tải.
    const timer = setTimeout(() => controller.abort(), 240000);
    try {
      if (isCustomer) {
        // Khách: AI lên phương án, giá tham khảo do máy chủ tính từ giá dịch vụ trên TripOps.
        const planned = await customerAiPlan(input, controller.signal);
        if (request.current !== controller) return;
        retry.current = null;
        setTurns((old) => [...old, {
          id: ++sequence.current,
          role: "assistant",
          content: "Mình đã lên phương án và tính giá tham khảo. Nếu ưng, bấm \"Gửi phương án này cho các công ty lữ hành\" để các công ty báo giá; chưa ưng thì bấm Tạo lại hoặc sửa mô tả.",
          design: { kind: "draft", request: input, draft: planned.plan, estimate: planned.estimate },
          local: true,
        }]);
        return;
      }
      const result = await previewAiTour(input, controller.signal);
      if (request.current !== controller) return;
      const estimate = (await reviewAiDraft(result, input.groupSize, controller.signal)).estimate;
      if (request.current !== controller) return;
      const scenario = estimate?.scenarios.find((s) => s.guests === input.groupSize) ?? estimate?.scenarios[0];
      const pricedDraft = withAiSuggestedPrices(result, scenario?.suggestedPricePerGuest);
      retry.current = null;
      setTurns((old) => [...old, {
        id: ++sequence.current,
        role: "assistant",
        content: "Mình đã soạn khung tour và tính các khoản có giá. Bạn có thể yêu cầu đổi khách sạn, bữa ăn hoặc bấm Tạo tour:",
        design: { kind: "draft", request: input, draft: pricedDraft, estimate },
        local: true,
      }]);
    } catch (e) {
      if (request.current !== controller) return;
      // Thông tin nhập sai (VD điểm đến không nhận ra): gửi lại y nguyên vẫn lỗi, nên mở lại form với dữ liệu cũ để sửa.
      if (e instanceof ApiError && e.status === 422) {
        retry.current = null;
        setTurns((old) => [...old, {
          id: ++sequence.current,
          role: "assistant",
          content: "Bạn sửa lại thông tin rồi bấm \"Tạo\" nhé:",
          design: { kind: "form", initial: input },
          local: true,
        }]);
      }
      setError(
        e instanceof DOMException && e.name === "AbortError"
          ? "AI soạn tour quá lâu. Vui lòng thử lại."
          : errorText(e),
      );
    } finally {
      clearTimeout(timer);
      if (request.current === controller) {
        request.current = null;
        setSending(false);
        setDesigning(false);
      }
    }
  };

  /** Khách bấm "Gửi phương án này…": hiện form xác nhận ngày đi, liên hệ, ngân sách. */
  const showSendForm = (turn: Turn) => {
    if (turn.design?.kind !== "draft" || turn.design.sentRequestId) return;
    if (turns.some((t) => t.design?.kind === "send" && t.design.sourceId === turn.id)) return;
    setError("");
    setTurns((old) => [...old, {
      id: ++sequence.current, role: "assistant", local: true,
      content: "Bạn cho mình thêm vài thông tin để gửi cho các công ty lữ hành nhé:",
      design: { kind: "send", sourceId: turn.id },
    }]);
  };

  const submitOpenRequest = async (formTurn: Turn, values: OpenRequestSendValues) => {
    if (formTurn.design?.kind !== "send" || sending) return;
    const source = turns.find((t) => t.id === (formTurn.design as { sourceId: number }).sourceId);
    if (source?.design?.kind !== "draft") return;
    const { draft: plan, request: brief } = source.design;
    setSending(true);
    setError("");
    retry.current = () => void submitOpenRequest(formTurn, values);
    try {
      const created = await sendOpenRequest({
        ...values,
        numberOfPeople: brief.groupSize || plan.maxGuests || 1,
        plan,
        additionalInfo: [brief.style, values.note].filter(Boolean).join("\n") || null,
      });
      retry.current = null;
      setTurns((old) => [
        ...old.filter((t) => t.id !== formTurn.id).map((t) => (t.id === source.id && t.design?.kind === "draft" ? { ...t, design: { ...t.design, sentRequestId: created.id } } : t)),
        { id: ++sequence.current, role: "assistant", local: true, openRequestId: created.id,
          content: `Đã gửi yêu cầu #${created.id} cho các công ty lữ hành. Trong 3 ngày, các công ty sẽ nhắn bạn và gửi báo giá; bạn so sánh rồi bấm "Chọn công ty này" ở mục Yêu cầu thiết kế tour.` },
      ]);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSending(false);
    }
  };

  /** "Mở để chỉnh sửa": lúc này mới lưu thành tour nháp, rồi mở trang sửa tour. */
  const openDraft = async (turn: Turn) => {
    if (turn.design?.kind !== "draft") return;
    const design = turn.design;
    if (turn.design.savedTourId) {
      openAiDraftEditor(turn.design.savedTourId);
      onClose();
      return;
    }
    setSavingTurn(turn.id);
    setError("");
    try {
      const saved = await saveAiTour(withAiSuggestedPrices(design.draft,
        design.estimate?.scenarios.find((scenario) => scenario.guests === design.request.groupSize)?.suggestedPricePerGuest));
      setTurns((old) => old.map((t) => (t.id === turn.id && t.design?.kind === "draft" ? { ...t, design: { ...t.design, savedTourId: saved.id } } : t)));
      retry.current = null;
      openAiDraftEditor(saved.id);
      onClose();
    } catch (e) {
      retry.current = () => void openDraft(turn);
      setError(errorText(e));
    } finally {
      setSavingTurn(null);
    }
  };

  const suggestHotels = async (question: string, target: Turn) => {
    if (target.design?.kind !== "draft") return;
    setDraft("");
    setError("");
    setSending(true);
    setTurns((old) => [...old, { id: ++sequence.current, role: "user", content: question, local: true }]);
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    try {
      const candidates = await aiHotelOptions(target.design.draft, controller.signal);
      if (request.current !== controller) return;
      const currentNames = new Set((target.design.draft.timelines ?? [])
        .flatMap((day) => day.accommodations ?? []).filter((stay) => stay.isDefault !== false)
        .map((stay) => stay.hotelName.toLocaleLowerCase("vi-VN")));
      const star = question.match(/([1-5])\s*sao/i)?.[1];
      const filtered = candidates.filter((hotel) => !currentNames.has(hotel.name.toLocaleLowerCase("vi-VN"))
        && (!star || hotel.starRating === Number(star)));
      if (/rẻ|tiết kiệm|giá thấp/i.test(question)) filtered.sort((a, b) => (a.priceFrom ?? Infinity) - (b.priceFrom ?? Infinity));
      setTurns((old) => [...old, {
        id: ++sequence.current, role: "assistant", local: true,
        content: filtered.length ? "Chọn khách sạn phù hợp bên dưới; bản nháp và chi phí sẽ được cập nhật trước khi tạo tour:" : "Chưa có khách sạn khác phù hợp trong danh bạ hoặc trên TripOps. Bạn có thể sửa điều kiện tìm kiếm hoặc chọn thủ công ở trang sửa tour.",
        hotelOptions: filtered.slice(0, 8), targetDraftId: target.id,
      }]);
    } catch (e) {
      if (request.current === controller) setError(errorText(e));
    } finally {
      if (request.current === controller) { request.current = null; setSending(false); }
    }
  };

  const chooseHotel = async (option: AiHotelOption, targetDraftId: number, optionTurnId: number) => {
    const source = turns.find((turn) => turn.id === targetDraftId);
    if (source?.design?.kind !== "draft") return;
    const design = source.design;
    const current = design.draft;
    const firstStay = current.timelines?.flatMap((day) => day.accommodations ?? []).find((stay) => stay.isDefault !== false);
    const newStay = {
      hotelName: option.name,
      destinationName: option.area || firstStay?.destinationName || current.destination || "Điểm đến",
      roomType: firstStay?.roomType ?? null,
      nightsCount: firstStay?.nightsCount ?? current.durationNights,
      starRating: option.starRating ?? firstStay?.starRating ?? 3,
      isDefault: true,
      priceDifference: 0,
      addressNotes: option.address ?? null,
      serviceId: option.source === "P" ? option.id : null,
      supplierSource: option.source === "P" ? "PLATFORM_PARTNER" as const : "AGENCY_SUPPLIER" as const,
      agencySupplierId: option.source === "A" ? option.id : null,
      supplier: option.source === "A" ? { address: option.address ?? undefined, area: option.area ?? undefined, referencePrice: option.priceFrom ?? undefined } : null,
    };
    let replaced = false;
    const timelines = current.timelines.map((day) => ({
      ...day,
      accommodations: (day.accommodations ?? []).map((stay) => {
        if (stay.isDefault === false || stay.hotelName !== firstStay?.hotelName || stay.destinationName !== firstStay?.destinationName) return stay;
        replaced = true;
        return { ...newStay, nightsCount: stay.nightsCount };
      }),
    }));
    if (!replaced && timelines.length && current.durationNights > 0) timelines[0] = { ...timelines[0], accommodations: [...(timelines[0].accommodations ?? []), newStay] };
    const updated = { ...current, timelines };
    setSending(true);
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    try {
      const estimate = (await reviewAiDraft(updated, design.request.groupSize, controller.signal)).estimate;
      if (request.current !== controller) return;
      const scenario = estimate?.scenarios.find((s) => s.guests === design.request.groupSize) ?? estimate?.scenarios[0];
      const pricedDraft = withAiSuggestedPrices(updated, scenario?.suggestedPricePerGuest);
      setTurns((old) => [
        ...old.map((turn) => turn.id === targetDraftId ? { ...turn, design: undefined }
          : turn.id === optionTurnId ? { ...turn, hotelOptions: undefined } : turn),
        { id: ++sequence.current, role: "assistant", local: true,
          content: `Đã chọn ${option.name}. Bản nháp và chi phí đã cập nhật; bấm Tạo tour để lưu:`,
          design: { kind: "draft", request: design.request, draft: pricedDraft, estimate } },
      ]);
    } catch (e) {
      if (request.current === controller) setError(errorText(e));
    } finally {
      if (request.current === controller) { request.current = null; setSending(false); }
    }
  };

  const suggestMeals = async (question: string, source: Turn, target: MealTarget) => {
    if (source.design?.kind !== "draft") return;
    if (!source.design.draft.timelines.find((day) => day.dayNumber === target.day)?.meals
      .some((meal) => meal.mealType === target.mealType && meal.isDefault !== false)) {
      setDraft("");
      setTurns((old) => [...old, { id: ++sequence.current, role: "user", content: question, local: true },
        { id: ++sequence.current, role: "assistant", content: `Ngày ${target.day} chưa có bữa ăn này để thay.`, local: true }]);
      return;
    }
    setDraft("");
    setError("");
    setSending(true);
    setTurns((old) => [...old.map((turn) => turn.targetDraftId === source.id && (turn.mealChoiceDay || turn.mealOptions)
      ? { ...turn, mealChoiceDay: undefined, mealOptions: undefined } : turn),
      { id: ++sequence.current, role: "user", content: question, local: true }]);
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    try {
      const candidates = await aiMealOptions(source.design.draft, controller.signal);
      if (request.current !== controller) return;
      const current = source.design.draft.timelines.find((day) => day.dayNumber === target.day)?.meals
        .find((meal) => meal.mealType === target.mealType && meal.isDefault !== false);
      const options = candidates.filter((item) => item.name !== current?.restaurantName);
      if (/rẻ|tiết kiệm|giá thấp/i.test(question)) options.sort((a, b) => (a.priceFrom ?? Infinity) - (b.priceFrom ?? Infinity));
      const label = target.mealType === "lunch" ? "trưa" : target.mealType === "dinner" ? "tối" : "sáng";
      setTurns((old) => [...old, {
        id: ++sequence.current, role: "assistant", local: true,
        content: options.length ? `Chọn nhà hàng cho bữa ${label} ngày ${target.day}. Mình sẽ đổi trong bản nháp và tính lại giá:`
          : `Chưa có nhà hàng khác phù hợp cho bữa ${label} ngày ${target.day} trong danh bạ hoặc trên TripOps.`,
        mealOptions: options, targetDraftId: source.id, targetMeal: target,
      }]);
    } catch (e) {
      if (request.current === controller) setError(errorText(e));
    } finally {
      if (request.current === controller) { request.current = null; setSending(false); }
    }
  };

  const chooseMeal = async (option: AiMealOption, optionTurn: Turn, question = `Chọn ${option.name}`) => {
    const source = turns.find((turn) => turn.id === optionTurn.targetDraftId);
    if (source?.design?.kind !== "draft" || !optionTurn.targetMeal || !optionTurn.mealOptions?.some((item) => item.key === option.key)) return;
    const design = source.design;
    const target = optionTurn.targetMeal;
    const oldUnitCost = design.estimate?.items.find((item) => item.key === `meal-${target.day}-${target.mealType}`)?.unitCost;
    const updated = replaceDraftMeal(design.draft, option, target, oldUnitCost);
    setDraft("");
    setError("");
    setSending(true);
    setTurns((old) => [...old, { id: ++sequence.current, role: "user", content: question, local: true }]);
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    try {
      const estimate = (await reviewAiDraft(updated, design.request.groupSize, controller.signal)).estimate;
      if (request.current !== controller) return;
      const scenario = estimate.scenarios.find((s) => s.guests === design.request.groupSize) ?? estimate.scenarios[0];
      const pricedDraft = withAiSuggestedPrices(updated, scenario?.suggestedPricePerGuest);
      const label = target.mealType === "lunch" ? "trưa" : target.mealType === "dinner" ? "tối" : "sáng";
      setTurns((old) => [
        ...old.map((turn) => turn.id === source.id ? { ...turn, design: undefined }
          : turn.targetDraftId === source.id ? { ...turn, mealOptions: undefined, mealChoiceDay: undefined } : turn),
        { id: ++sequence.current, role: "assistant", local: true,
          content: `Đã đổi bữa ${label} ngày ${target.day} sang ${option.name} trong bản nháp. Giá đã tính lại; bấm Tạo tour để lưu:`,
          design: { kind: "draft", request: design.request, draft: pricedDraft, estimate } },
      ]);
    } catch (e) {
      if (request.current === controller) setError(errorText(e));
    } finally {
      if (request.current === controller) { request.current = null; setSending(false); }
    }
  };

  const changeAttraction = async (question: string, source: Turn, change: AttractionChange) => {
    if (source.design?.kind !== "draft") return;
    const design = source.design;
    setDraft("");
    setError("");
    setSending(true);
    setTurns((old) => [...old, { id: ++sequence.current, role: "user", content: question, local: true }]);
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    try {
      const option = await aiAttractionOption(change.newName, design.draft.destination || design.request.destination, controller.signal);
      if (request.current !== controller) return;
      const updated = replaceDraftAttraction(design.draft, change, option);
      const estimate = (await reviewAiDraft(updated, design.request.groupSize, controller.signal)).estimate;
      if (request.current !== controller) return;
      const scenario = estimate.scenarios.find((s) => s.guests === design.request.groupSize) ?? estimate.scenarios[0];
      const pricedDraft = withAiSuggestedPrices(updated, scenario?.suggestedPricePerGuest);
      const nextRequest = { ...design.request,
        style: replaceAttractionReference(design.request.style, change.oldName, option.name) };
      const ticket = estimate.items.find((item) => item.key === `ticket-${change.day}-${change.index}`);
      const ticketNote = ticket ? `Vé tham quan: ${money(ticket.unitCost)}/khách (${ticket.source}).`
        : option.ticketPriceKind === "free" ? "AI đánh giá điểm này miễn vé; hãy xác nhận trước khi đăng."
          : "Chưa xác định giá vé của điểm mới.";
      setTurns((old) => [
        ...old.map((turn) => turn.id === source.id ? { ...turn, design: undefined } : turn),
        { id: ++sequence.current, role: "assistant", local: true,
          content: `Đã thay ${change.oldName} bằng ${option.name} trong lịch trình ngày ${change.day}. ${ticketNote} Bản nháp đã tính lại; bấm Tạo tour để lưu:`,
          design: { kind: "draft", request: nextRequest, draft: pricedDraft, estimate } },
      ]);
    } catch (e) {
      if (request.current === controller) setError(errorText(e));
    } finally {
      if (request.current === controller) { request.current = null; setSending(false); }
    }
  };

  const send = async (text: string) => {
    const question = text.trim().slice(0, MAX_LENGTH);
    if (!question || sending) return;
    const existingDraft = latestDraftTurn(turns);
    if (isAgency && existingDraft && CREATE_CURRENT_DRAFT.test(question)) {
      const unresolvedMeal = turns.some((turn) => turn.targetDraftId === existingDraft.id && (turn.mealChoiceDay || turn.mealOptions?.length));
      if (unresolvedMeal) {
        setDraft("");
        setTurns((old) => [...old, { id: ++sequence.current, role: "user", content: question, local: true },
          { id: ++sequence.current, role: "assistant", content: "Hãy chọn bữa ăn và nhà hàng ở phía trên trước; sau đó mình sẽ đưa bản nháp đã đổi để tạo tour.", local: true }]);
        return;
      }
      return void openDraft(existingDraft);
    }
    const pendingMealChoice = [...turns].reverse().find((turn) => turn.mealChoiceDay && turn.targetDraftId === existingDraft?.id);
    const clarifiedType = pendingMealChoice && mealTypeReply(question);
    if (existingDraft && pendingMealChoice?.mealChoiceDay && clarifiedType)
      return void suggestMeals(question, existingDraft, { day: pendingMealChoice.mealChoiceDay, mealType: clarifiedType });
    const attractionRequest = isAgency && existingDraft?.design?.kind === "draft"
      ? attractionChangeTarget(question, existingDraft.design.draft) : null;
    if (attractionRequest?.change && existingDraft) return void changeAttraction(question, existingDraft, attractionRequest.change);
    if (attractionRequest?.error) {
      setDraft("");
      setTurns((old) => [...old, { id: ++sequence.current, role: "user", content: question, local: true },
        { id: ++sequence.current, role: "assistant", content: attractionRequest.error!, local: true }]);
      return;
    }
    const mealRequest = isAgency && existingDraft?.design?.kind === "draft" ? mealChangeTarget(question, existingDraft.design.draft) : null;
    if (mealRequest) {
      if (mealRequest.target && existingDraft) return void suggestMeals(question, existingDraft, mealRequest.target);
      setDraft("");
      setTurns((old) => [...old, { id: ++sequence.current, role: "user", content: question, local: true },
        { id: ++sequence.current, role: "assistant", content: mealRequest.error ?? "Hãy chỉ rõ bữa ăn cần đổi.", local: true,
          mealChoiceDay: mealRequest.day, targetDraftId: existingDraft?.id }]);
      return;
    }
    const pendingMeal = [...turns].reverse().find((turn) => turn.mealOptions?.length && turn.targetDraftId === existingDraft?.id);
    if (isAgency && pendingMeal?.mealOptions) {
      const selected = selectedMealOption(question, pendingMeal.mealOptions);
      if (selected) return void chooseMeal(selected, pendingMeal, question);
      if (/^(?:chọn|lấy|dùng)\b/i.test(question)) {
        setDraft("");
        setTurns((old) => [...old, { id: ++sequence.current, role: "user", content: question, local: true },
          { id: ++sequence.current, role: "assistant", content: "Mình chưa tìm thấy nhà hàng đó trong danh sách gợi ý. Hãy bấm chọn một nhà hàng bên trên để cập nhật bản nháp.", local: true }]);
        return;
      }
    }
    if (isAgency && existingDraft && HOTEL_CHANGE_INTENT.test(question)) return void suggestHotels(question, existingDraft);
    if (isAgency && (question === DESIGN_TOUR || DESIGN_INTENT.test(question))) return showDesignForm(question);
    if (isCustomer && (question === PLAN_TOUR || PLAN_INTENT.test(question))) return showDesignForm(question);
    retry.current = () => void send(question);
    const history = [...turns, { id: ++sequence.current, role: "user" as const, content: question }];
    setTurns(history);
    setDraft("");
    setError("");
    setLastQuestion(question);
    setSending(true);
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    // Model có suy luận + gọi công cụ có thể mất vài chục giây.
    const timer = setTimeout(() => controller.abort(), 150000);
    try {
      // Lượt soạn tour (form, thẻ khung tour) không gửi dạng tin nhắn.
      const chat = history.filter((t) => !t.local).map(({ role, content }) => ({ role, content }));
      // Agency hỏi trợ lý dành cho Agency, kèm khung tour mới nhất trong cửa sổ để góp ý đúng tour đó.
      const answer = isAgency
        ? await askAgencyAssistant(chat, latestDraft(history), controller.signal)
        : await askGuestAssistant(chat, contextTourIds.current, controller.signal);
      if (request.current !== controller) return;
      retry.current = null;
      // Giữ ID danh sách tour gợi ý gần nhất (máy chủ đã kiểm tra lại) cho câu hỏi tiếp theo.
      if (!isAgency) contextTourIds.current = nextTourContext(contextTourIds.current, answer);
      setTurns((old) => [...old, { id: ++sequence.current, role: "assistant", content: answer.reply, tours: answer.tours, offline: !answer.aiConfigured }]);
    } catch (e) {
      if (request.current !== controller) return;
      // Bỏ câu hỏi vừa gửi khỏi lịch sử để "Thử lại" không bị lặp.
      setTurns((old) => old.filter((t) => t.id !== history[history.length - 1].id));
      setError(errorText(e));
    } finally {
      clearTimeout(timer);
      if (request.current === controller) {
        request.current = null;
        setSending(false);
      }
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(draft);
    }
  };

  const openTourCard = (id: number) => {
    openTour(id);
    if (window.matchMedia("(max-width: 640px)").matches) onClose();
  };

  return (
    <section hidden={!open} className="ai-floating-window" role="dialog" aria-modal="false" aria-label="Trợ lý AI TripOps">
      <header className="ai-floating-header">
        <div className="ai-floating-title">
          <span className="ai-floating-avatar" aria-hidden="true"><Sparkles size={17} /></span>
          <div>
            <strong>Trợ lý TripOps</strong>
            <small>{isAgency ? "Soạn tour, góp ý chỗ ở, ăn uống cho Agency" : isCustomer ? "Tư vấn tour, lên phương án cho đoàn" : "Tư vấn tour và chính sách"}</small>
          </div>
        </div>
        <div className="ai-floating-actions">
          <button type="button" onClick={reset} disabled={turns.length === 0 && !error} title="Cuộc trò chuyện mới" aria-label="Bắt đầu cuộc trò chuyện mới">
            <RotateCcw size={16} />
          </button>
          <button type="button" onClick={onClose} title="Đóng" aria-label="Đóng trợ lý AI">
            <X size={18} />
          </button>
        </div>
      </header>

      <div className="ai-messages" ref={listRef} aria-live="polite">
        <div className="ai-turn assistant">
          <p className="ai-bubble">{isAgency ? AGENCY_WELCOME : isCustomer ? CUSTOMER_WELCOME : WELCOME}</p>
        </div>
        {turns.length === 0 && (
          <div className="ai-suggestions" aria-label="Câu hỏi gợi ý">
            {(isAgency ? AGENCY_SUGGESTIONS : isCustomer ? CUSTOMER_SUGGESTIONS : SUGGESTIONS).map((s) => (
              <button key={s} type="button" onClick={() => void send(s)} disabled={sending}>{s}</button>
            ))}
          </div>
        )}
        {turns.map((turn) => (
          <div key={turn.id} className={`ai-turn ${turn.role}`}>
            <p className="ai-bubble">{plainText(turn.content)}</p>
            {turn.tours && turn.tours.length > 0 && (
              <div className="ai-tour-list">
                {turn.tours.map((tour) => <TourCard key={tour.id} tour={tour} onOpen={() => openTourCard(tour.id)} />)}
              </div>
            )}
            {turn.offline && <span className="ai-offline-note">Trả lời nhanh theo dữ liệu có sẵn</span>}
            {turn.hotelOptions && turn.targetDraftId && turn.hotelOptions.length > 0 && (
              <div className="ai-hotel-options" aria-label="Khách sạn gợi ý">
                {turn.hotelOptions.map((hotel) => (
                  <button key={hotel.key} type="button" className="ai-hotel-option" disabled={sending || savingTurn !== null}
                    onClick={() => void chooseHotel(hotel, turn.targetDraftId!, turn.id)}>
                    <strong>{hotel.name} {hotel.starRating ? `· ${hotel.starRating} sao` : ""}</strong>
                    <small>{hotel.source === "A" ? "Danh bạ của bạn" : "Trên TripOps"} · {hotel.area || "Chưa rõ khu vực"}
                      {hotel.priceFrom ? ` · Từ ${money(hotel.priceFrom)}/${hotel.source === "A" ? "người/đêm" : "phòng/đêm"}` : " · Chưa có giá"}</small>
                  </button>
                ))}
              </div>
            )}
            {turn.mealOptions && turn.targetDraftId && turn.targetMeal && turn.mealOptions.length > 0 && (
              <div className="ai-hotel-options" aria-label="Nhà hàng gợi ý">
                {[...turn.mealOptions.filter((item) => item.source === "A").slice(0, 6),
                  ...turn.mealOptions.filter((item) => item.source === "P").slice(0, 6)].map((item) => (
                  <button key={item.key} type="button" className="ai-hotel-option" disabled={sending || savingTurn !== null}
                    onClick={() => void chooseMeal(item, turn)}>
                    <strong>{item.name}</strong>
                    <small>{item.source === "A" ? "Danh bạ của bạn" : "Trên TripOps"} · {item.area || "Chưa rõ khu vực"}
                      {item.priceFrom ? ` · Từ ${money(item.priceFrom)}/người` : " · Chưa có giá"}</small>
                  </button>
                ))}
              </div>
            )}
            {turn.mealChoiceDay && turn.targetDraftId && (
              <div className="ai-suggestions" aria-label="Chọn bữa ăn cần đổi">
                <button type="button" disabled={sending} onClick={() => {
                  const source = turns.find((item) => item.id === turn.targetDraftId);
                  if (source) void suggestMeals("Bữa trưa", source, { day: turn.mealChoiceDay!, mealType: "lunch" });
                }}>Bữa trưa ngày {turn.mealChoiceDay}</button>
                <button type="button" disabled={sending} onClick={() => {
                  const source = turns.find((item) => item.id === turn.targetDraftId);
                  if (source) void suggestMeals("Bữa tối", source, { day: turn.mealChoiceDay!, mealType: "dinner" });
                }}>Bữa tối ngày {turn.mealChoiceDay}</button>
              </div>
            )}
            {turn.design?.kind === "form" && (
              <AiTourDesignForm initial={turn.design.initial} disabled={sending} onSubmit={(r) => void designTour(r, turn.id)} />
            )}
            {turn.design?.kind === "draft" && (
              <AiTourDraftCard
                draft={turn.design.draft}
                style={turn.design.request.style}
                busy={sending}
                saving={savingTurn === turn.id}
                savedTourId={turn.design.savedTourId}
                estimate={turn.design.estimate}
                onOpen={() => (isCustomer ? showSendForm(turn) : void openDraft(turn))}
                onRegenerate={() => { if (turn.design?.kind === "draft") void designTour(turn.design.request); }}
                audience={isCustomer ? "customer" : "agency"}
                sent={Boolean(turn.design.sentRequestId)}
              />
            )}
            {turn.design?.kind === "send" && (
              <OpenRequestSendForm
                disabled={sending}
                initial={{ contactName: user?.name, contactEmail: user?.email, contactPhone: user?.phone }}
                onSubmit={(values) => void submitOpenRequest(turn, values)}
              />
            )}
            {turn.openRequestId && (
              <div className="ai-suggestions">
                <button type="button" onClick={() => {
                  window.location.hash = `#/my-requests?requestId=${turn.openRequestId}`;
                  if (window.matchMedia("(max-width: 640px)").matches) onClose();
                }}>Xem yêu cầu #{turn.openRequestId}</button>
              </div>
            )}
          </div>
        ))}
        {sending && (
          <div className="ai-turn assistant">
            {designing ? (
              <p className="ai-bubble ai-progress">Đang soạn lịch trình và chọn chỗ ở, ăn uống cho đoàn. Việc này mất khoảng 30–60 giây…</p>
            ) : (
              <p className="ai-bubble ai-typing" aria-label="Trợ lý đang trả lời"><span /><span /><span /></p>
            )}
          </div>
        )}
        {error && (
          <div className="ai-error" role="alert">
            <span>{error}</span>
            {(retry.current || lastQuestion) && (
              <button type="button" onClick={() => (retry.current ? retry.current() : void send(lastQuestion))} disabled={sending || savingTurn !== null}>Thử lại</button>
            )}
          </div>
        )}
      </div>

      <form className="ai-composer" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
        <div className="ai-composer-row">
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, MAX_LENGTH))}
            onKeyDown={onKeyDown}
            rows={1}
            placeholder={isAgency ? "Hỏi về chỗ ở, ăn uống, lịch trình hoặc gõ \"Lên thiết kế tour\"…" : "Hỏi về tour, giá, chính sách…"}
            aria-label="Câu hỏi cho trợ lý AI"
          />
          <button type="submit" disabled={sending || !draft.trim()} aria-label="Gửi câu hỏi" title="Gửi">
            <Send size={17} />
          </button>
        </div>
        <small>{isAgency ? "AI có thể nhầm, hãy kiểm tra lại lịch trình và dịch vụ trước khi đăng tour." : "AI có thể nhầm, hãy xem kỹ thông tin tour trước khi đặt."}</small>
      </form>
    </section>
  );
}
