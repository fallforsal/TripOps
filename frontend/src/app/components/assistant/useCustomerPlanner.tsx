import { useRef, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { useAuth } from "@/app/contexts/AuthContext";
import { ApiError } from "@/app/lib/http";
import type { AiTourCard } from "@/app/services/aiAssistant";
import type { TourConfiguration } from "@/app/services/wf02Tours";
import { formatVnd } from "@/app/lib/tourReview";
import { attractionChangeTarget, replaceDraftAttraction } from "@/app/lib/aiDraftAttractionEdit";
import {
  answerBudget, answerDate, answerGuests, answerPlace, briefStyle, briefSummary, extractBrief, suggestPlaces, WANTS_OTHER_TOUR,
  type CustomerBrief,
} from "@/app/lib/customerBrief";
import {
  customerAiPlan, customerAttraction, OPEN_REQUEST_DAYS, priceCustomerPlan, sendOpenRequest, type CustomerPlan,
} from "@/app/services/openRequests";
import { CustomerPlanCard } from "./CustomerPlanCard";

/** Phần của một lượt chat do trợ lý lên phương án cho khách thêm vào. */
export interface PlannerTurn {
  id: number;
  role: "user" | "assistant";
  content: string;
  local?: boolean;
  tours?: AiTourCard[];
  /** Phương án AI lên cho khách (bản mới nhất mới có nút). */
  plan?: { data: CustomerPlan; sentRequestId?: number };
  /** Nút trả lời nhanh, bấm là gửi đúng chữ đó. */
  chips?: string[];
  /** Đã gửi yêu cầu mở: nút xem yêu cầu. */
  openRequestId?: number;
}

/** Khách gõ "lên lịch trình", "thiết kế tour"...: AI lên phương án luôn. */
const PLAN_INTENT = /(thiết kế|tạo|soạn|lên)\s+(1\s+|một\s+)?(khung\s+|phương án\s+|lịch trình\s*)?(tour|lịch trình|phương án)/i;
const REMOVE = /^(?:bỏ|xoá|xóa|bớt|không đi|không muốn đi)\s+(?:điểm\s+|chỗ\s+)?(.+?)\s*(?:đi|nhé|nha|giúp mình|giúp tôi)?[.!]?$/iu;
const REDO = /(lên|tạo|làm)\s+lại|phương án khác|đổi phương án/i;
/** "về lại phương án trước", "quay lại bản cũ", "lấy phương án 3 ngày lúc nãy". */
const BACK = /(quay|về|trở|lấy|đưa|xem)\s+(lại\s+)?(cái\s+|bản\s+|phương án\s+|tour\s+)+(trước|cũ|lúc nãy|ban đầu|đầu tiên)|(phương án|bản|tour) (trước|cũ|lúc nãy)/i;
const CANCEL = /^(thôi|hủy|huỷ|không gửi|để sau)/i;
/** "đổi sang Quy Nhơn", "đi Quy Nhơn thôi", "chuyển qua Đà Lạt". */
const MOVE = /(?:đổi|chuyển)\s+(?:sang|qua|thành|đi)\s+(.+?)[.!]?$|^(?:đi|ra|về)\s+(.+?)\s*(?:thôi|đi|nhé|nha)?[.!]?$/iu;

type Pending =
  /** Khách chưa nói gì về đoàn: đã hỏi mở một câu. */
  | { kind: "open" }
  /** Thiếu số khách và/hoặc ngân sách (không có thì không tính được giá). */
  | { kind: "need"; fields: ("guests" | "budget")[] }
  | { kind: "date"; turnId: number }
  | { kind: "phone"; turnId: number; date: string }
  | null;

const fold = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const viDate = (iso: string) => iso.split("-").reverse().join("/");
const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function errorText(e: unknown) {
  if (e instanceof ApiError && e.status === 429) return "Bạn thao tác hơi nhanh, vui lòng đợi khoảng một phút rồi thử lại.";
  if (e instanceof ApiError) return e.message;
  if (e instanceof DOMException && e.name === "AbortError") return "AI lên phương án quá lâu. Vui lòng thử lại.";
  return "Không kết nối được máy chủ. Vui lòng thử lại.";
}

/**
 * Khách chat tìm tour; chưa ưng tour có sẵn (hoặc không có tour vừa ngân sách) thì AI tự lên một phương án,
 * hỏi thêm đúng thông tin còn thiếu ngay trong chat. Khách sửa phương án bằng lời ("thay A bằng B", "bỏ C", "4 sao", "4 ngày"),
 * rồi gửi cho các công ty lữ hành (yêu cầu mở). Không có form.
 */
export function useCustomerPlanner<T extends PlannerTurn>({ enabled, turns, setTurns, nextId, setBusy, setError }: {
  enabled: boolean;
  turns: T[];
  setTurns: Dispatch<SetStateAction<T[]>>;
  nextId: () => number;
  /** busy: khung chat đang chờ; designing: hiện "đang lên phương án". */
  setBusy: (busy: boolean, designing?: boolean) => void;
  setError: (error: string) => void;
}) {
  const { user } = useAuth();
  const pending = useRef<Pending>(null);
  /** Thông tin khách trả lời trợ lý hoặc yêu cầu đổi; ưu tiên hơn những gì đọc được trong chat. */
  const overrides = useRef<Partial<CustomerBrief>>({});

  const add = (...items: Omit<PlannerTurn, "id">[]) =>
    setTurns((old) => [...old, ...items.map((t) => ({ ...t, id: nextId(), local: true }) as T)]);
  const say = (content: string, extras: Partial<PlannerTurn> = {}) => add({ role: "assistant", content, ...extras });
  const echo = (content: string) => add({ role: "user", content });

  const brief = (latest: string[] = []): CustomerBrief => {
    const read = extractBrief([...turns.filter((t) => t.role === "user").map((t) => t.content), ...latest]);
    const o = overrides.current;
    return { ...read, ...Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)), interests: read.interests };
  };
  const latestPlan = () => [...turns].reverse().find((t) => t.plan)?.plan;

  const run = async (designing: boolean, work: () => Promise<void>) => {
    setError("");
    setBusy(true, designing);
    try { await work(); } catch (e) { setError(errorText(e)); } finally { setBusy(false, false); }
  };

  /**
   * AI lên phương án. Không bắt chọn điểm đến: khách chỉ nói "thích biển" thì tự chọn một nơi (khách nhắn để đổi).
   * Chỉ hỏi lại khi thiếu số khách hoặc ngân sách, gộp trong một câu, không có nút gợi ý.
   */
  const propose = async (lead = "", latest: string[] = []) => {
    const b = brief(latest);
    if (!b.destination && !b.interests.length && !b.groupSize && !b.budgetPerPerson) {
      pending.current = { kind: "open" };
      return say(`${lead}Bạn kể mình nghe về đoàn nhé: muốn đi đâu hoặc thích biển, núi…, bao nhiêu người, ngân sách mỗi người khoảng bao nhiêu, đi mấy ngày?`);
    }
    const missing = [!b.groupSize ? "guests" : null, !b.budgetPerPerson ? "budget" : null].filter(Boolean) as ("guests" | "budget")[];
    if (missing.length) {
      pending.current = { kind: "need", fields: missing };
      const ask = missing.length === 2 ? "đoàn mình bao nhiêu người và ngân sách mỗi người khoảng bao nhiêu"
        : missing[0] === "guests" ? "đoàn mình đi bao nhiêu người" : "ngân sách mỗi người khoảng bao nhiêu";
      return say(`${lead}Để tính giá trọn gói, bạn cho mình biết ${ask} nhé?`);
    }
    let picked = "";
    if (!b.destination) {
      b.destination = suggestPlaces(b)[0];
      picked = ` Mình chọn ${b.destination}; muốn nơi khác bạn cứ nhắn, ví dụ "đổi sang ${suggestPlaces(b)[1] ?? "Đà Nẵng"}".`;
    }
    pending.current = null;
    await run(true, async () => {
      const data = await customerAiPlan({
        destination: b.destination!, durationDays: Math.min(14, Math.max(1, b.days ?? 3)), groupSize: b.groupSize!,
        budgetPerPerson: b.budgetPerPerson!, style: briefStyle(b), hotelStars: b.hotelStars ?? 3, keepDays: b.days !== undefined,
      });
      const fits = data.withinBudget ? `vừa ngân sách ${formatVnd(data.budgetPerPerson)}` : `hơi vượt ngân sách ${formatVnd(data.budgetPerPerson)}`;
      say(`${lead}Phương án riêng cho đoàn (${briefSummary(b)}): trọn gói ${formatVnd(data.breakdown.total)}/khách, ${fits}. ` +
        `Muốn đổi điểm nào cứ nhắn; ưng thì bấm gửi cho các công ty lữ hành báo giá.${picked}`, { plan: { data } });
    });
  };

  /** Đưa lại một phương án đã có trong cuộc chat thành bản mới nhất (giữ nguyên lịch trình, giá). */
  const restore = (data: CustomerPlan, intro: string) => {
    overrides.current.days = data.plan.durationDays;
    overrides.current.hotelStars = data.hotelStars;
    say(`${intro}, trọn gói ${formatVnd(data.breakdown.total)}/khách. Bạn sửa tiếp hoặc bấm gửi nhé.`, { plan: { data } });
  };

  /** Tính lại giá phương án đã sửa (không tự cắt bớt). */
  const reprice = (message: (data: CustomerPlan) => string, plan: TourConfiguration, changes: { groupSize?: number; hotelStars?: number } = {}) =>
    run(false, async () => {
      const current = latestPlan()!.data;
      const data = await priceCustomerPlan(plan, changes.groupSize ?? current.groupSize, current.budgetPerPerson, changes.hotelStars ?? current.hotelStars, current.breakdown.mealPerPerson);
      const over = data.breakdown.total - data.budgetPerPerson;
      say(`${message(data)} Giá mới ${formatVnd(data.breakdown.total)}/khách${over > 0 ? `, vượt ngân sách ${formatVnd(over)}` : ", vẫn vừa ngân sách"}.`, { plan: { data } });
    });

  const submit = (turnId: number, date: string, phone: string) => run(false, async () => {
    const turn = turns.find((t) => t.id === turnId);
    if (!turn?.plan || !user) return;
    const { data } = turn.plan;
    const created = await sendOpenRequest({
      contactName: user.name, contactEmail: user.email, contactPhone: phone, departureDate: date,
      numberOfPeople: data.groupSize, plan: data.plan, budgetPerPerson: data.budgetPerPerson, hotelStars: `${data.hotelStars} sao`,
      mealPerPerson: data.breakdown.mealPerPerson,
      additionalInfo: briefSummary(brief()) || null,
    });
    pending.current = null;
    setTurns((old) => old.map((t) => (t.id === turnId && t.plan ? { ...t, plan: { ...t.plan, sentRequestId: created.id } } : t)));
    say(`Đã gửi yêu cầu #${created.id}, khởi hành ${viDate(date)}. Trong ${OPEN_REQUEST_DAYS} ngày các công ty lữ hành sẽ nhắn bạn và gửi báo giá; ` +
      "bạn so sánh rồi bấm \"Chọn công ty này\". Số điện thoại, email chỉ gửi cho công ty bạn chọn.", { openRequestId: created.id });
  });

  const earliest = () => isoDate(new Date(Date.now() + (OPEN_REQUEST_DAYS + 1) * 86_400_000));

  /** Khách bấm "Gửi phương án…": hỏi ngày khởi hành (và số điện thoại nếu tài khoản chưa có) ngay trong chat. */
  const startSend = (turnId: number) => {
    pending.current = { kind: "date", turnId };
    say(`Đoàn khởi hành ngày nào? Chọn từ ${viDate(earliest())} trở đi để các công ty kịp báo giá, ví dụ ${viDate(earliest()).slice(0, 5)}.`);
  };

  /** Trả về true nếu câu này thuộc phần lên phương án (không gửi cho chatbot). */
  const intercept = (question: string): boolean => {
    if (!enabled) return false;
    const p = pending.current;

    // 1. Đang hỏi dở.
    if (p?.kind === "date" || p?.kind === "phone") {
      echo(question);
      if (CANCEL.test(question)) { pending.current = null; say("Mình chưa gửi. Khi nào sẵn sàng bạn bấm gửi lại nhé."); return true; }
      if (p.kind === "date") {
        const date = answerDate(question);
        if (!date) { say("Mình chưa hiểu ngày, bạn ghi dạng 25/12 giúp mình nhé."); return true; }
        if (date < earliest()) { say(`Ngày ${viDate(date)} gần quá, các công ty không kịp báo giá. Bạn chọn từ ${viDate(earliest())} nhé.`); return true; }
        if (user?.phone) { void submit(p.turnId, date, user.phone); return true; }
        pending.current = { kind: "phone", turnId: p.turnId, date };
        say("Cho mình số điện thoại để công ty bạn chọn liên hệ nhé.");
        return true;
      }
      const phone = question.replace(/[\s.]/g, "");
      if (!/^\+?\d{9,15}$/.test(phone)) { say("Số điện thoại chưa đúng, bạn ghi lại giúp mình nhé."); return true; }
      void submit(p.turnId, p.date, phone);
      return true;
    }
    if (p?.kind === "open" || p?.kind === "need") {
      const read = extractBrief([question]);
      const only = p.kind === "need" && p.fields.length === 1 ? p.fields[0] : null;
      if (only === "guests" && !read.groupSize) read.groupSize = answerGuests(question) ?? undefined;
      if (only === "budget" && !read.budgetPerPerson) read.budgetPerPerson = answerBudget(question) ?? undefined;
      if (p.kind === "open" && !read.destination && !read.interests.length && question.trim().length <= 25 && !/chưa|không|biết|gì|sao|\?/i.test(question))
        read.destination = answerPlace(question) ?? undefined;
      pending.current = null;
      // Đang hỏi số người/ngân sách mà khách trả lời chuyện khác (vd chỉ nói điểm đến) thì để chatbot tìm tour trước.
      const answered = p.kind === "need" ? Boolean(read.groupSize || read.budgetPerPerson)
        : Boolean(read.destination || read.interests.length || read.groupSize || read.budgetPerPerson);
      if (answered) {
        echo(question);
        for (const key of ["destination", "groupSize", "budgetPerPerson", "days", "hotelStars"] as const)
          if (read[key] !== undefined) (overrides.current as Record<string, unknown>)[key] = read[key];
        void propose("", [question]);
        return true;
      }
      // Khách hỏi sang chuyện khác: bỏ câu hỏi dở, để chatbot trả lời.
    }

    // 2. Đã có phương án: sửa bằng lời.
    const current = latestPlan();
    if (current && !current.sentRequestId) {
      const plan = current.data.plan;
      if (BACK.test(question)) {
        echo(question);
        const plans = turns.filter((t) => t.plan);
        const previous = plans.length > 1 ? plans[plans.length - 2].plan!.data : null;
        if (!previous) say("Đây là phương án đầu tiên mình lên cho đoàn, chưa có bản trước để quay lại.");
        else restore(previous, `Đây là phương án trước: ${previous.plan.durationDays} ngày ${previous.plan.durationNights} đêm`);
        return true;
      }
      const days = question.match(/(\d{1,2})\s*ngày/i) ?? question.match(/(thêm|bớt)\s*(một|1)?\s*ngày/i);
      if (days) {
        echo(question);
        const wanted = /^\d/.test(days[1]) ? Number(days[1])
          : Math.max(1, plan.durationDays + (days[1].toLowerCase() === "thêm" ? 1 : -1));
        if (wanted === plan.durationDays) {
          say(`Phương án hiện tại đã là ${plan.durationDays} ngày ${plan.durationNights} đêm rồi. Bạn muốn đổi điểm nào thì nhắn mình nhé.`);
          return true;
        }
        // Đã có phương án đúng số ngày đó trong cuộc chat ("đưa lại tour 3 ngày"): đưa lại đúng bản đó, không lên mới.
        const earlier = [...turns].reverse().find((t) => t.plan && t.plan.data.plan.durationDays === wanted)?.plan?.data;
        if (earlier) {
          restore(earlier, `Đây là phương án ${earlier.plan.durationDays} ngày ${earlier.plan.durationNights} đêm lúc nãy`);
          return true;
        }
        overrides.current.days = wanted;
        void propose("", [question]);
        return true;
      }
      const move = question.trim().match(MOVE);
      // "đổi sang X" nhận mọi địa danh; "đi X" chỉ nhận địa danh đã biết (tránh "đi biển", "đi 4 ngày").
      const place = !move ? null : move[1] ? answerPlace(move[1]) : extractBrief([move[2]]).destination ?? null;
      if (place && !/\d/.test(place)) {
        echo(question);
        overrides.current.destination = place;
        void propose("", [question]);
        return true;
      }
      const stars = question.match(/([2-5])\s*(sao|\*)/i);
      if (stars) {
        echo(question);
        overrides.current.hotelStars = Number(stars[1]);
        void reprice(() => `Đã đổi sang khách sạn ${stars[1]} sao.`, plan, { hotelStars: Number(stars[1]) });
        return true;
      }
      if (/triệu|\btr\b|ngân sách|budget/i.test(question) && answerBudget(question)) {
        echo(question);
        overrides.current.budgetPerPerson = answerBudget(question)!;
        void propose("", [question]);
        return true;
      }
      const guests = question.match(/(\d{1,4})\s*(người|khách)/i);
      if (guests) {
        echo(question);
        overrides.current.groupSize = Number(guests[1]);
        void reprice(() => `Đã tính lại cho ${guests[1]} khách.`, { ...plan, maxGuests: Number(guests[1]) }, { groupSize: Number(guests[1]) });
        return true;
      }
      const change = attractionChangeTarget(question, plan);
      if (change?.error) { echo(question); say(change.error); return true; }
      if (change?.change) {
        const c = change.change;
        echo(question);
        void run(false, async () => {
          const option = await customerAttraction(c.newName, plan.destination || brief().destination || "");
          const next = replaceDraftAttraction(plan, c, option);
          const current2 = latestPlan()!.data;
          const data = await priceCustomerPlan(next, current2.groupSize, current2.budgetPerPerson, current2.hotelStars, current2.breakdown.mealPerPerson);
          const over = data.breakdown.total - data.budgetPerPerson;
          say(`Đã thay ${c.oldName} bằng ${option.name}. Giá mới ${formatVnd(data.breakdown.total)}/khách${over > 0 ? `, vượt ngân sách ${formatVnd(over)}` : ", vẫn vừa ngân sách"}.`, { plan: { data } });
        });
        return true;
      }
      const removal = question.trim().match(REMOVE);
      if (removal) {
        const needle = fold(removal[1]);
        const hits = (plan.timelines || []).flatMap((d) => (d.activities || []).map((a) => ({ day: d.dayNumber, name: a.name })))
          .filter((a) => needle.length >= 3 && (fold(a.name).includes(needle) || needle.includes(fold(a.name))));
        echo(question);
        if (hits.length !== 1) {
          say(hits.length ? `Điểm "${removal[1]}" có ở nhiều ngày, bạn ghi rõ tên đầy đủ giúp mình nhé.` : `Mình không thấy "${removal[1]}" trong lịch trình. Bạn ghi đúng tên điểm đang có nhé.`);
          return true;
        }
        const next = { ...plan, timelines: plan.timelines.map((d) => d.dayNumber !== hits[0].day ? d
          : { ...d, activities: d.activities.filter((a) => a.name !== hits[0].name).map((a, i) => ({ ...a, orderIndex: i })) }) };
        void reprice(() => `Đã bỏ ${hits[0].name}.`, next);
        return true;
      }
      if (REDO.test(question)) { echo(question); void propose("", [question]); return true; }
    }

    // 3. Khách muốn tour riêng / chê tour có sẵn.
    if (PLAN_INTENT.test(question) || WANTS_OTHER_TOUR.test(question)) {
      echo(question);
      void propose("", [question]);
      return true;
    }
    return false;
  };

  /**
   * Sau câu trả lời của chatbot: chỉ tự lên phương án khi chatbot đã tìm mà KHÔNG có tour (nói rõ "chưa có tour…"),
   * hoặc mọi tour vừa gợi ý đều vượt ngân sách. Chatbot đang hỏi lại (đi đâu, mấy người…) thì để khách trả lời, chưa lên phương án.
   */
  const afterAnswer = (question: string, reply: string, tours: AiTourCard[] | undefined) => {
    if (!enabled || pending.current || latestPlan()) return;
    const b = brief([question]);
    const list = tours ?? [];
    const noTour = list.length === 0 && /(chưa|không)\s+(có|thấy|tìm thấy)\s+(tour|chuyến)/i.test(reply);
    const overBudget = b.budgetPerPerson != null && list.length > 0 && list.every((t) => t.price != null && t.price > b.budgetPerPerson!);
    if (noTour || overBudget)
      void propose(overBudget ? "Các tour trên đều vượt ngân sách của bạn. " : "", [question]);
  };

  const reset = () => { pending.current = null; overrides.current = {}; };

  const render = (turn: T, busy: boolean, send: (text: string) => void, onNavigate: () => void): ReactNode => {
    const latest = turn.plan && [...turns].reverse().find((t) => t.plan)?.id === turn.id;
    return (
      <>
        {turn.plan && (
          <CustomerPlanCard data={turn.plan.data} latest={Boolean(latest)} busy={busy} sent={Boolean(turn.plan.sentRequestId)}
            onSend={() => startSend(turn.id)} onRegenerate={() => { echo("Lên phương án khác"); void propose(); }} />
        )}
        {turn.chips && turn.id === turns[turns.length - 1]?.id && (
          <div className="ai-suggestions">
            {turn.chips.map((c) => <button key={c} type="button" disabled={busy} onClick={() => send(c)}>{c}</button>)}
          </div>
        )}
        {turn.openRequestId && (
          <div className="ai-suggestions">
            <button type="button" onClick={() => { window.location.hash = `#/my-requests?requestId=${turn.openRequestId}`; onNavigate(); }}>
              Xem yêu cầu #{turn.openRequestId}
            </button>
          </div>
        )}
      </>
    );
  };

  return { intercept, afterAnswer, reset, render };
}
