import { http } from "@/app/lib/http";
import type { ApiTour, TourConfiguration } from "@/app/services/wf02Tours";
import { reviewPayload, type TourReviewResult } from "@/app/lib/tourReview";

/** UC-038: thông tin Agency nhập để AI soạn khung tour. */
export interface AiTourDraftRequest {
  destination: string;
  durationDays: number;
  style?: string | null;
  /** Số khách của đoàn, để AI chọn khách sạn, nhà hàng đủ chỗ. */
  groupSize?: number | null;
}

/** Giới hạn trùng với backend (OpenAiItineraryDraftGenerator.MaxDays). */
export const AI_TOUR_MAX_DAYS = 14;
export const AI_TOUR_MAX_GUESTS = 1000;

/** Sự kiện báo App tải lại danh sách tour sau khi lưu bản nháp từ cửa sổ AI. */
export const TOURS_CHANGED_EVENT = "tripops:tours-changed";

/** AI soạn khung tour để xem trước. Chưa lưu gì. Có thể mất vài chục giây. */
export const previewAiTour = (request: AiTourDraftRequest, signal?: AbortSignal) =>
  http<TourConfiguration>("/agency/ai/itinerary-drafts/preview", {
    method: "POST",
    body: JSON.stringify(request),
    signal,
  });

export interface AiHotelOption {
  key: string;
  source: "A" | "P";
  id: number;
  type: "hotel";
  name: string;
  area: string | null;
  starRating: number | null;
  capacity: number | null;
  priceFrom: number | null;
  priceTo: number | null;
  address: string | null;
}

export const aiHotelOptions = (configuration: TourConfiguration, signal?: AbortSignal) =>
  http<AiHotelOption[]>("/agency/ai/itinerary-drafts/hotel-options", {
    method: "POST", body: JSON.stringify(configuration), signal,
  });

export type AiMealOption = Omit<AiHotelOption, "type"> & { type: "restaurant" };
export const aiMealOptions = (configuration: TourConfiguration, signal?: AbortSignal) =>
  http<AiMealOption[]>("/agency/ai/itinerary-drafts/meal-options", {
    method: "POST", body: JSON.stringify(configuration), signal,
  });

export type AiAttractionOption = {
  name: string; description: string | null; ticketPriceKind: "free" | "estimated" | "unknown";
  ticketPricePerPerson: number | null; ticketPriceSource: string | null;
};
export const aiAttractionOption = (name: string, destination: string, signal?: AbortSignal) =>
  http<AiAttractionOption>("/agency/ai/itinerary-drafts/attraction-option", {
    method: "POST", body: JSON.stringify({ name, destination }), signal,
  });

export const reviewAiDraft = (configuration: TourConfiguration, groupSize?: number | null, signal?: AbortSignal) =>
  http<TourReviewResult>("/agency/ai/tour-review", {
    method: "POST",
    body: JSON.stringify({ configuration: reviewPayload(configuration), groupSizes: groupSize ? [groupSize] : undefined, explain: false }),
    signal,
  });

/** Giá nháp phải đi cùng bảng giá độ tuổi, để trang sửa và booking đọc cùng một mức giá. */
export function withAiSuggestedPrices(configuration: TourConfiguration, suggestedPrice?: number | null): TourConfiguration {
  const adult = Math.round(suggestedPrice || configuration.basePrice || 0);
  if (adult <= 0) return configuration;
  return {
    ...configuration, basePrice: adult,
    pricingTiers: [
      { name: "Người lớn (từ 12 tuổi)", minAge: 12, maxAge: 120, pricePerGuest: adult, displayOrder: 0 },
      { name: "Trẻ em (2–11 tuổi)", minAge: 2, maxAge: 11, pricePerGuest: Math.round(adult * 0.8), displayOrder: 1 },
      { name: "Em bé (dưới 2 tuổi)", minAge: 0, maxAge: 1, pricePerGuest: 0, displayOrder: 2 },
    ],
  };
}

/** Lưu khung tour đã xem trước thành tour nháp, ẩn, đánh dấu do AI soạn. */
export const saveAiTour = (configuration: TourConfiguration) =>
  http<ApiTour>("/agency/ai/itinerary-drafts/save", {
    method: "POST",
    body: JSON.stringify(configuration),
  });

/** Mở trang sửa tour vừa lưu: App tải lại danh sách, trang Quản lý tour tự mở tour theo ?edit=. */
export function openAiDraftEditor(tourId: number) {
  window.dispatchEvent(new Event(TOURS_CHANGED_EVENT));
  window.location.hash = `#/agency/tours?edit=${tourId}`;
}

/** Đọc id tour cần mở từ hash dạng #/agency/tours?edit=12. */
export function editTourIdFromHash(hash = window.location.hash): string | null {
  const match = hash.match(/^#\/?agency\/tours\?(?:.*&)?edit=(\d+)/);
  return match ? match[1] : null;
}
