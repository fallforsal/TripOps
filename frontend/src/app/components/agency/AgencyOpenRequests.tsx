import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft, Building2, CalendarDays, CheckCircle2, ChevronDown, Clock, EyeOff, Handshake, Loader2, MapPin, MessageCircle, Route, Send, Sparkles,
  SquarePen, Users, XCircle,
} from "lucide-react";
import type { Service, Tour, TourCompany } from "@/app/types";
import { Button } from "@/app/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/app/components/ui/dropdown-menu";
import { ChatWithButton } from "@/app/components/chat/ChatWithButton";
import { TourDetailPage } from "@/app/components/user/TourDetailPage";
import { TourFormPage } from "@/app/components/agency/AgencyTourManagement";
import { DesignCollaborationPanel } from "@/app/components/agency/DesignCollaborationPanel";
import { toast } from "@/app/lib/notifications";
import { confirmAction } from "@/app/lib/notificationDialogs";
import { formatVnd } from "@/app/lib/tourReview";
import { ListPager } from "@/app/components/common/ListPager";
import { pageSlice, clampPage } from "@/app/lib/pagination";
import { toConfiguration } from "@/app/services/wf02Tours";
import {
  acceptOpenRequest, agencyOpenPlan, agencyOpenRequest, agencyOpenRequests, openRequestToCustomRequest, planToTour, saveOpenPlan, sendOpenPlan, skipOpenRequest,
  timeLeft, unseenOpenCount, type OpenRequest, type OpenRequestState,
} from "@/app/services/openRequests";

