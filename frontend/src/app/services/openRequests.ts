import { http } from "@/app/lib/http";
import { tourSaveBody } from "@/app/lib/tourSaveBody";
import { fromApiTour, type ApiTour, type TourConfiguration } from "@/app/services/wf02Tours";
import type { CustomTourRequest, Tour, TourCoHost } from "@/app/types";
import type { AiAttractionOption } from "@/app/services/aiTourDraft";

/**
 * Yêu cầu mở: khách lên phương án với AI rồi gửi cho mọi công ty lữ hành.
 * Công ty trao đổi + gửi báo giá sơ bộ; khách chọn một công ty đã báo giá trong 7 ngày.
 */
export const OPEN_REQUEST_DAYS = 7;

/** Khách nhờ AI lên phương án: ngân sách mỗi khách bắt buộc, phương án phải vừa ngân sách. */
export interface CustomerPlanRequest {
  destination: string;
  durationDays: number;
  groupSize: number;
  budgetPerPerson: number;
  style?: string | null;
  hotelStars?: number;
  /** Khách đã nói rõ số ngày: giữ nguyên, không tự rút ngày cho vừa ngân sách. */
  keepDays?: boolean;
}

/** Giá trọn gói mỗi khách, chia theo khoản (cộng lại đúng bằng total). */
export interface PlanBreakdown {
  hotel: number; meals: number; tickets: number; transport: number; insurance: number; organization: number; total: number;
  vehicle: string; roomPerNight: number; mealPerPerson: number; mealCount: number; nights: number;
}

/** Phương án khách thấy: chỉ điểm tham quan + lịch từng ngày; khách sạn, ăn uống chỉ ghi tiêu chuẩn. */
export interface CustomerPlan {
  plan: TourConfiguration;
  groupSize: number;
  budgetPerPerson: number;
  hotelStars: number;
  breakdown: PlanBreakdown;
  withinBudget: boolean;
  adjustments: string[];
  /** Chỉ có khi vượt ngân sách: số ngày nhiều nhất mà ngân sách thật sự đủ; null = không có số ngày nào đủ. */
  affordableDays?: number | null;
}

export interface OpenRequestInput {
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  departureDate: string;
  numberOfPeople: number;
  plan: TourConfiguration;
  budgetPerPerson?: number | null;
  additionalInfo?: string | null;
  businessName?: string | null;
  departureProvinceCode?: string | null;
  hotelStars?: string | null;
  /** Mức ăn khách đang xem (đã hạ cho vừa ngân sách nếu cần). */
  mealPerPerson?: number | null;
}

/** new: chưa nhận · accepted: đã nhận, đang chỉnh lộ trình · sent: đã gửi lộ trình + giá cho khách. */
export type OpenRequestState = "new" | "accepted" | "sent" | "selected" | "lost" | "expired" | "cancelled";

export interface OpenPlanVersion {
  version: number;
  pricePerGuest: number | null;
  updatedAt: string;
  isShared: boolean;
  partnerCount?: number;
}

export interface OpenRequest {
  id: number;
  destination: string;
  departureDate: string;
  returnDate: string | null;
  numberOfPeople: number;
  budgetPerPerson: number | null;
  referencePricePerGuest: number | null;
  planName: string;
  dayTitles: string[];
  additionalInfo: string | null;
  hotelStars: string | null;
  departureProvinceName: string | null;
  customerId: string;
  customerName: string;
  contactPhone?: string | null;
  contactEmail?: string | null;
  businessName: string | null;
  createdAt: string;
  expiresAt: string;
  state: OpenRequestState;
  myPricePerGuest: number | null;
  myNote: string | null;
  /** Lúc gửi lộ trình cho khách. */
  myQuotedAt: string | null;
  plan?: TourConfiguration | null;
  myCurrentVersion?: number | null;
  mySharedVersion?: number | null;
  myVersions?: OpenPlanVersion[] | null;
  coHosts?: TourCoHost[] | null;
  hasCollaborations?: boolean;
  revision?: number;
}

