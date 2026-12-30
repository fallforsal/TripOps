import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2, RotateCcw, Send, Sparkles, Undo2 } from "lucide-react";
import type { User } from "@/app/types";
import { Button } from "@/app/components/ui/button";
import { PageHeader } from "@/app/components/customer/PageHeader";
import { NotificationMessage } from "@/app/components/ui/NotificationMessage";
import { SearchableCombobox } from "@/app/components/common/SearchableCombobox";
import { VietnameseDatePicker } from "@/app/components/ui/VietnameseDatePicker";
import { CustomerPlanCard } from "@/app/components/assistant/CustomerPlanCard";
import { getProvinceName, VIETNAM_PROVINCES } from "@/app/data/vietnamProvinces";
import { ApiError } from "@/app/lib/http";
import { formatVnd } from "@/app/lib/tourReview";
import { clearFormDraft, FORM_DRAFT_KEYS, loadFormDraft, saveFormDraft } from "@/app/lib/formDraft";
import { planEditIntent, applyRemoval, addAttraction, missingMustHaves, fixSplitSyllables, placeCase, swapToSomewhereElse, droppedAttractions, budgetWarning } from "@/app/lib/customerPlanEdit";
import { travelNotice } from "@/app/lib/travelDistance";
import { attractionChangeTarget, replaceDraftAttraction } from "@/app/lib/aiDraftAttractionEdit";
import {
  customerAiPlan, customerAttraction, customerAlternative, OPEN_REQUEST_DAYS, priceCustomerPlan, sendOpenRequest, type CustomerPlan,
} from "@/app/services/openRequests";

/** Điền sẵn từ khung chat AI (cách B): #/ai-design?dest=Phan%20Thiết&days=3&guests=20&budget=2500000&stars=3&note=... */
export interface AiDesignPrefill { destination?: string; days?: number; guests?: number; budget?: number; stars?: number; note?: string }

export function readAiDesignPrefill(query: string): AiDesignPrefill {
  const p = new URLSearchParams(query);
  const num = (key: string) => (Number(p.get(key)) > 0 ? Number(p.get(key)) : undefined);
  return { destination: p.get("dest") || undefined, days: num("days"), guests: num("guests"), budget: num("budget"), stars: num("stars"), note: p.get("note") || undefined };
}

type Log = { role: "user" | "assistant"; text: string };
type Draft = {
  destination: string; departure: string; days: string; guests: string; budget: string; stars: number; extra: string;
  history: CustomerPlan[]; log: Log[]; departureDate: string; phone: string;
};
const hasPrefill = (p: AiDesignPrefill) => Object.values(p).some((v) => v !== undefined && v !== "");
const STAR_OPTIONS = [
  { value: 2, label: "2 sao" }, { value: 3, label: "3 sao" }, { value: 4, label: "4 sao" }, { value: 5, label: "5 sao / resort" },
];
const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function errorText(e: unknown) {
  if (e instanceof ApiError && e.status === 429) return "Bạn thao tác hơi nhanh, vui lòng đợi khoảng một phút rồi thử lại.";
  if (e instanceof ApiError) return e.message;
  if (e instanceof DOMException && e.name === "AbortError") return "AI lên lộ trình quá lâu. Vui lòng thử lại.";
  return e instanceof Error ? e.message : "Không kết nối được máy chủ. Vui lòng thử lại.";
}

/**
 * Trang "Thiết kế tour với AI": khách điền form (điểm đến, khởi hành, số ngày, số người, ngân sách, hạng khách sạn, yêu cầu thêm),
 * AI tạo lộ trình. Khách nhắn để sửa ("đổi A thành B", "bỏ C", "thêm D vào ngày 2"...), lặp tới khi gửi cho các công ty lữ hành.
 * Chỉ hiện giá tổng dự kiến, không chia từng khoản.
 */
