import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  BedDouble,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  Filter,
  Handshake,
  Loader2,
  MapPin,
  Sparkles,
  Star,
  Ticket,
  Users,
  UtensilsCrossed,
  Wallet,
  X,
} from "lucide-react";
import type { CustomTourRequest } from "@/app/types";
import type { TourConfiguration } from "@/app/services/wf02Tours";
import type { OpenOffer } from "@/app/services/openRequests";
import { Button } from "@/app/components/ui/button";
import { ChatWithButton } from "@/app/components/chat/ChatWithButton";
import { formatVnd } from "@/app/lib/tourReview";

const MEAL_LABEL: Record<string, string> = {
  breakfast: "Sáng",
  lunch: "Trưa",
  dinner: "Tối",
};

const formatDate = (value: string) => new Date(value).toLocaleDateString("vi-VN");
const normalizeText = (value?: string | null) => (value ?? "").trim().toLowerCase();

function splitLines(
  raw?: string | null,
  owned?: { text: string }[] | null,
): string[] {
  const fromRaw = (raw ?? "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (fromRaw.length > 0) return fromRaw;
  return (owned ?? []).map((x) => x.text.trim()).filter(Boolean);
}

type DayItem = TourConfiguration["timelines"][number];

function dayHotel(day?: DayItem) {
  if (!day) return null;
  return day.accommodations?.find((a) => a.isDefault !== false) ?? day.accommodations?.[0] ?? null;
}

function dayMeals(day?: DayItem) {
  if (!day) return [];
  return (day.meals ?? []).filter((m) => m.isDefault !== false);
}

function dayAltCount(day?: DayItem) {
  if (!day) return { hotels: 0, meals: 0 };
  return {
    hotels: (day.accommodations ?? []).filter((a) => a.isDefault === false).length,
    meals: (day.meals ?? []).filter((m) => m.isDefault === false).length,
  };
}

function daySignature(day?: DayItem): string {
  if (!day) return "";
  const hotel = dayHotel(day);
  const meals = dayMeals(day)
    .map((m) => `${m.mealType}:${normalizeText(m.restaurantName)}:${m.time?.slice(0, 5) ?? ""}`)
    .join("|");
  const acts = [...(day.activities ?? [])]
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .map((a) => `${a.estimatedTime?.slice(0, 5) ?? ""}:${normalizeText(a.name)}`)
    .join("|");
  const events = (day.scheduleEvents ?? [])
    .map((e) => `${e.time?.slice(0, 5) ?? ""}:${normalizeText(e.text)}`)
    .join("|");
  return [
    normalizeText(day.title),
    normalizeText(day.description),
    hotel ? `${normalizeText(hotel.hotelName)}:${hotel.starRating}:${normalizeText(hotel.roomType)}` : "",
    meals,
    acts,
    events,
  ].join("##");
}

function countStats(plan: TourConfiguration) {
  const days = [...(plan.timelines ?? [])].sort((a, b) => a.dayNumber - b.dayNumber);
  const activities = days.reduce((sum, d) => sum + (d.activities?.length ?? 0), 0);
  const events = days.reduce((sum, d) => sum + (d.scheduleEvents?.length ?? 0), 0);
  const meals = days.reduce((sum, d) => sum + dayMeals(d).length, 0);
  const hotels = days
    .map((d) => dayHotel(d))
    .filter((h): h is NonNullable<ReturnType<typeof dayHotel>> => Boolean(h));
  const uniqueHotels = Array.from(
    new Map(hotels.map((h) => [`${normalizeText(h.hotelName)}-${h.starRating}`, h])).values(),
  );
  return { days, activities, events, meals, uniqueHotels };
}

interface OpenOfferCompareProps {
  request: CustomTourRequest;
  offers: OpenOffer[];
  pair: [OpenOffer, OpenOffer];
  referencePricePerGuest?: number | null;
  busy: string | null;
  onChangePair: (nextIds: [number, number]) => void;
  onBack: () => void;
  onViewFull: (offer: OpenOffer) => void;
  onChoose: (offer: OpenOffer) => void;
}

export function OpenOfferCompare({
  request,
  offers,
  pair,
  referencePricePerGuest,
  busy,
  onChangePair,
  onBack,
  onViewFull,
  onChoose,
}: OpenOfferCompareProps) {
  const [onlyDiffs, setOnlyDiffs] = useState(false);
  const [offerA, offerB] = pair;
  const planA = offerA.plan!;
  const planB = offerB.plan!;

  const guests = Math.max(1, Number(request.numberOfPeople) || 1);
  const budgetPerGuest = Number(request.budgetPerPerson) || 0;

  const statsA = useMemo(() => countStats(planA), [planA]);
  const statsB = useMemo(() => countStats(planB), [planB]);

  const priceA = offerA.pricePerGuest ?? 0;
  const priceB = offerB.pricePerGuest ?? 0;
  const priceDiff = Math.abs(priceA - priceB);

  const actNamesA = useMemo(
    () => new Set(statsA.days.flatMap((d) => (d.activities ?? []).map((a) => normalizeText(a.name))).filter(Boolean)),
    [statsA],
  );
  const actNamesB = useMemo(
    () => new Set(statsB.days.flatMap((d) => (d.activities ?? []).map((a) => normalizeText(a.name))).filter(Boolean)),
    [statsB],
  );

  const maxDayNumber = Math.max(
    statsA.days.reduce((m, d) => Math.max(m, d.dayNumber), 0),
    statsB.days.reduce((m, d) => Math.max(m, d.dayNumber), 0),
    statsA.days.length,
    statsB.days.length,
  );

  const dayRows = useMemo(() => {
    const rows: { dayNumber: number; dayA?: DayItem; dayB?: DayItem; different: boolean }[] = [];
    for (let n = 1; n <= maxDayNumber; n += 1) {
      const dayA = statsA.days.find((d) => d.dayNumber === n) ?? statsA.days[n - 1];
      const dayB = statsB.days.find((d) => d.dayNumber === n) ?? statsB.days[n - 1];
      const different = daySignature(dayA) !== daySignature(dayB);
      rows.push({ dayNumber: n, dayA, dayB, different });
    }
    return rows;
  }, [maxDayNumber, statsA.days, statsB.days]);

  const visibleDayRows = onlyDiffs ? dayRows.filter((r) => r.different) : dayRows;
  const diffDayCount = dayRows.filter((r) => r.different).length;

  const swapColumns = () => onChangePair([offerB.id, offerA.id]);

  const renderOfferHeaderCard = (offer: OpenOffer, otherOffer: OpenOffer, slot: "A" | "B") => {
    const plan = offer.plan!;
    const price = offer.pricePerGuest ?? 0;
    const otherPrice = otherOffer.pricePerGuest ?? 0;
    const total = price * guests;
    const isCheaper = price > 0 && otherPrice > 0 && price < otherPrice;
    const isMoreExpensive = price > 0 && otherPrice > 0 && price > otherPrice;
    const overBudget = budgetPerGuest > 0 && price > budgetPerGuest;
    const withinBudget = budgetPerGuest > 0 && price > 0 && price <= budgetPerGuest;
    const otherSelectedId = otherOffer.id;

    return (
      <div
        className={`flex flex-col justify-between rounded-2xl border p-4 shadow-2xs ${
          slot === "A" ? "border-sky-200 bg-sky-50/30" : "border-teal-200 bg-teal-50/30"
        }`}
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                slot === "A" ? "bg-[#075985] text-white" : "bg-teal-700 text-white"
              }`}
            >
              Phương án {slot}
            </span>

            {offers.length > 2 && (
              <select
                aria-label={`Chọn công ty cho phương án ${slot}`}
                value={offer.id}
                onChange={(e) => {
                  const nextId = Number(e.target.value);
                  if (nextId === otherSelectedId) {
                    swapColumns();
                  } else {
                    onChangePair(slot === "A" ? [nextId, otherSelectedId] : [otherSelectedId, nextId]);
                  }
                }}
                className="max-w-[220px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 focus:border-[#075985] focus:outline-none"
              >
                {offers.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.agencyName} ({o.pricePerGuest ? `${formatVnd(o.pricePerGuest)}/khách` : "Chưa có giá"})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-start gap-3">
            {offer.logoUrl ? (
              <img
                src={offer.logoUrl}
                alt=""
                className="h-11 w-11 shrink-0 rounded-xl border border-slate-200 bg-white object-cover"
              />
            ) : (
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-slate-400 ring-1 ring-slate-200">
                <Building2 className="h-5 w-5" />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-base font-bold text-slate-900">{offer.agencyName}</h2>
                {(plan.coHosts?.filter((h) => h.status === "accepted").length ?? 0) > 1 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800">
                    <Handshake className="h-3 w-3" />
                    Liên minh {plan.coHosts!.filter((h) => h.status === "accepted").length} công ty
                  </span>
                )}
              </div>
              {(plan.coHosts?.filter((h) => h.role === "partner" && h.status === "accepted").length ?? 0) > 0 && (
                <p className="mt-0.5 text-xs text-teal-800">
                  Đồng tổ chức: {plan.coHosts!.filter((h) => h.role === "partner" && h.status === "accepted").map((h) => h.companyName).join(", ")}
                </p>
              )}
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-500">
                {offer.ratingAverage ? (
                  <span className="inline-flex items-center gap-0.5 font-medium text-slate-700">
                    <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                    {offer.ratingAverage.toFixed(1)} ({offer.reviewCount})
                  </span>
                ) : (
                  <span>Chưa có đánh giá</span>
                )}
                <span>{offer.publishedTourCount} tour</span>
                <span>{offer.completedTrips} chuyến đã đi</span>
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-white/80 bg-white p-3">
            <p className="text-xs font-semibold text-slate-800">{plan.name}</p>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <p className="text-xl font-bold tabular-nums text-[#075985]">
                  {price > 0 ? formatVnd(price) : "Chưa báo giá"}
                  {price > 0 && <span className="text-xs font-normal text-slate-500">/khách</span>}
                </p>
                {price > 0 && (
                  <p className="text-xs text-slate-500">~{formatVnd(total)} cả đoàn ({guests} khách)</p>
                )}
              </div>
              <div className="flex flex-wrap justify-end gap-1.5">
                {isCheaper && (
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
                    Thấp hơn {formatVnd(priceDiff)}/khách
                  </span>
                )}
                {isMoreExpensive && (
                  <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
                    Cao hơn {formatVnd(priceDiff)}/khách
                  </span>
                )}
                {price > 0 && price === otherPrice && (
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                    Bằng giá
                  </span>
                )}
                {withinBudget && (
                  <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-[#075985]">
                    Trong ngân sách
                  </span>
                )}
                {overBudget && (
                  <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700">
                    Vượt ngân sách {formatVnd(price - budgetPerGuest)}
                  </span>
                )}
              </div>
            </div>
          </div>

          {offer.note && (
            <p className="whitespace-pre-wrap rounded-xl bg-white/90 px-3 py-2 text-xs text-slate-700 ring-1 ring-slate-200/70">
              <span className="font-semibold text-slate-800">Ghi chú: </span>
              {offer.note}
            </p>
          )}
        </div>

        <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-200/70 pt-3">
          <Button size="sm" variant="outline" className="bg-white" onClick={() => onViewFull(offer)}>
            <Eye className="h-3.5 w-3.5" />
            Xem chi tiết
          </Button>
          <ChatWithButton
            userId={offer.agencyId}
            context={{
              kind: "design-request",
              id: Number(request.id),
              title: `Yêu cầu mở #${request.id}`,
              subtitle: request.destinations,
            }}
          >
            Chat
          </ChatWithButton>
          {offer.sent && offer.status === "active" && price > 0 && (
            <Button
              size="sm"
              disabled={busy !== null}
              className="ml-auto bg-[#075985] text-white hover:bg-[#0369a1]"
              onClick={() => onChoose(offer)}
            >
              {busy === offer.agencyId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              Chọn công ty này
            </Button>
          )}
        </div>
      </div>
    );
  };

  const renderCompareRow = (
    label: string,
    valA: React.ReactNode,
    valB: React.ReactNode,
    isDifferent: boolean,
  ) => {
    if (onlyDiffs && !isDifferent) return null;
    return (
      <div
        className={`grid grid-cols-1 gap-2 rounded-xl border p-3 md:grid-cols-[180px_1fr_1fr] md:gap-4 ${
          isDifferent ? "border-amber-200/90 bg-amber-50/25" : "border-slate-100 bg-slate-50/40"
        }`}
      >
        <div className="flex items-center justify-between gap-2 md:flex-col md:items-start md:justify-center">
          <span className="text-xs font-bold text-slate-700">{label}</span>
          {isDifferent && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
              Khác nhau
            </span>
          )}
        </div>
        <div className="rounded-lg bg-white p-2.5 text-xs text-slate-700 ring-1 ring-slate-200/60">
          <p className="mb-1 text-[11px] font-bold text-[#075985] md:hidden">{offerA.agencyName}</p>
          {valA}
        </div>
        <div className="rounded-lg bg-white p-2.5 text-xs text-slate-700 ring-1 ring-slate-200/60">
          <p className="mb-1 text-[11px] font-bold text-teal-700 md:hidden">{offerB.agencyName}</p>
          {valB}
        </div>
      </div>
    );
  };

  const renderDayCell = (
    day: DayItem | undefined,
    agencyName: string,
    otherActivityNames: Set<string>,
  ) => {
    if (!day) {
      return (
        <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-4 text-xs text-slate-400">
          {agencyName} không có lịch trình cho ngày này
        </div>
      );
    }

    const hotel = dayHotel(day);
    const meals = dayMeals(day);
    const alts = dayAltCount(day);
    const activities = [...(day.activities ?? [])].sort((a, b) => a.orderIndex - b.orderIndex);
    const events = day.scheduleEvents ?? [];

    return (
      <div className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-3.5">
        <div>
          <p className="text-sm font-bold text-slate-900">{day.title || `Ngày ${day.dayNumber}`}</p>
          {day.description && <p className="mt-1 whitespace-pre-wrap text-xs text-slate-600">{day.description}</p>}
        </div>

        {/* Lưu trú ngày */}
        {hotel && (
          <div className="rounded-lg border border-indigo-100 bg-indigo-50/50 p-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-950">
                <BedDouble className="h-3.5 w-3.5 text-indigo-600" />
                {hotel.hotelName}
              </span>
              <span className="inline-flex items-center gap-1 text-amber-600">
                {hotel.starRating > 0 && (
                  <span className="inline-flex items-center gap-0.5 font-semibold">
                    {hotel.starRating}
                    <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                  </span>
                )}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
              {hotel.roomType && <span>Phòng: {hotel.roomType}</span>}
              {hotel.nightsCount > 0 && <span>{hotel.nightsCount} đêm</span>}
              {(hotel.supplier?.address || hotel.addressNotes) && (
                <span>{hotel.supplier?.address || hotel.addressNotes}</span>
              )}
              {alts.hotels > 0 && (
                <span className="font-medium text-indigo-700">+{alts.hotels} lựa chọn khách sạn khác</span>
              )}
            </div>
          </div>
        )}

        {/* Bữa ăn trong ngày */}
        {meals.length > 0 && (
          <div className="space-y-1.5">
            {meals.map((m, idx) => (
              <div
                key={m.id ?? `${m.mealType}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-1 rounded-lg border border-emerald-100 bg-emerald-50/50 px-2.5 py-1.5 text-xs"
              >
                <span className="inline-flex items-center gap-1.5 text-slate-800">
                  <UtensilsCrossed className="h-3.5 w-3.5 text-emerald-700" />
                  <b className="text-emerald-900">{MEAL_LABEL[m.mealType] ?? m.mealType}:</b>
                  <span>{m.restaurantName || "Theo chương trình"}</span>
                </span>
                <span className="flex items-center gap-2 text-[11px] text-slate-500">
                  {m.time && <span>{m.time.slice(0, 5)}</span>}
                  {alts.meals > 0 && idx === 0 && (
                    <span className="font-medium text-emerald-700">+{alts.meals} lựa chọn đổi món</span>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Điểm tham quan */}
        {activities.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
              Điểm tham quan ({activities.length})
            </p>
            <ul className="space-y-1.5">
              {activities.map((act, idx) => {
                const uniqueToThisOffer = act.name && !otherActivityNames.has(normalizeText(act.name));
                return (
                  <li
                    key={act.id ?? `${act.name}-${idx}`}
                    className={`rounded-lg border px-2.5 py-2 text-xs ${
                      uniqueToThisOffer ? "border-sky-200 bg-sky-50/60" : "border-slate-100 bg-slate-50/70"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                        <Ticket className="h-3.5 w-3.5 shrink-0 text-[#075985]" />
                        {act.estimatedTime && (
                          <span className="rounded bg-white px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-[#075985] ring-1 ring-slate-200">
                            {act.estimatedTime.slice(0, 5)}
                          </span>
                        )}
                        <span>{act.name}</span>
                      </span>
                      {uniqueToThisOffer && (
                        <span className="rounded-full bg-[#075985] px-2 py-0.5 text-[10px] font-semibold text-white">
                          Điểm riêng
                        </span>
                      )}
                    </div>
                    {act.description && <p className="mt-1 text-[11px] text-slate-600">{act.description}</p>}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Mốc giờ chi tiết nếu agency nhập riêng */}
        {events.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
              Mốc thời gian điều phối ({events.length})
            </p>
            <ul className="space-y-1">
              {events.map((ev, idx) => (
                <li key={ev.id ?? `${ev.time}-${idx}`} className="flex items-start gap-2 text-xs text-slate-700">
                  <span className="mt-0.5 shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-slate-700">
                    {ev.time?.slice(0, 5) || "--:--"}
                  </span>
                  <span>{ev.text}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {activities.length === 0 && events.length === 0 && !hotel && meals.length === 0 && (
          <p className="text-xs italic text-slate-400">Chưa có chi tiết hoạt động cho ngày này.</p>
        )}
      </div>
    );
  };

  const renderLines = (
    items: string[],
    emptyLabel = "Không ghi chú",
    variant: "include" | "exclude" = "include",
  ) =>
    items.length === 0 ? (
      <span className="text-slate-400">{emptyLabel}</span>
    ) : (
      <ul className="space-y-1">
        {items.map((line, i) => (
          <li
            key={i}
            className={`flex items-start gap-1.5 ${variant === "exclude" ? "text-red-600" : ""}`}
          >
            {variant === "exclude" ? (
              <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
            ) : (
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#075985]" />
            )}
            <span>{line}</span>
          </li>
        ))}
      </ul>
    );

  const highlightsA = splitLines(planA.highlights, planA.ownedHighlights);
  const highlightsB = splitLines(planB.highlights, planB.ownedHighlights);
  const inclusionsA = splitLines(planA.inclusions, planA.ownedInclusions);
  const inclusionsB = splitLines(planB.inclusions, planB.ownedInclusions);
  const exclusionsA = splitLines(planA.exclusions, planA.ownedExclusions);
  const exclusionsB = splitLines(planB.exclusions, planB.ownedExclusions);
  const policyA = splitLines(planA.cancellationPolicy, planA.ownedCancellationPolicy);
  const policyB = splitLines(planB.cancellationPolicy, planB.ownedCancellationPolicy);

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-12">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 transition hover:text-[#075985]"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Quay lại danh sách công ty (#{request.id})
          </button>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold text-slate-900">So sánh 2 lộ trình</h1>
            <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-[#075985]">
              {diffDayCount}/{dayRows.length} ngày có điểm khác biệt
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5" /> {request.destinations}
            </span>
            <span className="inline-flex items-center gap-1">
              <CalendarDays className="h-3.5 w-3.5" /> {formatDate(request.departureDate)} – {formatDate(request.returnDate)}
            </span>
            <span className="inline-flex items-center gap-1">
              <Users className="h-3.5 w-3.5" /> {guests} khách
            </span>
            {budgetPerGuest > 0 && (
              <span className="inline-flex items-center gap-1">
                <Wallet className="h-3.5 w-3.5" /> Ngân sách: {formatVnd(budgetPerGuest)}/khách
              </span>
            )}
            {referencePricePerGuest ? (
              <span className="inline-flex items-center gap-1">
                <Sparkles className="h-3.5 w-3.5" /> Dự kiến AI: {formatVnd(referencePricePerGuest)}/khách
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={onlyDiffs ? "default" : "outline"}
            className={onlyDiffs ? "bg-[#075985] text-white hover:bg-[#0369a1]" : ""}
            onClick={() => setOnlyDiffs((v) => !v)}
          >
            <Filter className="h-3.5 w-3.5" />
            {onlyDiffs ? "Đang lọc điểm khác biệt" : "Chỉ xem điểm khác biệt"}
          </Button>
          <Button size="sm" variant="outline" onClick={swapColumns}>
            <ArrowLeftRight className="h-3.5 w-3.5" />
            Đổi vị trí A ↔ B
          </Button>
        </div>
      </div>

      {/* 2 Offer Summary Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {renderOfferHeaderCard(offerA, offerB, "A")}
        {renderOfferHeaderCard(offerB, offerA, "B")}
      </div>

      {/* Overview & Policies Comparison */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <h2 className="flex items-center gap-2 border-b border-slate-100 pb-3 text-base font-bold text-[#075985]">
          <FileText className="h-4 w-4" /> Tổng quan & Dịch vụ bao gồm
        </h2>

        <div className="space-y-2.5">
          {renderCompareRow(
            "Thời lượng & Khởi hành",
            <div>
              <p className="font-semibold text-slate-900">
                {planA.durationDays} ngày {planA.durationNights} đêm
              </p>
              <p className="mt-0.5 text-slate-500">Khởi hành: {planA.departureLocation || "Chưa ghi"}</p>
            </div>,
            <div>
              <p className="font-semibold text-slate-900">
                {planB.durationDays} ngày {planB.durationNights} đêm
              </p>
              <p className="mt-0.5 text-slate-500">Khởi hành: {planB.departureLocation || "Chưa ghi"}</p>
            </div>,
            planA.durationDays !== planB.durationDays ||
              planA.durationNights !== planB.durationNights ||
              normalizeText(planA.departureLocation) !== normalizeText(planB.departureLocation),
          )}

          {renderCompareRow(
            "Quy mô lịch trình",
            <p>
              <b>{statsA.activities}</b> điểm tham quan · <b>{statsA.meals}</b> bữa ăn ·{" "}
              <b>{statsA.uniqueHotels.length}</b> khách sạn
              {statsA.events > 0 ? ` · ${statsA.events} mốc điều phối` : ""}
            </p>,
            <p>
              <b>{statsB.activities}</b> điểm tham quan · <b>{statsB.meals}</b> bữa ăn ·{" "}
              <b>{statsB.uniqueHotels.length}</b> khách sạn
              {statsB.events > 0 ? ` · ${statsB.events} mốc điều phối` : ""}
            </p>,
            statsA.activities !== statsB.activities ||
              statsA.meals !== statsB.meals ||
              statsA.uniqueHotels.length !== statsB.uniqueHotels.length,
          )}

          {renderCompareRow(
            "Khách sạn mặc định",
            statsA.uniqueHotels.length === 0 ? (
              <span className="text-slate-400">Chưa cấu hình khách sạn</span>
            ) : (
              <ul className="space-y-1">
                {statsA.uniqueHotels.map((h, i) => (
                  <li key={i} className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-800">{h.hotelName}</span>
                    <span className="shrink-0 text-amber-600">{h.starRating > 0 ? `${h.starRating}★` : ""}</span>
                  </li>
                ))}
              </ul>
            ),
            statsB.uniqueHotels.length === 0 ? (
              <span className="text-slate-400">Chưa cấu hình khách sạn</span>
            ) : (
              <ul className="space-y-1">
                {statsB.uniqueHotels.map((h, i) => (
                  <li key={i} className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-800">{h.hotelName}</span>
                    <span className="shrink-0 text-amber-600">{h.starRating > 0 ? `${h.starRating}★` : ""}</span>
                  </li>
                ))}
              </ul>
            ),
            statsA.uniqueHotels.map((h) => `${normalizeText(h.hotelName)}:${h.starRating}`).join("|") !==
              statsB.uniqueHotels.map((h) => `${normalizeText(h.hotelName)}:${h.starRating}`).join("|"),
          )}

          {(highlightsA.length > 0 || highlightsB.length > 0) &&
            renderCompareRow(
              "Điểm nổi bật",
              renderLines(highlightsA),
              renderLines(highlightsB),
              highlightsA.map(normalizeText).join("|") !== highlightsB.map(normalizeText).join("|"),
            )}

          {(inclusionsA.length > 0 || inclusionsB.length > 0) &&
            renderCompareRow(
              "Giá tour bao gồm",
              renderLines(inclusionsA),
              renderLines(inclusionsB),
              inclusionsA.map(normalizeText).join("|") !== inclusionsB.map(normalizeText).join("|"),
            )}

          {(exclusionsA.length > 0 || exclusionsB.length > 0) &&
            renderCompareRow(
              "Không bao gồm",
              renderLines(exclusionsA, "Không ghi chú", "exclude"),
              renderLines(exclusionsB, "Không ghi chú", "exclude"),
              exclusionsA.map(normalizeText).join("|") !== exclusionsB.map(normalizeText).join("|"),
            )}

          {(policyA.length > 0 || policyB.length > 0) &&
            renderCompareRow(
              "Chính sách hủy",
              renderLines(policyA),
              renderLines(policyB),
              policyA.map(normalizeText).join("|") !== policyB.map(normalizeText).join("|"),
            )}
        </div>
      </section>

      {/* Day-by-Day Synchronized Itinerary Comparison */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h2 className="flex items-center gap-2 text-base font-bold text-[#075985]">
            <Clock className="h-4 w-4" /> So sánh lịch trình từng ngày
          </h2>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#075985]" /> {offerA.agencyName}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-teal-700" /> {offerB.agencyName}
            </span>
          </div>
        </div>

        {visibleDayRows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-sm text-slate-500">
            Hai công ty hiện có lịch trình các ngày giống nhau hoàn toàn. Tắt bộ lọc "Chỉ xem điểm khác biệt" để xem toàn bộ lịch trình.
          </div>
        ) : (
          <div className="space-y-4">
            {visibleDayRows.map((row) => (
              <div
                key={row.dayNumber}
                className={`rounded-2xl border p-4 ${
                  row.different ? "border-sky-200 bg-sky-50/20" : "border-slate-200 bg-slate-50/40"
                }`}
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-900">
                    <span className="rounded-lg bg-[#075985] px-2.5 py-0.5 text-xs font-bold text-white">
                      Ngày {row.dayNumber}
                    </span>
                    {!row.different && (
                      <span className="rounded-full bg-slate-200/70 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                        Giống nhau
                      </span>
                    )}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  <div className="space-y-1.5">
                    <p className="text-xs font-bold text-[#075985]">Phương án A · {offerA.agencyName}</p>
                    {renderDayCell(row.dayA, offerA.agencyName, actNamesB)}
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-xs font-bold text-teal-700">Phương án B · {offerB.agencyName}</p>
                    {renderDayCell(row.dayB, offerB.agencyName, actNamesA)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
