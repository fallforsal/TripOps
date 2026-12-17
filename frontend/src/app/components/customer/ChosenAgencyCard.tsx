import { useEffect, useState } from "react";
import { Building2, Mail, MapPin, Phone, Star } from "lucide-react";
import type { TourCompany } from "@/app/types";
import { requestAgencies } from "@/app/services/customTourRequests";

// Danh sách công ty lữ hành chỉ tải một lần cho cả trang (thẻ ở cột phải và hộp "Xem đầy đủ" dùng chung).
let agencies: Promise<TourCompany[]> | null = null;
const loadAgencies = () => {
  agencies ??= requestAgencies().catch((error) => {
    agencies = null;
    throw error;
  });
  return agencies;
};

function useAgency(agencyId?: string) {
  const [agency, setAgency] = useState<TourCompany | null>(null);
  useEffect(() => {
    if (!agencyId) return;
    let alive = true;
    loadAgencies()
      .then((list) => alive && setAgency(list.find((a) => a.id === agencyId) ?? null))
      .catch(() => alive && setAgency(null));
    return () => {
      alive = false;
    };
  }, [agencyId]);
  return agency;
}

interface Props {
  agencyId?: string;
  /** Tên lưu trong yêu cầu, hiện khi chưa tải được hồ sơ công ty. */
  fallbackName?: string;
  /** "card": thẻ riêng ở cột phải; "section": nội dung trong hộp "Xem đầy đủ". */
  variant?: "card" | "section";
}

/** Thông tin công ty lữ hành phụ trách yêu cầu (công ty khách đã gửi hoặc đã chọn). */
export function ChosenAgencyCard({ agencyId, fallbackName, variant = "card" }: Props) {
  const agency = useAgency(agencyId);
  const name = agency?.name || fallbackName || "Công ty lữ hành";
  const rating = agency?.evidence?.ratingAverage;
  const reviews = agency?.evidence?.reviewCount ?? 0;
  const trips = agency?.evidence?.completedTrips ?? 0;

  const body = (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        {agency?.logo ? (
          <img src={agency.logo} alt={name} className="h-11 w-11 shrink-0 rounded-xl border border-slate-200 object-cover" />
        ) : (
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-base font-bold text-[#075985]">
            {name.trim().charAt(0).toUpperCase()}
          </span>
        )}
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-slate-900">{name}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
            {rating != null && reviews > 0 ? (
              <span className="flex items-center gap-0.5 font-semibold text-amber-600">
                <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                {rating.toFixed(1)} <span className="font-normal text-slate-500">({reviews} đánh giá)</span>
              </span>
            ) : (
              <span>Chưa có đánh giá</span>
            )}
            {trips > 0 && <span>· {trips} chuyến đã hoàn thành</span>}
          </p>
        </div>
      </div>
      {agency && (
        <dl className="space-y-1.5 text-xs text-slate-600">
          {agency.address && (
            <div className="flex items-start gap-2">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              <dd>{agency.address}</dd>
            </div>
          )}
          {agency.phone && (
            <div className="flex items-center gap-2">
              <Phone className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <dd>
                <a href={`tel:${agency.phone}`} className="hover:text-[#075985] hover:underline">{agency.phone}</a>
              </dd>
            </div>
          )}
          {agency.email && (
            <div className="flex items-center gap-2">
              <Mail className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <dd className="min-w-0 truncate">
                <a href={`mailto:${agency.email}`} className="hover:text-[#075985] hover:underline">{agency.email}</a>
              </dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );

  if (variant === "section") return <div className="rounded-lg border border-slate-200 bg-white p-3.5">{body}</div>;
  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
      <h2 className="flex items-center gap-2 border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
        <Building2 className="h-4 w-4 text-[#075985]" />
        Công ty lữ hành bạn đã chọn
      </h2>
      {body}
    </section>
  );
}
