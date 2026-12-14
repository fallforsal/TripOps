import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ArrowLeft, BedDouble, Building2, CalendarDays, CheckCircle2, Clock, Loader2, MapPin, MessageCircle, Send, Sparkles,
  Users, UtensilsCrossed, Wallet, XCircle,
} from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { ChatWithButton } from "@/app/components/chat/ChatWithButton";
import { useChat } from "@/app/contexts/ChatContext";
import { toast } from "@/app/lib/notifications";
import { formatVnd } from "@/app/lib/tourReview";
import { ListPager } from "@/app/components/common/ListPager";
import { pageSlice, clampPage } from "@/app/lib/pagination";
import {
  agencyOpenRequest, agencyOpenRequests, joinOpenRequest, quoteOpenRequest, timeLeft, unseenOpenCount,
  type OpenRequest, type OpenRequestState,
} from "@/app/services/openRequests";

const STATE: Record<OpenRequestState, { label: string; tone: string }> = {
  new: { label: "Mới", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  talking: { label: "Đang trao đổi", tone: "bg-sky-50 text-[#075985] border-sky-200" },
  quoted: { label: "Đã báo giá", tone: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  selected: { label: "Được khách chọn", tone: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  lost: { label: "Khách chọn công ty khác", tone: "bg-slate-100 text-slate-600 border-slate-200" },
  expired: { label: "Hết hạn", tone: "bg-slate-100 text-slate-500 border-slate-200" },
  cancelled: { label: "Khách đã hủy", tone: "bg-slate-100 text-slate-500 border-slate-200" },
};
const FILTERS: { id: string; label: string; match: (s: OpenRequestState) => boolean }[] = [
  { id: "all", label: "Tất cả", match: () => true },
  { id: "new", label: "Mới", match: (s) => s === "new" },
  { id: "talking", label: "Đang trao đổi", match: (s) => s === "talking" || s === "quoted" },
  { id: "done", label: "Đã có kết quả", match: (s) => s === "selected" || s === "lost" || s === "expired" || s === "cancelled" },
];
const open = (s: OpenRequestState) => s === "new" || s === "talking" || s === "quoted";
const date = (value: string | null) => (value ? new Date(value).toLocaleDateString("vi-VN") : "");
const MEAL: Record<string, string> = { breakfast: "Sáng", lunch: "Trưa", dinner: "Tối" };

/** Số yêu cầu mở Agency chưa xem, cho chấm đỏ trên menu và tab. */
export function useOpenRequestBadge(enabled = true) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () => { void agencyOpenRequests().then((rows) => { if (alive) setCount(unseenOpenCount(rows)); }).catch(() => undefined); };
    load();
    const timer = window.setInterval(load, 30000);
    window.addEventListener("focus", load);
    return () => { alive = false; window.clearInterval(timer); window.removeEventListener("focus", load); };
  }, [enabled]);
  return count;
}

