import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { AiTourCard } from "@/app/services/aiAssistant";
import { extractBrief, WANTS_OTHER_TOUR, type CustomerBrief } from "@/app/lib/customerBrief";

/** Phần của một lượt chat do trợ lý thêm vào cho khách. */
export interface PlannerTurn {
  id: number;
  role: "user" | "assistant";
  content: string;
  local?: boolean;
  tours?: AiTourCard[];
  /** Nút mở trang "Thiết kế tour với AI", đã điền sẵn những gì khách nói trong chat. */
  designLink?: string;
}

/** Khách gõ "thiết kế tour", "lên lịch trình"...: dẫn sang trang thiết kế. */
const PLAN_INTENT = /(thiết kế|tạo|soạn|lên)\s+(1\s+|một\s+)?(khung\s+|phương án\s+|lịch trình\s*|lộ trình\s*)?(tour|lịch trình|lộ trình|phương án)/i;

/** #/ai-design?dest=...&days=...&guests=...&budget=...&stars=...&note=... */
export function designLinkFor(brief: CustomerBrief): string {
  const p = new URLSearchParams();
  if (brief.destination) p.set("dest", brief.destination);
  if (brief.days) p.set("days", String(brief.days));
  if (brief.groupSize) p.set("guests", String(brief.groupSize));
  if (brief.budgetPerPerson) p.set("budget", String(brief.budgetPerPerson));
  if (brief.hotelStars) p.set("stars", String(brief.hotelStars));
  if (brief.interests.length) p.set("note", `Thích ${brief.interests.join(", ")}`);
  return `#/ai-design${p.size ? `?${p}` : ""}`;
}

/**
 * Khung chat AI không tự lên lộ trình nữa (cách B): khách muốn thiết kế tour, chê tour có sẵn, hoặc không có tour hợp
 * thì trợ lý trả lời kèm nút "Mở trang thiết kế tour" (điền sẵn thông tin khách đã nói). Khách bấm mới chuyển trang.
 */
export function useCustomerPlanner<T extends PlannerTurn>({ enabled, turns, setTurns, nextId }: {
  enabled: boolean;
  turns: T[];
  setTurns: Dispatch<SetStateAction<T[]>>;
  nextId: () => number;
}) {
  /** Chỉ đưa đường dẫn: trang "Thiết kế tour" có sẵn 2 cách (gửi yêu cầu cho công ty, hoặc thiết kế với AI). */
  const offer = (question: string, echo: boolean) =>
    setTurns((old) => [...old,
      ...(echo ? [{ id: nextId(), role: "user", content: question, local: true } as T] : []),
      { id: nextId(), role: "assistant", local: true, designLink: "#/custom-tour",
        content: 'Bạn có thể vào trang "Thiết kế tour" để lên lộ trình riêng cho đoàn.' } as T]);

  /** Trả về true nếu câu này là "muốn thiết kế tour / chê tour" (không gửi cho chatbot). */
  const intercept = (question: string): boolean => {
    if (!enabled || !(PLAN_INTENT.test(question) || WANTS_OTHER_TOUR.test(question))) return false;
    offer(question, true);
    return true;
  };

  /** Chatbot đã tìm mà không có tour, hoặc mọi tour vừa gợi ý đều vượt ngân sách: gợi ý trang thiết kế. */
  const afterAnswer = (question: string, reply: string, tours: AiTourCard[] | undefined) => {
    if (!enabled) return;
    const budget = extractBrief([...turns.filter((t) => t.role === "user").map((t) => t.content), question]).budgetPerPerson;
    const list = tours ?? [];
    const noTour = list.length === 0 && /(chưa|không)\s+(có|thấy|tìm thấy)\s+(tour|chuyến)/i.test(reply);
    const overBudget = budget != null && list.length > 0 && list.every((t) => t.price != null && t.price > budget);
    if (noTour || overBudget) offer(question, false);
  };

  /** Một bong bóng chat, chữ "Thiết kế tour" là đường dẫn tới trang đó. */
  const render = (turn: T, onNavigate: () => void): ReactNode => (
    <p className="ai-bubble">
      Bạn có thể vào trang{" "}
      <a href={turn.designLink} className="ai-inline-link" onClick={() => onNavigate()}>Thiết kế tour</a>
      {" "}để lên lộ trình riêng cho đoàn.
    </p>
  );

  return { intercept, afterAnswer, render };
}