export interface OpenOffer {
  id: number;
  agencyId: string;
  agencyName: string;
  logoUrl: string | null;
  ratingAverage: number | null;
  reviewCount: number;
  publishedTourCount: number;
  completedTrips: number;
  pricePerGuest: number | null;
  note: string | null;
  sentAt: string | null;
  status: "active" | "selected" | "declined" | "expired" | "cancelled";
  /** Agency đã gửi lộ trình + giá; chưa gửi thì pricePerGuest, plan là null. */
  sent: boolean;
  plan: TourConfiguration | null;
}

export interface OpenRequestOffers {
  requestId: number;
  expiresAt: string;
  referencePricePerGuest: number | null;
  plan: TourConfiguration | null;
  offers: OpenOffer[];
}

// ------------------------------------------------------------ khách
export const customerAiPlan = (request: CustomerPlanRequest, signal?: AbortSignal) =>
  http<CustomerPlan>("/tour-design-requests/open/ai-plan", { method: "POST", body: JSON.stringify(request), signal });

export const priceCustomerPlan = (plan: TourConfiguration, groupSize: number, budgetPerPerson: number, hotelStars: number, mealPerPerson?: number, signal?: AbortSignal) =>
  http<CustomerPlan>("/tour-design-requests/open/ai-plan/price", { method: "POST", body: JSON.stringify({ plan, groupSize, budgetPerPerson, hotelStars, mealPerPerson }), signal });

/** Điểm khách đổi/thêm: "elsewhere" = ở tỉnh khác (không đưa vào), "unknown" = AI chưa xác minh được vị trí. */
export type CustomerAttraction = AiAttractionOption & { location: "in_area" | "elsewhere" | "unknown" | "none"; area: string | null; message: string | null };

export const customerAttraction = (name: string, destination: string, signal?: AbortSignal) =>
  http<CustomerAttraction>("/tour-design-requests/open/ai-plan/attraction", { method: "POST", body: JSON.stringify({ name, destination }), signal });

/** Khách muốn đổi một điểm sang "điểm khác": AI chọn điểm có thật ở điểm đến; name rỗng = chưa tìm được (xem message). */
export const customerAlternative = (destination: string, replacing: string, existing: string[], signal?: AbortSignal) =>
  http<CustomerAttraction>("/tour-design-requests/open/ai-plan/attraction/alternative",
    { method: "POST", body: JSON.stringify({ destination, replacing, existing: existing.slice(0, 60) }), signal });

export const sendOpenRequest = (input: OpenRequestInput) =>
  http<{ id: number; status: string }>("/tour-design-requests/open", { method: "POST", body: JSON.stringify(input) });

export const openRequestOffers = (id: string | number, signal?: AbortSignal) =>
  http<OpenRequestOffers>(`/tour-design-requests/open/${Number(id)}/offers`, { signal });

export const chooseOpenOffer = (id: string | number, agencyId: string) =>
  http<{ id: number; status: string }>(`/tour-design-requests/open/${Number(id)}/choose`, { method: "POST", body: JSON.stringify({ agencyId }) });

// ------------------------------------------------------------ Agency
export const agencyOpenRequests = (signal?: AbortSignal) => http<OpenRequest[]>("/agency/open-requests", { signal });
export const agencyOpenRequest = (id: number, signal?: AbortSignal) => http<OpenRequest>(`/agency/open-requests/${id}`, { signal });
export const acceptOpenRequest = (id: number) => http<OpenRequest>(`/agency/open-requests/${id}/accept`, { method: "POST" });
export const skipOpenRequest = (id: number) => http<void>(`/agency/open-requests/${id}/skip`, { method: "POST" });
/** Bản lộ trình của Agency (chưa nhận thì là lộ trình AI của khách). */
export const agencyOpenPlan = (id: number, version?: number, signal?: AbortSignal) =>
  http<TourConfiguration | null>(`/agency/open-requests/${id}/plan${version ? `?version=${version}` : ""}`, { signal });
