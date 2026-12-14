import { http } from "@/app/lib/http";
import type { TourCostEstimate } from "@/app/lib/tourReview";
import type { TourConfiguration } from "@/app/services/wf02Tours";
import type { AiTourDraftRequest } from "@/app/services/aiTourDraft";

/**
 * Yêu cầu mở: khách lên phương án với AI rồi gửi cho mọi công ty lữ hành.
 * Công ty trao đổi + gửi báo giá sơ bộ; khách chọn một công ty đã báo giá trong 3 ngày.
 */
export const OPEN_REQUEST_DAYS = 3;

export interface CustomerTourPlan {
  plan: TourConfiguration;
  estimate: TourCostEstimate;
  /** Giá tham khảo/khách do hệ thống tính từ giá dịch vụ trên TripOps (null khi chưa đủ dữ liệu). */
  referencePricePerGuest: number | null;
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
export const customerAiPlan = (request: AiTourDraftRequest, signal?: AbortSignal) =>
  http<CustomerTourPlan>("/tour-design-requests/open/ai-plan", { method: "POST", body: JSON.stringify(request), signal });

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
