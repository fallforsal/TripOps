import { http } from "@/app/lib/http";
import type { TourConfiguration } from "@/app/services/wf02Tours";
import type { AiAttractionOption } from "@/app/services/aiTourDraft";

/**
 * Yêu cầu mở: khách lên phương án với AI rồi gửi cho mọi công ty lữ hành.
 * Công ty trao đổi + gửi báo giá sơ bộ; khách chọn một công ty đã báo giá trong 3 ngày.
 */
export const OPEN_REQUEST_DAYS = 3;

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

export type OpenRequestState = "new" | "talking" | "quoted" | "selected" | "lost" | "expired" | "cancelled";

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
  myQuotedAt: string | null;
  plan?: TourConfiguration | null;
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
  quotedAt: string | null;
  status: "active" | "selected" | "declined" | "expired" | "cancelled";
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

export const customerAttraction = (name: string, destination: string, signal?: AbortSignal) =>
  http<AiAttractionOption>("/tour-design-requests/open/ai-plan/attraction", { method: "POST", body: JSON.stringify({ name, destination }), signal });

export const sendOpenRequest = (input: OpenRequestInput) =>
  http<{ id: number; status: string }>("/tour-design-requests/open", { method: "POST", body: JSON.stringify(input) });

export const openRequestOffers = (id: string | number, signal?: AbortSignal) =>
  http<OpenRequestOffers>(`/tour-design-requests/open/${Number(id)}/offers`, { signal });

export const chooseOpenOffer = (id: string | number, agencyId: string) =>
  http<{ id: number; status: string }>(`/tour-design-requests/open/${Number(id)}/choose`, { method: "POST", body: JSON.stringify({ agencyId }) });

// ------------------------------------------------------------ Agency
export const agencyOpenRequests = (signal?: AbortSignal) => http<OpenRequest[]>("/agency/open-requests", { signal });
export const agencyOpenRequest = (id: number, signal?: AbortSignal) => http<OpenRequest>(`/agency/open-requests/${id}`, { signal });
export const joinOpenRequest = (id: number) => http<OpenRequest>(`/agency/open-requests/${id}/join`, { method: "POST" });
export const quoteOpenRequest = (id: number, pricePerGuest: number, note?: string | null) =>
  http<OpenRequest>(`/agency/open-requests/${id}/quote`, { method: "PUT", body: JSON.stringify({ pricePerGuest, note: note || null }) });

export { timeLeft, unseenOpenCount } from "@/app/lib/openRequestTime";