export const saveOpenPlan = (
  id: number,
  configuration: TourConfiguration,
  pendingTourImages?: Tour["pendingTourImages"],
  options?: { version?: number; createNewVersion?: boolean; revision?: number },
) => {
  const body = tourSaveBody(
    {
      configuration,
      version: options?.version ?? null,
      createNewVersion: options?.createNewVersion === true,
      revision: options?.revision ?? null,
    },
    { pendingTourImages },
  );
  return typeof body === "string"
    ? http<OpenRequest>(`/agency/open-requests/${id}/plan`, { method: "PUT", body })
    : http<OpenRequest>(`/agency/open-requests/${id}/plan-with-images`, { method: "PUT", body });
};
export const sendOpenPlan = (id: number, version?: number) =>
  http<OpenRequest>(`/agency/open-requests/${id}/send${version ? `?version=${version}` : ""}`, { method: "POST" });

// ------------------------------------------------------------ Đồng tổ chức trên Yêu cầu mở

export interface OpenPartnerInvitation {
  offerId: number;
  requestId: number;
  leadAgencyId: string;
  leadAgencyName: string;
  leadAgencyLogo?: string | null;
  leadAgencyPhone?: string | null;
  leadAgencyEmail?: string | null;
  destination: string;
  departureDate: string;
  returnDate: string | null;
  numberOfPeople: number;
  budgetPerPerson: number | null;
  requestStatus: CustomTourRequest["status"];
  offerStatus: OpenOffer["status"];
  expiresAt: string;
  currentVersion: number;
  sharedVersion?: number | null;
  revision: number;
  collaborationVersions: number[];
  coHosts: TourCoHost[];
  invitations: NonNullable<CustomTourRequest["collaborationInvitations"]>;
}

const offerQuery = (params: Record<string, string | number | undefined | null>) => {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  });
  return q.size ? `?${q}` : "";
};

export const openPartnerInvitations = (signal?: AbortSignal) =>
  http<OpenPartnerInvitation[]>("/agency/open-requests/invitations", { signal });

export const openOfferCoHosts = (requestId: number, options?: { offerId?: number; version?: number }) =>
  http<TourCoHost[]>(`/agency/open-requests/${requestId}/co-hosts${offerQuery(options ?? {})}`);

export const inviteOpenOfferCoHost = (
  requestId: number,
  input: { agencyId: string; segment?: string; budget?: number | null; notes?: string; version?: number },
) =>
  http<TourCoHost[]>(`/agency/open-requests/${requestId}/co-hosts`, {
    method: "POST",
    body: JSON.stringify(input),
  });

export const decideOpenOfferCoHost = (
  requestId: number,
  input: { action: "accept" | "reject"; reason?: string; version?: number },
  offerId?: number,
) =>
  http<void>(`/agency/open-requests/${requestId}/co-hosts/decision${offerQuery({ offerId })}`, {
    method: "POST",
    body: JSON.stringify(input),
  });

export const removeOpenOfferCoHost = (requestId: number, partnerId: string, version: number, reason: string) =>
  http<void>(
    `/agency/open-requests/${requestId}/co-hosts/${partnerId}${offerQuery({ version, reason })}`,
    { method: "DELETE" },
  );

export const workingOpenOffer = async (requestId: number, options?: { offerId?: number; version?: number }) =>
  fromApiTour(await http<ApiTour>(`/agency/open-requests/${requestId}/working-offer${offerQuery(options ?? {})}`));

/** Chuyển đổi lời mời Yêu cầu mở thành CustomTourRequest thống nhất để hiển thị chung trong PartnerInvitationTable & DesignCollaborationPanel. */
export const openInvitationToRequest = (inv: OpenPartnerInvitation): CustomTourRequest => ({
  id: String(inv.requestId),
  contactName: "Khách đoàn",
  contactEmail: "",
  contactPhone: "",
  destinations: inv.destination,
  departureDate: inv.departureDate.slice(0, 10),
  returnDate: (inv.returnDate || inv.departureDate).slice(0, 10),
  numberOfPeople: String(inv.numberOfPeople),
  budgetPerPerson: inv.budgetPerPerson == null ? undefined : String(inv.budgetPerPerson),
  targetCompanyId: inv.leadAgencyId,
  targetCompanyName: inv.leadAgencyName,
  status: inv.offerStatus === "active" || inv.offerStatus === "selected" ? inv.requestStatus : "closed",
  createdAt: inv.invitations[0]?.invitedAt ?? new Date().toISOString(),
  openUntil: inv.expiresAt,
  designedTourId: String(inv.offerId),
  currentVersion: inv.currentVersion,
  sharedVersion: inv.sharedVersion ?? undefined,
  collaborationVersions: inv.collaborationVersions,
  collaborationInvitations: inv.invitations,
  coHosts: inv.coHosts,
  isCoHosted: inv.coHosts.some((h) => h.role === "partner" && (h.status === "accepted" || h.status === "pending")),
  hasCollaborations: true,
  openOfferMeta: {
    offerId: inv.offerId,
    offerStatus: inv.offerStatus,
    expiresAt: inv.expiresAt,
    revision: inv.revision,
    sharedVersion: inv.sharedVersion ?? undefined,
  },
});