export function AiTourDesignPage({ currentUser, prefill, onBack, onShowLogin, onSent, hideBack = false }: {
  /** Trong trang "Thiết kế tour" nút Quay lại nằm trên thanh tab. */
  hideBack?: boolean;
  currentUser: User | null;
  prefill: AiDesignPrefill;
  onBack: () => void;
  onShowLogin: () => void;
  onSent: (requestId: number) => void;
}) {
  // Nội dung đã điền trước khi sang màn đăng nhập (cùng tab). Đi từ khung chat có điền sẵn thì dùng thông tin khung chat.
  const [draft] = useState(() => (hasPrefill(prefill) ? null : loadFormDraft<Draft>(FORM_DRAFT_KEYS.aiDesign)));
  const [destination, setDestination] = useState(draft?.destination ?? prefill.destination ?? "");
  const [departure, setDeparture] = useState(draft?.departure ?? "");
  const [days, setDays] = useState(draft?.days ?? String(prefill.days ?? 3));
  const [guests, setGuests] = useState(draft?.guests ?? (prefill.guests ? String(prefill.guests) : ""));
  const [budget, setBudget] = useState(draft?.budget ?? (prefill.budget ? String(prefill.budget) : ""));
  const [stars, setStars] = useState(draft?.stars ?? (prefill.stars && prefill.stars >= 2 && prefill.stars <= 5 ? prefill.stars : 3));
  const [extra, setExtra] = useState(draft?.extra ?? prefill.note ?? "");
  const [problem, setProblem] = useState("");

  const [history, setHistory] = useState<CustomerPlan[]>(Array.isArray(draft?.history) ? draft.history : []);
  const plan = history[history.length - 1] ?? null;
  const [log, setLog] = useState<Log[]>(Array.isArray(draft?.log) ? draft.log : []);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<"" | "plan" | "edit" | "send">("");
  const [error, setError] = useState("");

  const [sending, setSending] = useState(false);
  const earliest = isoDate(new Date(Date.now() + (OPEN_REQUEST_DAYS + 1) * 86_400_000));
  const [departureDate, setDepartureDate] = useState(draft?.departureDate ?? "");
  const [phone, setPhone] = useState(draft?.phone || currentUser?.phone || "");
  const resultRef = useRef<HTMLDivElement>(null);
  const sentRef = useRef(false);

  useEffect(() => {
    if (sentRef.current) return;
    saveFormDraft(FORM_DRAFT_KEYS.aiDesign, { destination, departure, days, guests, budget, stars, extra, history, log, departureDate, phone } satisfies Draft);
  }, [destination, departure, days, guests, budget, stars, extra, history, log, departureDate, phone]);

  useEffect(() => { if (currentUser?.phone && !phone) setPhone(currentUser.phone); }, [currentUser, phone]);

  const isCustomer = currentUser?.role === "user";
  const nights = Math.max(0, Number(days) - 1);
  const travel = travelNotice(departure, destination, Number(days));
  const say = (text: string) => setLog((old) => [...old, { role: "assistant", text }]);

  const style = () => [
    departure ? `Khởi hành từ ${getProvinceName(departure)}` : null,
    extra.trim() ? `Yêu cầu của khách: ${extra.trim()}` : null,
    `Khách sạn ${stars} sao${stars === 5 ? " hoặc resort" : ""}`,
  ].filter(Boolean).join("\n");

  const create = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!isCustomer) return onShowLogin();
    const d = Number(days), g = Number(guests), b = Number(budget);
    if (!destination.trim()) return setProblem("Vui lòng nhập điểm đến.");
    if (!(d >= 1 && d <= 14)) return setProblem("Số ngày từ 1 đến 14.");
    if (!(g >= 1 && g <= 1000)) return setProblem("Vui lòng nhập số người trong đoàn.");
    if (!(b > 0)) return setProblem("Vui lòng nhập ngân sách mỗi người.");
    setProblem(""); setError(""); setBusy("plan");
    try {
      const data = await customerAiPlan({ destination: destination.trim(), durationDays: d, groupSize: g, budgetPerPerson: b, style: style(), hotelStars: stars, keepDays: true });
      setHistory([data]);
      const missing = missingMustHaves(extra, data.plan);
      setLog([{
        role: "assistant", text: `Đã tạo lộ trình ${data.plan.durationDays} ngày ${data.plan.durationNights} đêm, giá tổng dự kiến ${formatVnd(data.breakdown.total)}/khách.` +
          (missing.length ? ` Lộ trình chưa có: ${missing.join(", ")}. Bạn nhắn "thêm ${missing[0]} vào ngày 2" để thêm.` : "") +
          " Muốn đổi gì cứ nhắn bên dưới."
      }, ...(() => {
        const warning = budgetWarning(data.breakdown.total, data.budgetPerPerson, data.plan.durationDays, true, data.affordableDays, travel?.minDays);
        return [warning, travel?.tooShort ? `Lưu ý: ${travel.text}` : null].filter((text): text is string => !!text).map((text) => ({ role: "assistant" as const, text }));
      })()]);
      setTimeout(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    } catch (err) {
      // Thông tin nhập chưa hợp lý (ngân sách quá thấp, điểm đến không nhận ra): báo ngay trong form để khách sửa.
      if (err instanceof ApiError && err.status === 422) setProblem(err.message);
      else setError(errorText(err));
    }
    finally { setBusy(""); }
  };

  const reprice = async (next: CustomerPlan["plan"], changes: { hotelStars?: number } = {}) => {
    const current = plan!;
    return priceCustomerPlan(next, current.groupSize, current.budgetPerPerson, changes.hotelStars ?? current.hotelStars, current.breakdown.mealPerPerson);
  };

  /** Khách nhắn sửa lộ trình. */
  const edit = async (e?: FormEvent) => {
    e?.preventDefault();
    const text = message.trim();
    if (!text || !plan || busy) return;
    setMessage(""); setError("");
    setLog((old) => [...old, { role: "user", text }]);
    const push = (data: CustomerPlan, note: string, lowest = false) => {
      setHistory((old) => [...old, data]);
      const trip = travelNotice(departure, destination.trim() || data.plan.destination || "", data.plan.durationDays);
      const warning = budgetWarning(data.breakdown.total, data.budgetPerPerson, data.plan.durationDays, lowest, data.affordableDays, trip?.minDays);
      say([`${note} Giá tổng dự kiến: ${formatVnd(data.breakdown.total)}/khách.`, warning, lowest && trip?.tooShort ? `Lưu ý: ${trip.text}` : null].filter(Boolean).join("\n"));
    };
    setBusy("edit");
    try {
      const typed = fixSplitSyllables(text);
      // "Đổi Bàu Trắng thành một địa điểm khác": AI chọn một điểm có thật ở điểm đến, không trùng điểm đã có.
      const elsewhere = swapToSomewhereElse(typed);
      if (elsewhere) {
        const found = attractionChangeTarget(`đổi ${elsewhere.name} thành Điểm thay thế`, plan.plan);
        if (found?.error || !found?.change) return say(found?.error ?? `Mình không thấy điểm “${elsewhere.name}” trong lộ trình.`);
        // Điểm đang có + điểm khách đã bỏ/đổi đi trước đó: AI không chọn lại.
        const dropped = droppedAttractions(history.map((h) => h.plan));
        const existing = [...plan.plan.timelines.flatMap((d) => d.activities.map((a) => a.name)), ...dropped.slice(-30)];
        const option = await customerAlternative(plan.plan.destination || destination, found.change.oldName, existing);
        if (!option.name) return say(option.message || "Mình chưa tìm được điểm phù hợp. Bạn ghi tên điểm cụ thể giúp mình nhé.");
        return push(await reprice(replaceDraftAttraction(plan.plan, { ...found.change, newName: option.name }, option)),
          `Đã đổi ${found.change.oldName} thành ${option.name}.`);
      }
      const change = attractionChangeTarget(typed, plan.plan);
      if (change?.error) return say(change.error);
      if (change?.change) {
        change.change.newName = placeCase(change.change.newName);
        const option = await customerAttraction(change.change.newName, plan.plan.destination || destination);
        if (option.location === "elsewhere") return say(option.message || `${option.name} không thuộc điểm đến của tour.`);
        return push(await reprice(replaceDraftAttraction(plan.plan, change.change, option)),
          `Đã đổi ${change.change.oldName} thành ${option.name}.${option.location === "unknown" && option.message ? ` ${option.message}` : ""}`);
      }
      const intent = planEditIntent(typed, plan.plan);
      switch (intent.kind) {
        case "remove": {
          const result = applyRemoval(plan.plan, intent.name);
          if ("error" in result) return say(result.error);
          return push(await reprice(result.plan), `Đã bỏ ${result.removed}.`);
        }
        case "add": {
          const option = await customerAttraction(intent.name, plan.plan.destination || destination);
          if (option.location === "elsewhere") return say(option.message || `${option.name} không thuộc điểm đến của tour.`);
          const result = addAttraction(plan.plan, option, intent.day);
          if ("error" in result) return say(result.error);
          return push(await reprice(result.plan),
            `Đã thêm ${option.name} vào ngày ${result.day}.${option.location === "unknown" && option.message ? ` ${option.message}` : ""}`);
        }
        case "stars":
          setStars(intent.stars);
          return push(await reprice(plan.plan, { hotelStars: intent.stars }), `Đã đổi sang khách sạn ${intent.stars} sao.`);
        case "days": {
          if (intent.days === plan.plan.durationDays) return say(`Lộ trình hiện đã là ${plan.plan.durationDays} ngày ${plan.plan.durationNights} đêm.`);
          const data = await customerAiPlan({
            destination: destination.trim() || plan.plan.destination || "", durationDays: intent.days, groupSize: plan.groupSize,
            budgetPerPerson: plan.budgetPerPerson, style: style(), hotelStars: plan.hotelStars, keepDays: true
          });
          setDays(String(intent.days));
          return push(data, `Đã lên lại lộ trình ${data.plan.durationDays} ngày ${data.plan.durationNights} đêm.`, true);
        }
        case "budget": {
          const data = await customerAiPlan({
            destination: destination.trim() || plan.plan.destination || "", durationDays: plan.plan.durationDays, groupSize: plan.groupSize,
            budgetPerPerson: intent.budget, style: style(), hotelStars: plan.hotelStars, keepDays: true
          });
          setBudget(String(intent.budget));
          return push(data, `Đã lên lại theo ngân sách ${formatVnd(intent.budget)}/người.`, true);
        }
        case "redo": {
          const data = await customerAiPlan({
            destination: destination.trim() || plan.plan.destination || "", durationDays: plan.plan.durationDays, groupSize: plan.groupSize,
            budgetPerPerson: plan.budgetPerPerson, style: style(), hotelStars: plan.hotelStars, keepDays: true
          });
          return push(data, "Đã lên một lộ trình khác.", true);
        }
        default:
          return say('Mình chưa hiểu yêu cầu. Bạn thử: "đổi A thành B", "bỏ A", "thêm A vào ngày 2", "khách sạn 4 sao", "đi 4 ngày", "ngân sách 3 triệu" hoặc "lên lộ trình khác".');
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) say(err.message);
      else setError(errorText(err));
    }
    finally { setBusy(""); }
  };

  const undo = () => {
    if (history.length < 2) return;
    setHistory((old) => old.slice(0, -1));
    say("Đã quay lại lộ trình trước.");
  };

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!plan || !currentUser) return;
    if (!departureDate || departureDate < earliest) return setError(`Chọn ngày khởi hành từ ${new Date(earliest).toLocaleDateString("vi-VN")} để các công ty kịp gửi lộ trình và giá.`);
    const cleanPhone = phone.replace(/[\s.]/g, "");
    if (!/^\+?\d{9,15}$/.test(cleanPhone)) return setError("Số điện thoại chưa đúng.");
    setError(""); setBusy("send");
    try {
      const created = await sendOpenRequest({
        contactName: currentUser.name, contactEmail: currentUser.email, contactPhone: cleanPhone, departureDate,
        numberOfPeople: plan.groupSize, plan: plan.plan, budgetPerPerson: plan.budgetPerPerson, hotelStars: `${plan.hotelStars} sao`,
        mealPerPerson: plan.breakdown.mealPerPerson, departureProvinceCode: departure || null, additionalInfo: extra.trim() || null,
      });
      sentRef.current = true;
      clearFormDraft(FORM_DRAFT_KEYS.aiDesign);
      onSent(created.id);
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(""); }
  };

  const field = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-[#075985] disabled:bg-slate-50";

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 pb-12 sm:px-6 lg:px-8">
      <PageHeader title="Thiết kế tour với AI" onBack={hideBack ? undefined : onBack}
        subtitle="Điền thông tin đoàn, AI lên lộ trình kèm giá tổng dự kiến. Bạn sửa tới khi ưng rồi gửi cho các công ty lữ hành; các công ty chỉnh theo cách điều phối của họ và gửi giá để bạn chọn." />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[380px_1fr] lg:items-start">
        <form onSubmit={create} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:sticky lg:top-6">
          <h2 className="flex items-center gap-2 text-base font-bold text-[#075985]"><Sparkles className="h-4 w-4" /> Thông tin chuyến đi</h2>
          <label className="block text-xs font-semibold text-slate-700">Điểm đến <span className="text-rose-600">*</span>
            <input className={field} value={destination} onChange={(e) => setDestination(e.target.value.slice(0, 255))} placeholder="Ví dụ: Phan Thiết" disabled={!!busy} />
          </label>
          <div className="block text-xs font-semibold text-slate-700">Điểm khởi hành
            <div className="mt-1">
              <SearchableCombobox id="ai-departure" options={VIETNAM_PROVINCES.map((p) => ({ value: p.code, label: p.name }))}
                value={departure} onChange={setDeparture} placeholder="Chọn tỉnh/thành đoàn xuất phát" disabled={!!busy} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-slate-700">Số ngày <span className="text-rose-600">*</span>
              <input className={field} type="number" min={1} max={14} value={days} onChange={(e) => setDays(e.target.value)} disabled={!!busy} />
              <span className="mt-0.5 block font-normal text-slate-500">{Number(days) >= 1 ? `${days} ngày ${nights} đêm` : ""}</span>
            </label>
            <label className="block text-xs font-semibold text-slate-700">Số người <span className="text-rose-600">*</span>
              <input className={field} type="number" min={1} max={1000} value={guests} onChange={(e) => setGuests(e.target.value)} placeholder="20" disabled={!!busy} />
            </label>
          </div>
          <label className="block text-xs font-semibold text-slate-700">Ngân sách mỗi người (đ) <span className="text-rose-600">*</span>
            <input className={field} inputMode="numeric" value={budget ? Number(budget).toLocaleString("vi-VN") : ""}
              onChange={(e) => setBudget(e.target.value.replace(/[^\d]/g, "").replace(/^0+/, "").slice(0, 10))} placeholder="2.500.000" disabled={!!busy} />
          </label>
          <label className="block text-xs font-semibold text-slate-700">Khách sạn / resort
            <select className={field} value={stars} onChange={(e) => setStars(Number(e.target.value))} disabled={!!busy}>
              {STAR_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label className="block text-xs font-semibold text-slate-700">Yêu cầu thêm
            <textarea className={field} rows={3} value={extra} onChange={(e) => setExtra(e.target.value.slice(0, 1500))} disabled={!!busy}
              placeholder="Ví dụ: lộ trình phải có Bàu Trắng, Tháp Chàm Poshanư; có 3 khách ăn chay; không leo dốc." />
          </label>
          {travel && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{travel.text} Giá dự kiến chưa gồm khoản đi lại này.</p>}
          {problem && <p className="text-xs text-rose-600" role="alert">{problem}</p>}
          <Button type="submit" disabled={!!busy} className="w-full bg-[#075985] text-white hover:bg-[#0369a1]">
            {busy === "plan" ? <Loader2 className="h-4 w-4 animate-spin" /> : plan ? <RotateCcw className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
            {busy === "plan" ? "AI đang lên lộ trình… (30–60 giây)" : plan ? "Tạo lại lộ trình" : "Tạo lộ trình"}
          </Button>
          {!isCustomer && <p className="text-xs text-slate-500">Đăng nhập tài khoản khách hàng để AI lên lộ trình.</p>}
        </form>

        <div ref={resultRef} className="space-y-4">
          {error && <NotificationMessage tone="error" message={error} />}
          {!plan ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center">
              <Sparkles className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-semibold text-slate-700">{busy === "plan" ? "AI đang lên lộ trình cho đoàn…" : "Lộ trình sẽ hiện ở đây"}</p>
              <p className="mt-1 text-xs text-slate-500">Điền thông tin bên trái rồi bấm "Tạo lộ trình".</p>
            </div>
          ) : (
            <>
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                <CustomerPlanCard data={plan} latest={false} busy={!!busy} sent={false} onSend={() => undefined} onRegenerate={() => undefined} />
              </div>

              <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900">Chỉnh lộ trình</h3>
                  <Button size="sm" variant="outline" disabled={!!busy || history.length < 2} onClick={undo}><Undo2 className="h-4 w-4" /> Quay lại bản trước</Button>
                </div>
                {log.length > 0 && (
                  <div className="max-h-64 space-y-2 overflow-y-auto">
                    {log.map((l, i) => (
                      <p key={i} className={`w-fit max-w-[85%] whitespace-pre-line rounded-xl px-3 py-2 text-sm ${l.role === "user" ? "ml-auto bg-[#075985] text-white" : "bg-slate-100 text-slate-800"}`}>{l.text}</p>
                    ))}
                    {busy === "edit" && <p className="w-fit rounded-xl bg-slate-100 px-3 py-2 text-sm text-slate-500"><Loader2 className="mr-1 inline h-3.5 w-3.5 animate-spin" /> Đang cập nhật lộ trình…</p>}
                  </div>
                )}
                <form onSubmit={edit} className="flex gap-2">
                  <input className={`${field} mt-0`} value={message} onChange={(e) => setMessage(e.target.value.slice(0, 300))} disabled={!!busy}
                    placeholder='Ví dụ: "đổi Bàu Trắng thành Đồi Cát Bay", "bỏ chợ đêm", "thêm Hòn Rơm vào ngày 2"' />
                  <Button type="submit" disabled={!!busy || !message.trim()} className="bg-[#075985] text-white hover:bg-[#0369a1]"><Send className="h-4 w-4" /></Button>
                </form>
              </div>

              <form onSubmit={send} className="space-y-3 rounded-2xl border border-sky-200 bg-sky-50/50 p-4">
                <h3 className="text-sm font-bold text-[#075985]">Gửi cho các công ty lữ hành</h3>
                {!sending ? (
                  <Button type="button" disabled={!!busy} onClick={() => setSending(true)} className="bg-[#075985] text-white hover:bg-[#0369a1]">
                    <Send className="h-4 w-4" /> Ưng lộ trình này, gửi cho các công ty
                  </Button>
                ) : (
                  <>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="text-xs font-semibold text-slate-700">Ngày khởi hành <span className="text-rose-600">*</span>
                        <div className="mt-1"><VietnameseDatePicker value={departureDate} onChange={setDepartureDate} min={earliest} disabled={!!busy} /></div>
                      </div>
                      <label className="block text-xs font-semibold text-slate-700">Số điện thoại liên hệ <span className="text-rose-600">*</span>
                        <input className={field} value={phone} onChange={(e) => setPhone(e.target.value.slice(0, 15))} disabled={!!busy} />
                      </label>
                    </div>

                    <div className="flex gap-2">
                      <Button type="submit" disabled={!!busy} className="bg-[#075985] text-white hover:bg-[#0369a1]">
                        {busy === "send" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Gửi yêu cầu
                      </Button>
                      <Button type="button" variant="outline" disabled={!!busy} onClick={() => setSending(false)}>Để sau</Button>
                    </div>
                  </>
                )}
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
