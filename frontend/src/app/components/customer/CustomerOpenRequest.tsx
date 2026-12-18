import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft, ArrowLeftRight, BedDouble, Building2, CalendarDays, Check, CheckCircle2, Clock, Handshake, Loader2, MapPin, RefreshCw, Route, Sparkles, Star, Users,
  UtensilsCrossed, Wallet,
} from "lucide-react";
import type { CustomTourRequest, Service, Tour } from "@/app/types";
import { TourDetailPage } from "@/app/components/user/TourDetailPage";
import { CustomRequestDetailModal } from "@/app/components/common/CustomRequestDetailModal";
import { OpenOfferCompare } from "@/app/components/customer/OpenOfferCompare";
import { Button } from "@/app/components/ui/button";
import { ChatWithButton } from "@/app/components/chat/ChatWithButton";
import { NotificationMessage } from "@/app/components/ui/NotificationMessage";
import { confirmAction } from "@/app/lib/notificationDialogs";
import { toast } from "@/app/lib/notifications";
import { formatVnd } from "@/app/lib/tourReview";
import { chooseOpenOffer, openRequestOffers, planToTour, timeLeft, type OpenOffer, type OpenRequestOffers } from "@/app/services/openRequests";

const date = (value: string) => new Date(value).toLocaleDateString("vi-VN");
const MEAL: Record<string, string> = { breakfast: "Sáng", lunch: "Trưa", dinner: "Tối" };

/**
 * Khách xem yêu cầu mở: lộ trình AI của mình, các công ty đã nhận yêu cầu; công ty đã gửi thì có lộ trình riêng
 * (khách sạn, nhà hàng, giờ của công ty đó) và giá mỗi khách. Khách chọn một công ty đã gửi.
 * Chọn xong, yêu cầu đi tiếp như yêu cầu gửi trực tiếp cho công ty đó.
 */