export const openRequestToCustomRequest = (r: OpenRequest, company: { id: string; name: string }): CustomTourRequest => ({
  id: String(r.id),
  userId: r.customerId,
  businessName: r.businessName ?? undefined,
  contactName: r.customerName,
  contactEmail: r.contactEmail ?? "",
  contactPhone: r.contactPhone ?? "",
  destinations: r.destination,
  departureProvinceName: r.departureProvinceName ?? undefined,
  departureDate: r.departureDate.slice(0, 10),
  returnDate: (r.returnDate || r.departureDate).slice(0, 10),
  numberOfPeople: String(r.numberOfPeople),
  budgetPerPerson: r.budgetPerPerson == null ? undefined : String(r.budgetPerPerson),
  hotelStars: r.hotelStars ?? undefined,
  additionalInfo: r.additionalInfo ?? undefined,
  targetCompanyId: company.id,
  targetCompanyName: company.name,
  status: r.state === "new" ? "open" : r.state === "accepted" || r.state === "sent" ? "reviewing" : r.state === "selected" ? "designed" : "closed",
  createdAt: r.createdAt,
  openUntil: r.expiresAt,
  designedTourId: "open-offer",
  currentVersion: r.myCurrentVersion ?? 1,
  sharedVersion: r.mySharedVersion ?? undefined,
  collaborationVersions: r.myVersions?.length ? r.myVersions.map((v) => v.version) : [r.myCurrentVersion ?? 1],
  coHosts: r.coHosts ?? undefined,
  hasCollaborations: Boolean(r.hasCollaborations),
  openOfferMeta: {
    offerId: 0,
    offerStatus: r.state === "selected" ? "selected" : r.state === "lost" ? "declined" : r.state === "expired" ? "expired" : r.state === "cancelled" ? "cancelled" : "active",
    expiresAt: r.expiresAt,
    revision: r.revision ?? 1,
    sharedVersion: r.mySharedVersion ?? undefined,
  },
});

export { timeLeft, unseenOpenCount } from "@/app/lib/openRequestTime";

export type RequestItineraryDay = { day: number; title: string; items: string[] };

/** Chuyển lộ trình AI (TourConfiguration) thành danh sách từng ngày cho CustomRequestDetailModal. */
export const planToRequestItinerary = (plan?: TourConfiguration | null): RequestItineraryDay[] =>
  [...(plan?.timelines ?? [])]
    .sort((a, b) => a.dayNumber - b.dayNumber)
    .map((d) => ({
      day: d.dayNumber,
      title: d.title,
      items: [...(d.activities ?? [])]
        .sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0))
        .map((a) => a.name),
    }));

/** Lộ trình (cấu hình tour) → Tour để mở trong trang sửa tour hoặc xem như trang tour. */
export const planToTour = (configuration: TourConfiguration, agencyId: string, agencyName?: string, version = 1): Tour => {
  const now = new Date().toISOString();
  const tour = fromApiTour({ id: 0, agencyId, code: null, status: "draft", visibility: "hidden", isRequest: true, isAiGenerated: true,
    version, configuration: { ...configuration, code: null }, createdAt: now, updatedAt: now });
  return { ...tour, tourCode: "", ...(agencyName ? { companyName: agencyName } : {}) };
};
