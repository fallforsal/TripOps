import { useEffect, useState, type ComponentProps } from "react";
import { CheckCircle2, Clock, Eye, Handshake, PenSquare, XCircle } from "lucide-react";
import { AgencyCustomRequests } from "./AgencyCustomRequests";
import { AgencyDesignCoHosting } from "./DesignCollaborationPanel";
import { AgencyOpenRequests, useOpenRequestCounts } from "./AgencyOpenRequests";

type Props = ComponentProps<typeof AgencyCustomRequests> & {
  mode: "customers" | "partners";
};

export function AgencyDesignWorkspace({ mode, ...props }: Props) {
  const [focused, setFocused] = useState(false);
  const [focusDirectRequestId, setFocusDirectRequestId] = useState<string | null>(null);
  // "Yêu cầu chờ" | "Đã nhận yêu cầu" | "Đã được khách chọn"
  const [tab, setTab] = useState<"open" | "accepted" | "direct">(() => {
    const h = window.location.hash;
    if (h.includes("tab=accepted")) return "accepted";
    if (h.includes("tab=direct") || (!h.includes("tab=open") && h.includes("requestId="))) return "direct";
    return "open";
  });
  const initialCounts = useOpenRequestCounts(mode === "customers");
  const [liveCounts, setLiveCounts] = useState<{ pending: number; accepted: number } | null>(null);
  const openBadge = liveCounts?.pending ?? initialCounts.pending;
  const acceptedBadge = liveCounts?.accepted ?? initialCounts.accepted;
  useEffect(() => {
    const onHash = () => {
      const h = window.location.hash;
      if (h.includes("tab=open")) setTab("open");
      else if (h.includes("tab=accepted")) setTab("accepted");
      else if (h.includes("tab=direct") || h.includes("requestId=")) setTab("direct");
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const customers = props.requests.filter(request => request.targetCompanyId === props.company.id);
  const partners = props.requests.filter(request => request.targetCompanyId !== props.company.id);

  if (mode === "customers") {
    const designingCustomers = customers.filter(r => r.status === "reviewing").length;
    const sharedCustomers = customers.filter(r => r.status === "designed").length;
    const bookedCustomers = customers.filter(r => r.status === "booked").length;

    const stats = [
      { label: "Đang thiết kế", value: designingCustomers, icon: PenSquare, tone: "text-[#075985] bg-sky-50 border-sky-200/70" },
      { label: "Khách đang xem", value: sharedCustomers, icon: Eye, tone: "text-emerald-700 bg-emerald-50 border-emerald-200/70" },
      { label: "Đã đặt tour", value: bookedCustomers, icon: CheckCircle2, tone: "text-teal-700 bg-teal-50 border-teal-200/70" },
    ];

    return (
      <div className="min-w-0 w-full max-w-full space-y-5">
        {!focused && (
          <header className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-[#075985]">
                <PenSquare className="h-3.5 w-3.5" />
                Vai trò Chủ trì
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                Thiết kế tour theo yêu cầu
              </h1>
              <p className="max-w-2xl text-sm text-slate-500">
                Quản lý các yêu cầu đã được khách chọn từ Yêu cầu mở, thiết kế từng phiên bản, kiểm soát quyền xem và mời Agency đối tác khi cần.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2.5 lg:w-auto">
              {stats.map(stat => {
                const Icon = stat.icon;
                return (
                  <div key={stat.label} className={`flex flex-col justify-between rounded-xl border px-3.5 py-2.5 ${stat.tone}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium opacity-85">{stat.label}</span>
                      <Icon className="h-3.5 w-3.5 shrink-0 opacity-80" />
                    </div>
                    <span className="mt-1 text-xl font-bold tabular-nums">{stat.value}</span>
                  </div>
                );
              })}
            </div>
          </header>
        )}

        {!focused && (
          <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-2xs sm:w-fit" role="tablist" aria-label="Loại yêu cầu">
            {([
              ["open", "Yêu cầu chờ", openBadge, "bg-rose-600 text-white"],
              ["accepted", "Đã nhận yêu cầu", acceptedBadge, "bg-sky-100 text-[#075985]"],
              ["direct", "Đã được khách chọn", 0, "bg-rose-600 text-white"],
            ] as const).map(([id, label, badge, badgeTone]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ${tab === id ? "bg-[#075985] text-white" : "text-slate-600 hover:bg-slate-50"}`}>
                {label}
                {badge > 0 && <span className={`min-w-5 rounded-full px-1.5 text-[11px] font-bold leading-5 ${tab === id ? "bg-white text-[#075985]" : badgeTone}`}>{badge > 99 ? "99+" : badge}</span>}
              </button>
            ))}
          </div>
        )}

        {tab === "open" || tab === "accepted" ? (
          <AgencyOpenRequests
            company={props.company}
            services={props.services ?? []}
            scope={tab === "open" ? "pending" : "accepted"}
            onDetailChange={setFocused}
            onCountsChange={setLiveCounts}
            onAccepted={() => setTab("accepted")}
            onChosen={() => void props.onUpdateRequest("", {})}
            onEditChosen={(requestId) => {
              void props.onUpdateRequest("", {});
              setFocused(false);
              setFocusDirectRequestId(String(requestId));
              setTab("direct");
            }}
          />
        ) : (
          <AgencyCustomRequests
            {...props}
            requests={customers}
            embedded
            onDetailChange={setFocused}
            autoDesignRequestId={focusDirectRequestId}
            onAutoDesignConsumed={() => setFocusDirectRequestId(null)}
          />
        )}
      </div>
    );
  }

  const closedStatuses = new Set(["rejected", "revoked", "removed"]);
  const closedRequest = (r: (typeof partners)[number]) =>
    ["cancelled", "rejected", "closed"].includes(r.status) ||
    (Boolean(r.openOfferMeta) && !["active", "selected"].includes(r.openOfferMeta!.offerStatus));
  const myInvites = (r: (typeof partners)[number]) =>
    r.collaborationInvitations?.filter(i => i.companyId === props.company.id && i.status !== "uninvited") || [];

  const pendingPartners = partners.filter(r => !closedRequest(r) && myInvites(r).some(i => i.status === "pending")).length;
  const acceptedPartners = partners.filter(r => !closedRequest(r) && myInvites(r).some(i => i.status === "accepted")).length;
  const closedPartners = partners.filter(r => closedRequest(r) || myInvites(r).some(i => closedStatuses.has(i.status))).length;

  const partnerStats = [
    { label: "Chờ phản hồi", value: pendingPartners, icon: Clock, tone: "text-amber-700 bg-amber-50 border-amber-200/70" },
    { label: "Đã tham gia", value: acceptedPartners, icon: CheckCircle2, tone: "text-emerald-700 bg-emerald-50 border-emerald-200/70" },
    { label: "Kết thúc / Từ chối", value: closedPartners, icon: XCircle, tone: "text-slate-700 bg-slate-50 border-slate-200" },
  ];

  return (
    <div className="min-w-0 w-full max-w-full space-y-5">
      {!focused && (
        <header className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-semibold text-teal-800">
              <Handshake className="h-3.5 w-3.5" />
              Liên minh Đồng tổ chức
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Lời mời đối tác
            </h1>
            <p className="max-w-2xl text-sm text-slate-500">
              Xem lời mời hợp tác từ các Agency chủ trì, phản hồi tham gia và thiết kế chặng + báo giá của công ty bạn.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2.5 lg:w-auto">
            {partnerStats.map(stat => {
              const Icon = stat.icon;
              return (
                <div key={stat.label} className={`flex flex-col justify-between rounded-xl border px-3.5 py-2.5 ${stat.tone}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium opacity-85">{stat.label}</span>
                    <Icon className="h-3.5 w-3.5 shrink-0 opacity-80" />
                  </div>
                  <span className="mt-1 text-xl font-bold tabular-nums">{stat.value}</span>
                </div>
              );
            })}
          </div>
        </header>
      )}

      <AgencyDesignCoHosting
        requests={partners}
        company={props.company}
        tours={props.tours}
        embedded
        onDetailChange={setFocused}
        onChanged={async () => {
          await props.onUpdateRequest("", {});
        }}
      />
    </div>
  );
}