export function CustomerOpenRequest({ request, services, onBack, onChanged, onCancel }: {
  request: CustomTourRequest;
  services: Service[];
  onBack: () => void;
  onChanged: () => Promise<void> | void;
  onCancel: (id: string) => Promise<void>;
}) {
  const [data, setData] = useState<OpenRequestOffers | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  /** Đang xem lộ trình của một công ty (hiển thị như trang tour). */
  const [viewing, setViewing] = useState<{ offer: OpenOffer; tour: Tour } | null>(null);
  /** Danh sách tối đa 2 offer khách chọn để so sánh song song. */
  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [comparing, setComparing] = useState(false);

  const load = useCallback(async (background = false) => {
    if (!background) setLoading(true);
    try {
      setData(await openRequestOffers(request.id));
      setError("");
    } catch (e) {
      if (!background) setError(e instanceof Error ? e.message : "Không tải được báo giá.");
    } finally {
      if (!background) setLoading(false);
    }
  }, [request.id]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(true), 10000);
    return () => window.clearInterval(timer);
  }, [load]);

  const choose = async (offer: OpenOffer) => {
    if (!offer.pricePerGuest) return;
    const total = offer.pricePerGuest * Number(request.numberOfPeople);
    if (!(await confirmAction(
      `${offer.agencyName}\nGiá: ${formatVnd(offer.pricePerGuest)}/khách (~${formatVnd(total)} cả đoàn)\n\n` +
      "Công ty này sẽ hoàn thiện tour theo lộ trình đã gửi để bạn xem và đặt. Các công ty còn lại sẽ được báo là bạn đã chọn công ty khác.",
      { title: "Chọn công ty lữ hành", confirmLabel: "Chọn công ty này", tone: "info" },
    ))) return;
    setBusy(offer.agencyId);
    try {
      await chooseOpenOffer(request.id, offer.agencyId);
      toast.success(`Đã chọn ${offer.agencyName}. Công ty sẽ bắt đầu thiết kế tour cho bạn.`);
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không chọn được công ty.");
      void load(true);
    } finally {
      setBusy(null);
    }
  };

  const plan = data?.plan;
  const days = [...(plan?.timelines ?? [])].sort((a, b) => a.dayNumber - b.dayNumber);
  const offers = data?.offers ?? [];
  const quoted = offers.filter((o) => o.sent);
  const quotedWithPlan = offers.filter((o) => o.sent && o.plan);
  const selectedCompareIds = compareIds.filter((id) => quotedWithPlan.some((o) => o.id === id));
  const comparePair = selectedCompareIds.length === 2
    ? ([
        quotedWithPlan.find((o) => o.id === selectedCompareIds[0])!,
        quotedWithPlan.find((o) => o.id === selectedCompareIds[1])!,
      ] as [OpenOffer, OpenOffer])
    : null;
  const expiresAt = data?.expiresAt ?? request.openUntil;

  const toggleCompare = (offerId: number) => {
    setCompareIds((prev) => {
      const valid = prev.filter((id) => quotedWithPlan.some((o) => o.id === id));
      if (valid.includes(offerId)) return valid.filter((id) => id !== offerId);
      if (valid.length >= 2) return [valid[1], offerId];
      return [...valid, offerId];
    });
  };

  const startCompare = () => {
    if (comparePair) {
      setComparing(true);
      return;
    }
    if (quotedWithPlan.length === 2) {
      setCompareIds([quotedWithPlan[0].id, quotedWithPlan[1].id]);
      setComparing(true);
    }
  };

  if (viewing) {
    const o = offers.find((x) => x.id === viewing.offer.id) ?? viewing.offer;
    return (
      <div className="mx-auto max-w-6xl space-y-3 pb-12">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div>
            <button type="button" onClick={() => setViewing(null)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#075985]">
              <ArrowLeft className="h-3.5 w-3.5" /> {comparing ? "Quay lại so sánh 2 lộ trình" : `Quay lại yêu cầu #${request.id}`}
            </button>
            <h1 className="mt-1 text-lg font-bold text-slate-900">Lộ trình của {o.agencyName}</h1>
            {o.pricePerGuest ? <p className="text-sm text-slate-600">Giá {formatVnd(o.pricePerGuest)}/khách · ~{formatVnd(o.pricePerGuest * Number(request.numberOfPeople))} cả đoàn</p> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <ChatWithButton userId={o.agencyId} context={{ kind: "design-request", id: Number(request.id), title: `Yêu cầu mở #${request.id}`, subtitle: request.destinations }}>
              Chat với công ty
            </ChatWithButton>
            {o.sent && o.status === "active" && (
              <Button disabled={busy !== null} className="bg-[#075985] text-white hover:bg-[#0369a1]" onClick={() => void choose(o)}>
                {busy === o.agencyId ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Chọn công ty này
              </Button>
            )}
          </div>
        </div>
        <TourDetailPage tour={viewing.tour} services={services} previewOnly onBack={() => setViewing(null)} />
      </div>
    );
  }

  if (comparing && comparePair) {
    return (
      <OpenOfferCompare
        request={request}
        offers={quotedWithPlan}
        pair={comparePair}
        referencePricePerGuest={data?.referencePricePerGuest}
        busy={busy}
        onChangePair={(nextIds) => setCompareIds(nextIds)}
        onBack={() => setComparing(false)}
        onViewFull={(o) => setViewing({ offer: o, tour: planToTour(o.plan!, o.agencyId, o.agencyName) })}
        onChoose={(o) => void choose(o)}
      />
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="space-y-1">
          <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 transition hover:text-[#075985]">
            <ArrowLeft className="h-3.5 w-3.5" /> Quay lại danh sách yêu cầu
          </button>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold text-slate-900">Yêu cầu mở #{request.id}</h1>
            <span className="rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-[#075985]">Đang nhận báo giá</span>
            {expiresAt && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700">
                <Clock className="h-3 w-3" />{timeLeft(expiresAt)}
              </span>
            )}
          </div>
          <p className="text-sm text-slate-500">Các công ty lữ hành nhận yêu cầu, chỉnh lộ trình theo cách điều phối của họ (giờ, khách sạn, nhà hàng) rồi gửi kèm giá. Bạn xem từng lộ trình và chọn một công ty trước khi hết hạn.</p>
        </div>
        <Button size="sm" variant="outline" disabled={loading} onClick={() => void load()}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Tải lại
        </Button>
      </div>

      {error && <NotificationMessage tone="error" message={error} />}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_380px] lg:items-start">
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-[#075985]">
              <Building2 className="h-4 w-4" /> Công ty đã nhận yêu cầu
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">{quoted.length}/{offers.length}</span>
            </h2>
            {quotedWithPlan.length >= 2 && (
              <div className="flex flex-wrap items-center gap-2">
                {selectedCompareIds.length > 0 && (
                  <Button size="sm" variant="ghost" className="h-8 px-2.5 text-xs text-slate-500" onClick={() => setCompareIds([])}>
                    Bỏ chọn
                  </Button>
                )}
                <Button
                  size="sm"
                  variant={comparePair || quotedWithPlan.length === 2 ? "default" : "outline"}
                  disabled={quotedWithPlan.length > 2 && !comparePair}
                  className={comparePair || quotedWithPlan.length === 2 ? "bg-[#075985] text-white hover:bg-[#0369a1]" : ""}
                  onClick={startCompare}
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  {comparePair || quotedWithPlan.length === 2
                    ? "So sánh 2 lộ trình"
                    : `So sánh (${selectedCompareIds.length}/2)`}
                </Button>
              </div>
            )}
          </div>
          {quotedWithPlan.length >= 2 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-100 bg-sky-50/50 px-3.5 py-2.5 text-xs text-slate-600">
              {comparePair ? (
                <>
                  <span>
                    Đã chọn so sánh: <strong className="text-[#075985]">{comparePair[0].agencyName}</strong> và{" "}
                    <strong className="text-teal-700">{comparePair[1].agencyName}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setComparing(true)}
                    className="font-bold text-[#075985] underline-offset-2 hover:underline"
                  >
                    Mở bảng so sánh →
                  </button>
                </>
              ) : selectedCompareIds.length === 1 ? (
                <span>
                  Đã chọn <strong className="text-[#075985]">{quotedWithPlan.find((o) => o.id === selectedCompareIds[0])?.agencyName}</strong>. Chọn thêm 1 công ty nữa để so sánh.
                </span>
              ) : quotedWithPlan.length === 2 ? (
                <span>Chọn 2 công ty bên dưới hoặc nhấn <b>So sánh 2 lộ trình</b> để đối chiếu lịch trình, khách sạn, bữa ăn và giá.</span>
              ) : (
                <span>Tích chọn 2 công ty bên dưới để so sánh lộ trình song song ({selectedCompareIds.length}/2).</span>
              )}
            </div>
          )}
          {loading && !data ? (
            <p className="py-8 text-center text-sm text-slate-500">Đang tải…</p>
          ) : offers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-8 text-center">
              <Clock className="mx-auto h-7 w-7 text-slate-300" />
              <p className="mt-2 text-sm font-semibold text-slate-700">Chưa có công ty nào nhận</p>
              <p className="mt-1 text-xs text-slate-500">Mọi công ty lữ hành trên TripOps đã thấy yêu cầu của bạn. Bạn sẽ có thông báo khi có công ty gửi lộ trình và giá.</p>
            </div>
          ) : (
            <ul className="space-y-3">
              {offers.map((o) => {
                const compareIdx = selectedCompareIds.indexOf(o.id);
                const isCompared = compareIdx !== -1;
                const slotLabel = compareIdx === 0 ? "A" : compareIdx === 1 ? "B" : null;
                return (
                <li key={o.id} className={`rounded-xl border p-4 transition ${isCompared ? "border-[#075985] bg-sky-50/60 ring-2 ring-sky-100" : o.pricePerGuest ? "border-sky-200 bg-sky-50/40" : "border-slate-200 bg-white"}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      {o.logoUrl ? <img src={o.logoUrl} alt="" className="h-10 w-10 shrink-0 rounded-lg border border-slate-200 object-cover" />
                        : <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100"><Building2 className="h-5 w-5 text-slate-400" /></span>}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-bold text-slate-900">{o.agencyName}</p>
                          {(o.plan?.coHosts?.filter((h) => h.status === "accepted").length ?? 0) > 1 && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800">
                              <Handshake className="h-3 w-3" />
                              Liên minh {o.plan!.coHosts!.filter((h) => h.status === "accepted").length} công ty
                            </span>
                          )}
                          {slotLabel && (
                            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold text-white ${slotLabel === "A" ? "bg-[#075985]" : "bg-teal-700"}`}>
                              So sánh {slotLabel}
                            </span>
                          )}
                        </div>
                        {(o.plan?.coHosts?.filter((h) => h.role === "partner" && h.status === "accepted").length ?? 0) > 0 && (
                          <p className="mt-0.5 text-xs text-teal-800">
                            Đồng tổ chức: {o.plan!.coHosts!.filter((h) => h.role === "partner" && h.status === "accepted").map((h) => h.companyName).join(", ")}
                          </p>
                        )}
                        <p className="flex flex-wrap items-center gap-x-3 text-xs text-slate-500">
                          {o.ratingAverage ? <span className="inline-flex items-center gap-0.5"><Star className="h-3 w-3 fill-amber-400 text-amber-400" />{o.ratingAverage.toFixed(1)} ({o.reviewCount})</span> : <span>Chưa có đánh giá</span>}
                          <span>{o.publishedTourCount} tour</span>
                          <span>{o.completedTrips} chuyến đã đi</span>
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      {o.sent && o.pricePerGuest ? (
                        <>
                          <p className="text-lg font-bold tabular-nums text-[#075985]">{formatVnd(o.pricePerGuest)}<span className="text-xs font-normal text-slate-500">/khách</span></p>
                          <p className="text-xs text-slate-500">~{formatVnd(o.pricePerGuest * Number(request.numberOfPeople))} cả đoàn</p>
                        </>
                      ) : <p className="text-xs font-semibold text-slate-500">Đã nhận, đang chuẩn bị lộ trình</p>}
                    </div>
                  </div>
                  {o.note && <p className="mt-2 whitespace-pre-wrap rounded-lg bg-white px-3 py-2 text-xs text-slate-700">{o.note}</p>}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      {quotedWithPlan.length >= 2 && o.sent && o.plan && (
                        <Button
                          size="sm"
                          type="button"
                          variant={isCompared ? "default" : "outline"}
                          className={isCompared ? "bg-[#075985] text-white hover:bg-[#0369a1]" : "bg-white text-slate-700"}
                          onClick={() => toggleCompare(o.id)}
                        >
                          {isCompared ? <Check className="h-3.5 w-3.5" /> : <ArrowLeftRight className="h-3.5 w-3.5" />}
                          {isCompared ? `Đã chọn (${slotLabel})` : "Chọn so sánh"}
                        </Button>
                      )}
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      <ChatWithButton userId={o.agencyId} context={{ kind: "design-request", id: Number(request.id), title: `Yêu cầu mở #${request.id}`, subtitle: request.destinations }}>
                        Chat
                      </ChatWithButton>
                      {o.sent && o.plan && (
                        <Button size="sm" variant="outline" onClick={() => setViewing({ offer: o, tour: planToTour(o.plan!, o.agencyId, o.agencyName) })}>
                          <Route className="h-4 w-4" /> Xem lộ trình
                        </Button>
                      )}
                      {o.sent && o.pricePerGuest ? (
                        <Button size="sm" disabled={busy !== null} className="bg-[#075985] text-white hover:bg-[#0369a1]" onClick={() => void choose(o)}>
                          {busy === o.agencyId ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                          Chọn công ty này
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </li>
                );
              })}
            </ul>
          )}
        </section>

        <aside className="space-y-4 lg:sticky lg:top-6">
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Sparkles className="h-4 w-4 text-[#075985]" />Phương án của bạn</h2>
              <button type="button" onClick={() => setShowDetail(true)} className="text-xs font-semibold text-[#075985] hover:underline">
                Xem đầy đủ
              </button>
            </div>
            {plan?.name && <p className="text-sm font-semibold text-slate-800">{plan.name}</p>}
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{request.destinations}</span>
              <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />{date(request.departureDate)} – {date(request.returnDate)}</span>
              <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5" />{request.numberOfPeople} khách</span>
            </div>
            <div className="space-y-1 rounded-xl bg-sky-50 p-3 text-xs">
              {data?.referencePricePerGuest ? <p className="flex justify-between"><span className="text-slate-600">Giá tổng dự kiến</span><b className="text-[#075985]">{formatVnd(data.referencePricePerGuest)}/khách</b></p> : null}
              {Number(request.budgetPerPerson) > 0 && <p className="flex justify-between"><span className="text-slate-600"><Wallet className="mr-1 inline h-3 w-3" />Ngân sách của bạn</span><b>{formatVnd(Number(request.budgetPerPerson))}/khách</b></p>}
            </div>
            <ol className="space-y-2">
              {days.map((d) => (
                <li key={d.dayNumber} className="text-xs text-slate-600">
                  <b className="text-slate-800">Ngày {d.dayNumber}: {d.title}</b>
                  {(d.accommodations ?? []).filter((a) => a.isDefault !== false).map((a, i) => <span key={`h${i}`} className="mt-0.5 flex items-center gap-1"><BedDouble className="h-3 w-3" />{a.hotelName}</span>)}
                  {(d.meals ?? []).filter((m) => m.isDefault !== false).map((m, i) => <span key={`m${i}`} className="mt-0.5 flex items-center gap-1"><UtensilsCrossed className="h-3 w-3" />{MEAL[m.mealType] ?? m.mealType}: {m.restaurantName}</span>)}
                </li>
              ))}
            </ol>
            <Button variant="outline" size="sm" disabled={busy !== null} className="w-full border-rose-200 text-rose-700 hover:bg-rose-50"
              onClick={async () => {
                if (!(await confirmAction("Hủy yêu cầu mở này? Các công ty đang báo giá sẽ được thông báo."))) return;
                setBusy("cancel");
                try { await onCancel(request.id); } catch (e) { setError(e instanceof Error ? e.message : "Không thể hủy yêu cầu."); } finally { setBusy(null); }
              }}>
              Hủy yêu cầu
            </Button>
          </div>
        </aside>
      </div>

      <CustomRequestDetailModal isOpen={showDetail} onClose={() => setShowDetail(false)} request={request} userRole="customer"
        itinerary={days.map((d) => ({
          day: d.dayNumber,
          title: d.title,
          items: [...(d.activities ?? [])].sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0)).map((a) => a.name),
        }))} />
    </div>
  );
}
