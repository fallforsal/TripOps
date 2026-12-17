import { http } from "@/app/lib/http";
import { tourSaveBody } from "@/app/lib/tourSaveBody";
import { fromApiTour, type TourConfiguration } from "@/app/services/wf02Tours";
import type { Tour } from "@/app/types";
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
  options?: { version?: number; createNewVersion?: boolean },
) => {
  const body = tourSaveBody(
    {
      configuration,
      version: options?.version ?? null,
      createNewVersion: options?.createNewVersion === true,
    },
    { pendingTourImages },
  );
  return typeof body === "string"
    ? http<OpenRequest>(`/agency/open-requests/${id}/plan`, { method: "PUT", body })
    : http<OpenRequest>(`/agency/open-requests/${id}/plan-with-images`, { method: "PUT", body });
};
export const sendOpenPlan = (id: number, version?: number) =>
  http<OpenRequest>(`/agency/open-requests/${id}/send${version ? `?version=${version}` : ""}`, { method: "POST" });

export { timeLeft, unseenOpenCount } from "@/app/lib/openRequestTime";

/** Lộ trình (cấu hình tour) → Tour để mở trong trang sửa tour hoặc xem như trang tour. */
export const planToTour = (configuration: TourConfiguration, agencyId: string, agencyName?: string, version = 1): Tour => {
  const now = new Date().toISOString();
  const tour = fromApiTour({ id: 0, agencyId, code: null, status: "draft", visibility: "hidden", isRequest: true, isAiGenerated: true,
    version, configuration: { ...configuration, code: null }, createdAt: now, updatedAt: now });
  return agencyName ? { ...tour, companyName: agencyName } : tour;
};