const STATE: Record<OpenRequestState, { label: string; tone: string }> = {
  new: { label: "Mới", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  accepted: { label: "Đã nhận · chưa gửi khách", tone: "bg-sky-50 text-[#075985] border-sky-200" },
  sent: { label: "Đã gửi lộ trình cho khách", tone: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  selected: { label: "Được khách chọn", tone: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  lost: { label: "Khách chọn công ty khác", tone: "bg-slate-100 text-slate-600 border-slate-200" },
  expired: { label: "Hết hạn", tone: "bg-slate-100 text-slate-500 border-slate-200" },
  cancelled: { label: "Khách đã hủy", tone: "bg-slate-100 text-slate-500 border-slate-200" },
};
const FILTERS: { id: string; label: string; match: (s: OpenRequestState) => boolean }[] = [
  { id: "all", label: "Tất cả", match: () => true },
  { id: "new", label: "Mới", match: (s) => s === "new" },
  { id: "mine", label: "Đã nhận", match: (s) => s === "accepted" || s === "sent" },
  { id: "done", label: "Đã có kết quả", match: (s) => s === "selected" || s === "lost" || s === "expired" || s === "cancelled" },
];
const isOpen = (s: OpenRequestState) => s === "new" || s === "accepted" || s === "sent";
const mine = (s: OpenRequestState) => s === "accepted" || s === "sent";
const date = (value: string | null) => (value ? new Date(value).toLocaleDateString("vi-VN") : "");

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

type View =
  | { kind: "preview"; request: OpenRequest; tour: Tour }
  | { kind: "edit"; request: OpenRequest; tour: Tour; versions: number[] }
  | { kind: "collaborate"; request: OpenRequest };

// Nút viền: di chuột vào thì nổi lên (bóng đậm, nhích lên 1px).
const LIFT = "transition-all duration-150 hover:-translate-y-px hover:shadow-md active:translate-y-0 active:shadow-sm disabled:hover:translate-y-0 disabled:hover:shadow-none";
const SKIP_BUTTON = `border-rose-300 bg-white text-rose-600 hover:border-rose-400 hover:bg-rose-50 hover:text-rose-700 hover:shadow-rose-200 ${LIFT}`;
const ACCEPT_BUTTON = `bg-[#075985] text-white hover:bg-[#0369a1] hover:shadow-sky-300 ${LIFT}`;
const VIEW_BUTTON = `border-slate-300 bg-white text-slate-700 hover:border-[#075985] hover:bg-sky-50 hover:text-[#075985] hover:shadow-sky-200 ${LIFT}`;

/**
 * Tab "Yêu cầu mở": mọi Agency thấy yêu cầu, bấm Nhận hoặc Bỏ qua. Nhận thì có bản lộ trình riêng (lộ trình AI của khách làm gốc):
 * chỉnh giờ, điểm tham quan, thêm khách sạn, nhà hàng, giá mỗi khách ở tab Bảng giá, rồi gửi cho khách. Khách chọn một công ty.
 */
export function AgencyOpenRequests({ company, services, onDetailChange, onChosen, onEditChosen }: {
  company: TourCompany;
  services: Service[];
  onDetailChange?: (focused: boolean) => void;
  onChosen?: () => void;
  onEditChosen?: (requestId: number) => void;
}) {
  const [rows, setRows] = useState<OpenRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [view, setView] = useState<View | null>(null);
  const [selectedVersions, setSelectedVersions] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const seenSelected = useRef<Set<number>>(new Set());
  const onChosenRef = useRef(onChosen);
  onChosenRef.current = onChosen;

  const load = useCallback(async (background = false) => {
    try {
      const next = await agencyOpenRequests();
      setRows(next);
      setError("");
      const freshSelected = next.filter((r) => r.state === "selected" && !seenSelected.current.has(r.id));
      next.filter((r) => r.state === "selected").forEach((r) => seenSelected.current.add(r.id));
      if (freshSelected.length > 0) onChosenRef.current?.();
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
  useEffect(() => onDetailChange?.(view !== null), [view, onDetailChange]);

  const replace = (next: OpenRequest) => {
    setRows((old) => old.map((r) => (r.id === next.id ? { ...r, ...next, plan: undefined } : r)));
    if (next.state === "selected") onChosen?.();
  };

  const run = async (key: string, work: () => Promise<void>) => {
    setBusy(key);
    try { await work(); } catch (e) { toast.error(e instanceof Error ? e.message : "Thao tác không thành công."); void load(true); }
    finally { setBusy(null); }
  };

  const resolveVersion = (r: OpenRequest): number => {
    const picked = selectedVersions[r.id];
    if (picked && (!r.myVersions?.length || r.myVersions.some((v) => v.version === picked))) return picked;
    return r.mySharedVersion ?? r.myCurrentVersion ?? r.myVersions?.[0]?.version ?? 1;
  };

  /** "Xem lộ trình": chưa nhận thì xem lộ trình AI của khách như trang tour; đã nhận thì xem bản của mình. */
  const openPlan = (r: OpenRequest, version?: number) => run(`view-${r.id}`, async () => {
    const targetVersion = mine(r.state) ? (version ?? resolveVersion(r)) : undefined;
    const plan = await agencyOpenPlan(r.id, targetVersion);
    if (!plan) throw new Error("Yêu cầu này chưa có lộ trình.");
    setView({ kind: "preview", request: r, tour: planToTour(plan, company.id, mine(r.state) ? company.name : "Lộ trình khách lên với AI", targetVersion ?? 1) });
  });
  const edit = (r: OpenRequest, version?: number) => run(`edit-${r.id}`, async () => {
    const targetVersion = version ?? resolveVersion(r);
    const plan = await agencyOpenPlan(r.id, targetVersion);
    if (!plan) throw new Error("Yêu cầu này chưa có lộ trình.");
    const versions = r.myVersions?.length ? r.myVersions.map((v) => v.version) : [targetVersion];
    const tour = { ...planToTour(plan, company.id, company.name, targetVersion), companyLogo: company.logo, revision: r.revision ?? 1 };
    setView({ kind: "edit", request: r, tour, versions });
  });
  const collaborate = (r: OpenRequest) => setView({ kind: "collaborate", request: r });
  const accept = (r: OpenRequest, thenEdit = false) => run(`accept-${r.id}`, async () => {
    const next = await acceptOpenRequest(r.id);
    replace(next);
    toast.success("Đã nhận yêu cầu. Chỉnh lộ trình, thêm khách sạn, nhà hàng và giá rồi gửi cho khách.");
    if (thenEdit) {
      const targetVersion = next.myCurrentVersion ?? 1;
      const plan = await agencyOpenPlan(r.id, targetVersion);
      const versions = next.myVersions?.length ? next.myVersions.map((v) => v.version) : [targetVersion];
      if (plan) setView({ kind: "edit", request: next, tour: { ...planToTour(plan, company.id, company.name, targetVersion), companyLogo: company.logo }, versions });
    } else setView(null);
  });
  const skip = (r: OpenRequest) => run(`skip-${r.id}`, async () => {
    if (!(await confirmAction(`Bỏ qua yêu cầu #${r.id} (${r.destination})? Yêu cầu này sẽ không hiện trong danh sách của bạn nữa.`,
      { title: "Bỏ qua yêu cầu", confirmLabel: "Bỏ qua" }))) return;
    await skipOpenRequest(r.id);
    setRows((old) => old.filter((x) => x.id !== r.id));
    setView(null);
  });
  const send = (r: OpenRequest, version?: number) => run(`send-${r.id}`, async () => {
    const targetVersion = version ?? resolveVersion(r);
    const next = await sendOpenPlan(r.id, targetVersion);
    replace(next);
    setSelectedVersions((prev) => ({ ...prev, [r.id]: next.mySharedVersion ?? targetVersion }));
    toast.success(r.state === "sent" ? `Đã gửi lại lộ trình v${targetVersion} cho khách.` : `Đã gửi lộ trình v${targetVersion} và giá cho khách.`);
  });

  if (view?.kind === "collaborate") {
    const r = rows.find((x) => x.id === view.request.id) ?? view.request;
    return (
      <DesignCollaborationPanel
        request={openRequestToCustomRequest(r, company)}
        company={company}
        onClose={() => { setView(null); void load(true); }}
        onChanged={async () => { await load(true); }}
      />
    );
  }

  if (view?.kind === "edit") {
    const r = rows.find((x) => x.id === view.request.id) ?? view.request;
    const currentVersion = view.tour.version ?? 1;
    const hasCoHosts = Boolean(
      view.tour.coHosts?.some((h) => h.role === "partner" && (h.status === "accepted" || h.status === "pending")) ||
      (view.tour.agencyPricing?.length ?? 0) > 1,
    );
    return (
      <TourFormPage
        key={`open-${r.id}-${currentVersion}`}
        company={company}
        tour={view.tour}
        isCustomTour
        allowNewVersion
        ownershipCollaboration={hasCoHosts}
        onManageCoHosts={() => setView({ kind: "collaborate", request: r })}
        designVersions={view.versions}
        onDesignVersionChange={async (version) => {
          const nextPlan = await agencyOpenPlan(r.id, version);
          if (!nextPlan) throw new Error("Không tìm thấy phiên bản lộ trình.");
          const freshReq = await agencyOpenRequest(r.id).catch(() => r);
          setSelectedVersions((prev) => ({ ...prev, [r.id]: version }));
          setView({
            kind: "edit",
            request: freshReq,
            tour: { ...planToTour(nextPlan, company.id, company.name, version), companyLogo: company.logo, revision: freshReq.revision ?? 1 },
            versions: view.versions,
          });
        }}
        initialTab="itinerary"
        onBack={() => { setView(null); void load(true); }}
        onSubmit={async (data) => {
          const isCreatingNew = Boolean(data.createNewVersion);
          const targetVersion = data.version ?? currentVersion;
          const next = await saveOpenPlan(r.id, toConfiguration({ ...view.tour, ...data }), data.pendingTourImages, {
            version: targetVersion,
            createNewVersion: isCreatingNew,
            revision: view.tour.revision,
          });
          replace(next);
          if (next.myCurrentVersion) {
            setSelectedVersions((prev) => ({ ...prev, [r.id]: next.myCurrentVersion! }));
          }
          setView(null);
          void load(true);
          toast.success(
            isCreatingNew
              ? `Đã lưu phiên bản v${next.myCurrentVersion ?? targetVersion}. Chọn phiên bản này và bấm "Gửi cho khách" khi sẵn sàng.`
              : next.state === "sent" && next.mySharedVersion === targetVersion
                ? "Đã lưu. Khách thấy ngay bản mới."
                : "Đã lưu lộ trình. Bấm \"Gửi cho khách\" khi sẵn sàng.",
          );
        }}
      />
    );
  }

  if (view?.kind === "preview") {
    const r = rows.find((x) => x.id === view.request.id) ?? view.request;
    const pickedVersion = resolveVersion(r);
    return (
      <div className="space-y-3">
        <OpenRequestBar request={r} busy={busy} now={now}
          onBack={() => setView(null)}
          onAccept={() => accept(r, true)} onSkip={() => skip(r)} onEdit={() => edit(r, pickedVersion)} onCollaborate={() => collaborate(r)} onSend={(v) => send(r, v)} onEditChosen={onEditChosen} />
        <TourDetailPage tour={view.tour} services={services} currentUser={company} previewOnly onBack={() => setView(null)} />
      </div>
    );
  }

  const active = FILTERS.find((f) => f.id === filter) ?? FILTERS[0];
  const shown = rows.filter((r) => active.match(r.state));
  const current = clampPage(page, shown.length);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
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

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}
      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">Đang tải yêu cầu mở…</div>
      ) : shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center">
          <Sparkles className="mx-auto h-7 w-7 text-slate-300" />
          <p className="mt-2 text-sm font-semibold text-slate-700">Chưa có yêu cầu mở nào</p>
          <p className="mt-1 text-xs text-slate-500">Khi khách thiết kế tour với AI và gửi đi, yêu cầu sẽ hiện ở đây.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {pageSlice(shown, current).map((r) => {
            const selectedVersion = resolveVersion(r);
            return (
              <OpenRequestCard key={r.id} request={r} now={now} busy={busy}
                onView={() => openPlan(r)} onAccept={() => accept(r)} onSkip={() => skip(r)} onEdit={() => edit(r, selectedVersion)} onCollaborate={() => collaborate(r)} onSend={(v) => send(r, v)} onEditChosen={onEditChosen} />
            );
          })}
        </div>
      )}
      <ListPager page={current} total={shown.length} onPage={setPage} />
    </div>
  );
}

const chatContext = (r: OpenRequest) => ({ kind: "design-request" as const, id: r.id, title: `Yêu cầu mở #${r.id}`, subtitle: r.destination });

/** Nút gộp "Gửi cho khách" / "Gửi lại cho khách": có nhiều version thì bấm mở menu chọn v1, v2... để gửi ngay. */
function SendVersionButton({ request: r, busy, size = "sm", onSend }: {
  request: OpenRequest; busy: string | null; size?: "sm" | "default";
  onSend: (version: number) => void;
}) {
  const sending = busy === `send-${r.id}`;
  const versions = r.myVersions?.length
    ? r.myVersions
    : [{ version: r.mySharedVersion ?? r.myCurrentVersion ?? 1, pricePerGuest: r.myPricePerGuest, updatedAt: r.myQuotedAt ?? r.createdAt, isShared: r.state === "sent" }];
  const hasAnyPriced = versions.some((v) => (v.pricePerGuest ?? 0) > 0);
  const label = r.state === "sent" ? "Gửi lại cho khách" : "Gửi cho khách";
  const single = versions[0];

  if (versions.length <= 1) {
    return (
      <Button
        size={size}
        disabled={busy !== null || !hasAnyPriced}
        onClick={() => onSend(single?.version ?? 1)}
        title={hasAnyPriced ? undefined : "Mở \"Chỉnh lộ trình & giá\", điền giá ở tab Bảng giá rồi lưu"}
        className="bg-[#075985] text-white hover:bg-[#0369a1]"
      >
        {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        {label}
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size={size}
          disabled={busy !== null || !hasAnyPriced}
          title={hasAnyPriced ? "Chọn phiên bản để gửi cho khách" : "Mở \"Chỉnh lộ trình & giá\", điền giá ở tab Bảng giá rồi lưu"}
          className="bg-[#075985] text-white hover:bg-[#0369a1]"
        >
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          {label}
          <ChevronDown className="h-3.5 w-3.5 opacity-80" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 bg-white">
        <DropdownMenuLabel className="text-xs font-semibold text-slate-600">
          Chọn phiên bản gửi cho khách
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {versions.map((v) => {
          const priced = (v.pricePerGuest ?? 0) > 0;
          const isCurrentShared = v.isShared || r.mySharedVersion === v.version;
          return (
            <DropdownMenuItem
              key={v.version}
              disabled={!priced}
              onClick={() => onSend(v.version)}
              className="flex cursor-pointer items-center justify-between gap-2 py-2 text-xs"
            >
              <span className="font-semibold text-slate-800">
                Phiên bản v{v.version}
                {isCurrentShared && (
                  <span className="ml-1.5 rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                    Đang gửi
                  </span>
                )}
              </span>
              <span className={`tabular-nums ${priced ? "font-semibold text-[#075985]" : "text-slate-400"}`}>
                {priced ? `${formatVnd(v.pricePerGuest!)}/khách` : "Chưa có giá"}
              </span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function OpenRequestCard({ request: r, now, busy, onView, onAccept, onSkip, onEdit, onCollaborate, onSend, onEditChosen }: {
  request: OpenRequest; now: number; busy: string | null;
  onView: () => void; onAccept: () => void; onSkip: () => void; onEdit: () => void; onCollaborate: () => void; onSend: (version: number) => void;
  onEditChosen?: (requestId: number) => void;
}) {
  const total = r.budgetPerPerson ? r.budgetPerPerson * r.numberOfPeople : null;
  const state = STATE[r.state];
  const spin = (key: string) => busy === `${key}-${r.id}`;
  const acceptedPartners = r.coHosts?.filter((h) => h.role === "partner" && h.status === "accepted").length ?? 0;
  const pendingPartners = r.coHosts?.filter((h) => h.role === "partner" && h.status === "pending").length ?? 0;
  return (
    <article className={`flex flex-col gap-3 rounded-2xl border bg-white p-4 shadow-2xs ${r.state === "new" ? "border-amber-200" : "border-slate-200"}`}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${state.tone}`}>{state.label}</span>
          {isOpen(r.state) && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
              <Clock className="h-3 w-3" />{timeLeft(r.expiresAt, now)}
            </span>
          )}
          {(r.hasCollaborations || acceptedPartners > 0 || pendingPartners > 0) && (
            <span className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800">
              <Handshake className="h-3 w-3" />
              {acceptedPartners > 0
                ? `Liên minh (${acceptedPartners + 1})`
                : pendingPartners > 0
                  ? `Chờ ${pendingPartners} đối tác`
                  : "Có liên minh"}
            </span>
          )}
          <span className="text-[11px] text-slate-400">#{r.id}</span>
        </div>
        <h3 className="mt-1.5 truncate text-base font-bold text-slate-900">{r.planName}</h3>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5 text-slate-400" />{r.destination}</span>
          <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5 text-slate-400" />{date(r.departureDate)} – {date(r.returnDate)}</span>
          <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5 text-slate-400" />{r.numberOfPeople} khách</span>
          {r.departureProvinceName && <span>Khởi hành từ {r.departureProvinceName}</span>}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-xl bg-slate-50 p-2.5">
          <span className="block text-slate-500">Ngân sách khách</span>
          <b className="text-slate-900">{r.budgetPerPerson ? `${formatVnd(r.budgetPerPerson)}/khách` : "Chưa nêu"}</b>
          {total ? <span className="block text-slate-500">Tổng ~{formatVnd(total)}</span> : null}
        </div>
        <div className="rounded-xl bg-sky-50 p-2.5">
          <span className="block text-slate-500">Giá tổng dự kiến (AI)</span>
          <b className="text-[#075985]">{r.referencePricePerGuest ? `${formatVnd(r.referencePricePerGuest)}/khách` : "Chưa tính được"}</b>
          {r.myPricePerGuest ? <span className="block text-indigo-700">Giá của bạn: {formatVnd(r.myPricePerGuest)}/khách</span> : null}
        </div>
      </div>

      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-slate-600">
          <Building2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          <span className="truncate">{r.customerName}{r.businessName ? ` · ${r.businessName}` : ""}</span>
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {r.state === "new" && (
            <>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={onSkip} className={SKIP_BUTTON}>
                {spin("skip") ? <Loader2 className="h-4 w-4 animate-spin" /> : <EyeOff className="h-4 w-4" />} Bỏ qua
              </Button>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={onView} className={VIEW_BUTTON}>
                {spin("view") ? <Loader2 className="h-4 w-4 animate-spin" /> : <Route className="h-4 w-4" />} Xem lộ trình
              </Button>
              <Button size="sm" disabled={busy !== null} onClick={onAccept} className={ACCEPT_BUTTON}>
                {spin("accept") ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Nhận
              </Button>
            </>
          )}
          {mine(r.state) && (
            <>
              <ChatWithButton userId={r.customerId} context={chatContext(r)}>Chat</ChatWithButton>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={onCollaborate} className="border-teal-200 text-teal-800 hover:bg-teal-50">
                <Handshake className="h-4 w-4 text-teal-700" />
                {acceptedPartners > 0 ? `Liên minh (${acceptedPartners + 1})` : "Mời đối tác"}
              </Button>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={onEdit}>
                {spin("edit") ? <Loader2 className="h-4 w-4 animate-spin" /> : <SquarePen className="h-4 w-4" />} Chỉnh lộ trình & giá
              </Button>
              <SendVersionButton request={r} busy={busy} onSend={onSend} />
            </>
          )}
          {!isOpen(r.state) && (
            r.state === "selected" && onEditChosen ? (
              <Button size="sm" disabled={busy !== null} onClick={() => onEditChosen(r.id)} className={ACCEPT_BUTTON}>
                <SquarePen className="h-4 w-4" /> Xem &amp; Chỉnh lộ trình
              </Button>
            ) : (
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={onView} className={VIEW_BUTTON}>
                <Route className="h-4 w-4" /> Xem lộ trình
              </Button>
            )
          )}
        </div>
      </div>
    </article>
  );
}

/** Thanh trên cùng khi xem lộ trình: trạng thái, hạn, và các nút Nhận / Bỏ qua hoặc Chỉnh / Gửi. */
function OpenRequestBar({ request: r, busy, now, onBack, onAccept, onSkip, onEdit, onCollaborate, onSend, onEditChosen }: {
  request: OpenRequest; busy: string | null; now: number;
  onBack: () => void; onAccept: () => void; onSkip: () => void; onEdit: () => void; onCollaborate: () => void; onSend: (version: number) => void;
  onEditChosen?: (requestId: number) => void;
}) {
  const state = STATE[r.state];
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
      <div className="space-y-1">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#075985]">
          <ArrowLeft className="h-3.5 w-3.5" /> Quay lại yêu cầu mở
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-lg font-bold text-slate-900">Yêu cầu mở #{r.id} · {r.destination}</h1>
          <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${state.tone}`}>{state.label}</span>
          {isOpen(r.state) && <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700"><Clock className="h-3 w-3" />{timeLeft(r.expiresAt, now)}</span>}
        </div>
        <p className="text-xs text-slate-500">
          {r.state === "new" ? "Lộ trình khách lên với AI. Nhận yêu cầu để có bản riêng: chỉnh giờ, điểm tham quan, thêm khách sạn, nhà hàng và giá."
            : mine(r.state) ? "Bản lộ trình của công ty bạn, đúng như khách sẽ thấy." : r.state === "selected"
              ? "Khách đã chọn công ty bạn. Yêu cầu đã chuyển sang tab Yêu cầu gửi trực tiếp để hoàn thiện tour." : "Yêu cầu đã đóng."}
          {r.additionalInfo ? ` Ghi chú của khách: ${r.additionalInfo.split("\n")[0]}` : ""}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {r.state === "new" && (
          <>
            <Button variant="outline" disabled={busy !== null} onClick={onSkip} className={SKIP_BUTTON}><XCircle className="h-4 w-4" /> Bỏ qua</Button>
            <Button disabled={busy !== null} onClick={onAccept} className={ACCEPT_BUTTON}>
              {busy === `accept-${r.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Nhận yêu cầu
            </Button>
          </>
        )}
        {mine(r.state) && (
          <>
            <ChatWithButton userId={r.customerId} context={chatContext(r)}><MessageCircle className="h-4 w-4" /> Chat với khách</ChatWithButton>
            <Button variant="outline" disabled={busy !== null} onClick={onCollaborate} className="border-teal-200 text-teal-800 hover:bg-teal-50">
              <Handshake className="h-4 w-4 text-teal-700" /> Mời đối tác
            </Button>
            <Button variant="outline" disabled={busy !== null} onClick={onEdit}><SquarePen className="h-4 w-4" /> Chỉnh lộ trình & giá</Button>
            <SendVersionButton request={r} busy={busy} size="default" onSend={onSend} />
          </>
        )}
        {r.state === "selected" && onEditChosen && (
          <Button disabled={busy !== null} onClick={() => onEditChosen(r.id)} className={ACCEPT_BUTTON}>
            <SquarePen className="h-4 w-4" /> Xem &amp; Chỉnh lộ trình
          </Button>
        )}
      </div>
    </div>
  );
}