/** Tab "Yêu cầu mở": mọi Agency thấy phương án AI của khách, trao đổi và gửi báo giá sơ bộ; khách chọn một công ty. */
export function AgencyOpenRequests({ onDetailChange, onChosen }: { onDetailChange?: (focused: boolean) => void; onChosen?: () => void }) {
  const [rows, setRows] = useState<OpenRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<OpenRequest | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async (background = false) => {
    try {
      const list = await agencyOpenRequests();
      setRows(list);
      setError("");
    } catch (e) {
      if (!background) setError(e instanceof Error ? e.message : "Không tải được yêu cầu mở.");
    } finally {
      setLoading(false);
      setNow(Date.now());
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(true), 20000);
    return () => window.clearInterval(timer);
  }, [load]);
  useEffect(() => onDetailChange?.(detail !== null), [detail, onDetailChange]);

  if (detail) {
    return <OpenRequestDetail request={detail} onBack={() => { setDetail(null); void load(true); }}
      onChanged={(next) => { setDetail(next); setRows((old) => old.map((r) => (r.id === next.id ? { ...r, ...next, plan: undefined } : r))); if (next.state === "selected") onChosen?.(); }} />;
  }

  const active = FILTERS.find((f) => f.id === filter) ?? FILTERS[0];
  const shown = rows.filter((r) => active.match(r.state));
  const current = clampPage(page, shown.length);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-3xl text-sm text-slate-600">
          Khách lên phương án với AI rồi gửi cho mọi công ty. Bấm <b>Xem &amp; chat với khách</b> để trao đổi, sau đó gửi <b>báo giá sơ bộ</b>.
          Khách chỉ chọn được công ty đã báo giá, trong 3 ngày kể từ lúc gửi.
        </p>
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => {
            const count = rows.filter((r) => f.match(r.state)).length;
            return (
              <button key={f.id} type="button" onClick={() => { setFilter(f.id); setPage(1); }}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${filter === f.id ? "border-[#075985] bg-[#075985] text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"}`}>
                {f.label} <span className="tabular-nums opacity-80">({count})</span>
              </button>
            );
          })}
        </div>
      </div>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}
      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">Đang tải yêu cầu mở…</div>
      ) : shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center">
          <Sparkles className="mx-auto h-7 w-7 text-slate-300" />
          <p className="mt-2 text-sm font-semibold text-slate-700">Chưa có yêu cầu mở nào</p>
          <p className="mt-1 text-xs text-slate-500">Khi khách gửi phương án từ Trợ lý AI, yêu cầu sẽ hiện ở đây.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {pageSlice(shown, current).map((r) => (
            <OpenRequestCard key={r.id} request={r} now={now} onOpen={async () => {
              try {
                const next = open(r.state) ? await joinOpenRequest(r.id) : await agencyOpenRequest(r.id);
                setDetail(next);
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Không mở được yêu cầu.");
                void load(true);
              }
            }} />
          ))}
        </div>
      )}
      <ListPager page={current} total={shown.length} onPage={setPage} />
    </div>
  );
}

function OpenRequestCard({ request: r, now, onOpen }: { request: OpenRequest; now: number; onOpen: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const total = r.budgetPerPerson ? r.budgetPerPerson * r.numberOfPeople : null;
  const state = STATE[r.state];
  return (
    <article className={`flex flex-col gap-3 rounded-2xl border bg-white p-4 shadow-2xs ${r.state === "new" ? "border-amber-200" : "border-slate-200"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${state.tone}`}>{state.label}</span>
            {open(r.state) && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                <Clock className="h-3 w-3" />{timeLeft(r.expiresAt, now)}
              </span>
            )}
            <span className="text-[11px] text-slate-400">#{r.id}</span>
          </div>
          <h3 className="mt-1.5 truncate text-base font-bold text-slate-900">{r.planName}</h3>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5 text-slate-400" />{r.destination}</span>
            <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5 text-slate-400" />{date(r.departureDate)} – {date(r.returnDate)}</span>
            <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5 text-slate-400" />{r.numberOfPeople} khách</span>
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-xl bg-slate-50 p-2.5">
          <span className="block text-slate-500">Ngân sách khách</span>
          <b className="text-slate-900">{r.budgetPerPerson ? `${formatVnd(r.budgetPerPerson)}/khách` : "Chưa nêu"}</b>
          {total ? <span className="block text-slate-500">Tổng ~{formatVnd(total)}</span> : null}
        </div>
        <div className="rounded-xl bg-sky-50 p-2.5">
          <span className="block text-slate-500">Giá tham khảo (AI)</span>
          <b className="text-[#075985]">{r.referencePricePerGuest ? `${formatVnd(r.referencePricePerGuest)}/khách` : "Chưa tính được"}</b>
          {r.myPricePerGuest ? <span className="block text-indigo-700">Bạn báo: {formatVnd(r.myPricePerGuest)}/khách</span> : null}
        </div>
      </div>

      {r.dayTitles.length > 0 && (
        <ol className="space-y-0.5 text-xs text-slate-600">
          {r.dayTitles.slice(0, 3).map((t, i) => <li key={i}><b className="text-slate-800">Ngày {i + 1}:</b> {t}</li>)}
          {r.dayTitles.length > 3 && <li className="text-slate-400">… và {r.dayTitles.length - 3} ngày nữa</li>}
        </ol>
      )}

      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-slate-600">
          <Building2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          <span className="truncate">{r.customerName}{r.businessName ? ` · ${r.businessName}` : ""}</span>
        </span>
        <Button size="sm" disabled={busy} className={open(r.state) ? "bg-[#075985] text-white hover:bg-[#0369a1]" : ""} variant={open(r.state) ? "default" : "outline"}
          onClick={async () => { setBusy(true); try { await onOpen(); } finally { setBusy(false); } }}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageCircle className="h-4 w-4" />}
          {open(r.state) ? "Xem & chat với khách" : "Xem lại"}
        </Button>
      </div>
    </article>
  );
}

function OpenRequestDetail({ request: r, onBack, onChanged }: { request: OpenRequest; onBack: () => void; onChanged: (next: OpenRequest) => void }) {
  const { openChat } = useChat();
  const [price, setPrice] = useState(r.myPricePerGuest ? String(r.myPricePerGuest) : "");
  const [note, setNote] = useState(r.myNote ?? "");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const days = [...(r.plan?.timelines ?? [])].sort((a, b) => a.dayNumber - b.dayNumber);
  const state = STATE[r.state];
  const context = { kind: "design-request" as const, id: r.id, title: `Yêu cầu mở #${r.id}`, subtitle: r.destination };

  // Mở trao đổi xong thì mở luôn khung chat với khách.
  useEffect(() => {
    if (r.state === "talking" || r.state === "new") void openChat(r.customerId, context).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.id]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const value = Number(price.replace(/[^\d]/g, ""));
    if (!(value >= 1000)) return setProblem("Nhập giá mỗi khách (đ).");
    setProblem("");
    setSaving(true);
    try {
      const next = await quoteOpenRequest(r.id, value, note.trim());
      onChanged({ ...next, plan: r.plan });
      toast.success(r.myQuotedAt ? "Đã cập nhật báo giá." : "Đã gửi báo giá sơ bộ cho khách.");
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Không gửi được báo giá.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="space-y-1">
          <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#075985]">
            <ArrowLeft className="h-3.5 w-3.5" /> Quay lại yêu cầu mở
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900">Yêu cầu mở #{r.id}</h1>
            <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${state.tone}`}>{state.label}</span>
            {open(r.state) && <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700"><Clock className="h-3 w-3" />{timeLeft(r.expiresAt)}</span>}
          </div>
          <p className="text-sm text-slate-500">{r.customerName}{r.businessName ? ` · ${r.businessName}` : ""}</p>
        </div>
        {(open(r.state) || r.state === "selected") && <ChatWithButton userId={r.customerId} context={context}>Chat với khách</ChatWithButton>}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_360px] lg:items-start">
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-[#075985]"><Sparkles className="h-4 w-4" />Phương án khách lên với AI</h2>
            <p className="mt-0.5 text-sm font-semibold text-slate-900">{r.planName}</p>
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{r.destination}</span>
              <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />{date(r.departureDate)} – {date(r.returnDate)}</span>
              <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5" />{r.numberOfPeople} khách</span>
              {r.departureProvinceName && <span>Khởi hành từ {r.departureProvinceName}</span>}
            </p>
          </div>
          {days.length === 0 ? <p className="text-sm text-slate-500">Không có lịch trình chi tiết.</p> : (
            <ol className="space-y-3">
              {days.map((d) => (
                <li key={d.dayNumber} className="rounded-xl border border-slate-100 bg-slate-50/60 p-3">
                  <p className="text-sm font-semibold text-slate-900">Ngày {d.dayNumber}: {d.title}</p>
                  {d.activities?.length ? (
                    <p className="mt-1 text-xs text-slate-600">{d.activities.map((a) => a.name).filter(Boolean).join(" → ")}</p>
                  ) : null}
                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                    {(d.meals ?? []).filter((m) => m.isDefault !== false).map((m, i) => (
                      <span key={`m${i}`} className="inline-flex items-center gap-1"><UtensilsCrossed className="h-3 w-3 text-slate-400" />{MEAL[m.mealType] ?? m.mealType}: {m.restaurantName}</span>
                    ))}
                    {(d.accommodations ?? []).filter((a) => a.isDefault !== false).map((a, i) => (
                      <span key={`h${i}`} className="inline-flex items-center gap-1"><BedDouble className="h-3 w-3 text-slate-400" />{a.hotelName}</span>
                    ))}
                  </div>
                </li>
              ))}
            </ol>
          )}
          {r.additionalInfo && (
            <div className="rounded-xl border border-amber-100 bg-amber-50/60 p-3 text-sm text-amber-900">
              <b>Khách ghi chú:</b>
              <p className="mt-1 whitespace-pre-wrap">{r.additionalInfo}</p>
            </div>
          )}
        </section>

        <aside className="space-y-4 lg:sticky lg:top-6">
          <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-2xs">
            <div className="flex items-center justify-between"><span className="text-slate-500">Ngân sách khách</span><b>{r.budgetPerPerson ? `${formatVnd(r.budgetPerPerson)}/khách` : "Chưa nêu"}</b></div>
            <div className="flex items-center justify-between"><span className="text-slate-500">Giá tham khảo (AI)</span><b className="text-[#075985]">{r.referencePricePerGuest ? `${formatVnd(r.referencePricePerGuest)}/khách` : "—"}</b></div>
            {r.hotelStars && <div className="flex items-center justify-between"><span className="text-slate-500">Khách sạn</span><b>{r.hotelStars}</b></div>}
            <p className="text-xs text-slate-500">Giá tham khảo do hệ thống tính từ giá dịch vụ trên TripOps, chỉ để đối chiếu.</p>
          </div>

          {r.state === "selected" ? (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
              <p className="flex items-center gap-2 font-semibold"><CheckCircle2 className="h-4 w-4" />Khách đã chọn công ty bạn</p>
              <p className="mt-1">Yêu cầu đã chuyển sang tab <b>Yêu cầu gửi trực tiếp</b>, phương án của khách là bản gốc để bạn thiết kế tour.</p>
            </div>
          ) : !open(r.state) ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
              <p className="flex items-center gap-2 font-semibold"><XCircle className="h-4 w-4" />{state.label}</p>
              {r.myPricePerGuest ? <p className="mt-1">Báo giá của bạn: {formatVnd(r.myPricePerGuest)}/khách.</p> : null}
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Wallet className="h-4 w-4 text-[#075985]" />Báo giá sơ bộ</h3>
              <label className="block text-xs font-semibold text-slate-700">
                Giá mỗi khách (đ) <span className="text-rose-600">*</span>
                <input inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d]/g, "").slice(0, 10))}
                  placeholder={r.referencePricePerGuest ? String(r.referencePricePerGuest) : "Ví dụ: 2000000"}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal outline-none focus:border-[#075985]" />
              </label>
              {Number(price) > 0 && <p className="text-xs text-slate-500">Tổng đoàn ~{formatVnd(Number(price) * r.numberOfPeople)}</p>}
              <label className="block text-xs font-semibold text-slate-700">
                Ghi chú cho khách
                <textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 2000))} rows={3}
                  placeholder="Giá gồm/không gồm, đổi khách sạn, xe đưa đón…"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal outline-none focus:border-[#075985]" />
              </label>
              {problem && <p className="text-xs text-rose-600">{problem}</p>}
              <Button type="submit" disabled={saving} className="w-full bg-[#075985] text-white hover:bg-[#0369a1]">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {r.myQuotedAt ? "Cập nhật báo giá" : "Gửi báo giá cho khách"}
              </Button>
              <p className="text-xs text-slate-500">Khách chỉ chọn được công ty đã báo giá. Bạn sửa được giá cho tới khi khách chọn.</p>
            </form>
          )}
        </aside>
      </div>
    </div>
  );
}
