/**
 * Kiểm tra tour trước khi đăng + giá tạm tính (POST /agency/ai/tour-review).
 * Mọi con số do máy chủ tính; frontend chỉ làm sạch dữ liệu gửi đi và hiển thị kết quả.
 */

export type ReviewSeverity = "error" | "warning" | "info";
export type ReviewTab = "general" | "itinerary" | "pricing" | "regulations";

export type TourReviewIssue = { code: string; severity: ReviewSeverity; tab: ReviewTab; day: number | null; message: string };
export type TourCostItem = {
  key: string; name: string; category: string; source: string; day: number | null;
  quantity: number; unit: string; unitCost: number; total: number; fixed: boolean; note: string | null;
};
export type TourMissingCost = { key: string; name: string; reason: string };
export type TourPriceScenario = {
  guests: number; totalCost: number; costPerGuest: number; suggestedPricePerGuest: number;
  currentPricePerGuest: number; agencyNetPerGuest: number; profitPerGuest: number; belowCost: boolean;
};
export type TourCostEstimate = {
  provisional: boolean; feePercent: number; marginPercent: number; referenceGuests: number;
  items: TourCostItem[]; missing: TourMissingCost[]; scenarios: TourPriceScenario[]; assumptions: string[];
};
export type TourReviewResult = { issues: TourReviewIssue[]; estimate: TourCostEstimate; explanation: string | null; aiConfigured: boolean };

export type ExtraCostUnit = "per_group" | "per_person" | "per_group_day" | "per_person_day";
export type ExtraCostInput = { key: string; name?: string; unit: ExtraCostUnit; amount: number; excluded: boolean };

/** Các khoản hệ thống chưa lưu giá; Agency nhập số tiền hoặc đánh dấu không bao gồm. */
export const CORE_EXTRA_COSTS: { key: string; name: string; unit: ExtraCostUnit }[] = [
  { key: "transport", name: "Xe vận chuyển", unit: "per_group" },
  { key: "tickets", name: "Vé tham quan", unit: "per_person" },
  { key: "guide", name: "Hướng dẫn viên", unit: "per_group_day" },
  { key: "insurance", name: "Bảo hiểm du lịch", unit: "per_person" },
];

export const EXTRA_UNIT_LABELS: Record<ExtraCostUnit, string> = {
  per_group: "cả đoàn, cả tour",
  per_person: "mỗi khách",
  per_group_day: "cả đoàn, mỗi ngày",
  per_person_day: "mỗi khách, mỗi ngày",
};

export const UNIT_LABELS: Record<string, string> = {
  person: "khách",
  room_night: "phòng/đêm",
  person_night: "khách/đêm",
  person_meal: "suất",
  trip: "lần",
  day: "ngày",
  item: "lần",
  ...EXTRA_UNIT_LABELS,
};

export const SEVERITY_LABELS: Record<ReviewSeverity, string> = { error: "Cần sửa", warning: "Nên xem lại", info: "Gợi ý" };

const MEAL_TYPES = new Set(["breakfast", "lunch", "dinner"]);
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

type Loose = Record<string, unknown>;
const list = (value: unknown): Loose[] => (Array.isArray(value) ? (value.filter((x) => x && typeof x === "object") as Loose[]) : []);

/**
 * Làm sạch cấu hình tour trước khi gửi đi kiểm tra: tour đang soạn dở vẫn kiểm tra được
 * (thiếu tên, tiêu đề ngày, dòng trống...) thay vì bị máy chủ từ chối vì dữ liệu chưa đủ.
 * Không gửi ảnh và phần chia việc co-host (không cần cho việc kiểm tra).
 */
export function reviewPayload<T extends Loose>(configuration: T): T {
  const destination = text(configuration.destination);
  const owned = (value: unknown) => list(value).filter((item) => text(item.text));
  const timelines = list(configuration.timelines).map((day) => {
    const dayNumber = Number(day.dayNumber) || 1;
    return {
      ...day,
      dayNumber,
      title: text(day.title) || `Ngày ${dayNumber}`,
      activities: list(day.activities).filter((a) => text(a.name)),
      scheduleEvents: list(day.scheduleEvents).filter((e) => text(e.text)),
      meals: list(day.meals).filter((m) => text(m.restaurantName) && MEAL_TYPES.has(text(m.mealType))),
      accommodations: list(day.accommodations)
        .filter((a) => text(a.hotelName))
        .map((a) => ({
          ...a,
          destinationName: text(a.destinationName) || destination || "Chưa rõ",
          starRating: Math.min(5, Math.max(1, Number(a.starRating) || 3)),
          nightsCount: Math.max(0, Number(a.nightsCount) || 0),
        })),
    };
  });
  return {
    ...configuration,
    name: text(configuration.name) || "Tour chưa đặt tên",
    durationDays: Math.max(1, Number(configuration.durationDays) || 1),
    durationNights: Math.max(0, Number(configuration.durationNights) || 0),
    basePrice: Math.max(0, Number(configuration.basePrice) || 0),
    images: [],
    ownedImages: [],
    coHosts: undefined,
    agencyPricing: undefined,
    pricingTiers: list(configuration.pricingTiers).filter((t) => text(t.name) && t.minAge != null),
    ownedHighlights: owned(configuration.ownedHighlights),
    ownedInclusions: owned(configuration.ownedInclusions),
    ownedExclusions: owned(configuration.ownedExclusions),
    ownedCancellationPolicy: owned(configuration.ownedCancellationPolicy),
    timelines,
  } as T;
}

/** Khoản Agency đã nhập số tiền hoặc đánh dấu không bao gồm; khoản để trống thì không gửi (máy chủ báo còn thiếu). */
export function extraCostsToSend(rows: ExtraCostInput[]): ExtraCostInput[] {
  return rows
    .filter((row) => row.excluded || row.amount > 0)
    .map((row) => (row.excluded ? { ...row, amount: 0 } : row));
}

/** "10, 20, 30" → [10, 20, 30]; bỏ số không hợp lệ, trùng; tối đa 5 cỡ đoàn. */
export function parseGroupSizes(value: string): number[] {
  const sizes = value
    .split(/[^0-9]+/)
    .map((part) => Number(part))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 1000);
  return [...new Set(sizes)].sort((a, b) => a - b).slice(0, 5);
}

export const formatVnd = (value: number) => `${Math.round(value).toLocaleString("vi-VN")}đ`;

export function issueCounts(issues: TourReviewIssue[]) {
  return {
    error: issues.filter((i) => i.severity === "error").length,
    warning: issues.filter((i) => i.severity === "warning").length,
    info: issues.filter((i) => i.severity === "info").length,
  };
}
