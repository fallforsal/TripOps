import type { TourConfiguration } from "@/app/services/wf02Tours";
import type { AiMealOption } from "@/app/services/aiTourDraft";

export type MealTarget = { day: number; mealType: "breakfast" | "lunch" | "dinner" };

const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D")
  .toLocaleLowerCase("vi-VN").replace(/[^a-z0-9]+/g, " ").trim();

/** Chỉ nhận lệnh đổi nhà hàng; câu hỏi góp ý thông thường vẫn chuyển cho chatbot. */
export function mealChangeTarget(question: string, tour: TourConfiguration): { target?: MealTarget; day?: number; error?: string } | null {
  const text = fold(question);
  const mentionsRestaurant = /\b(quan an|nha hang|bua an|an trua|an toi|an sang|bua trua|bua toi|bua sang|cho an)\b/.test(text)
    || /(?:^|\s)quán(?:\s|$)/i.test(question) || /\bquan (?:khac|moi|nao)\b/.test(text);
  if (!/\b(thay|doi|tim|goi y|chuyen|chon)\b/.test(text) || !mentionsRestaurant) return null;
  const types = (["lunch", "dinner", "breakfast"] as const).filter((type) =>
    type === "lunch" ? /\b(?:an|bua)\s+trua\b/.test(text) : type === "dinner" ? /\b(?:an|bua)\s+toi\b/.test(text) : /\b(?:an|bua)\s+sang\b/.test(text));
  const explicitDay = Number(text.match(/\bngay\s*(\d{1,2})\b/)?.[1] ?? 0);
  if (explicitDay > tour.durationDays) return { error: `Bạn muốn đổi bữa ăn ngày nào? Tour này có ${tour.durationDays} ngày.` };
  const matchingDays = types.length === 1 ? tour.timelines.filter((item) => item.meals?.some((meal) =>
    meal.mealType === types[0] && meal.isDefault !== false)).map((item) => item.dayNumber) : [];
  const day = explicitDay || (tour.durationDays === 1 ? 1 : matchingDays.length === 1 ? matchingDays[0] : 0);
  if (!day) return { error: types.length === 1 && matchingDays.length === 0
    ? `Tour này chưa có bữa ${types[0] === "dinner" ? "tối" : types[0] === "lunch" ? "trưa" : "sáng"} để thay.`
    : `Bạn muốn đổi bữa ăn ngày nào? Tour này có ${tour.durationDays} ngày.` };
  const dayMeals = tour.timelines.find((item) => item.dayNumber === day)?.meals ?? [];
  const available = [...new Set(dayMeals.filter((meal) => meal.isDefault !== false).map((meal) => meal.mealType))];
  const mealType = types.length === 1 ? types[0] : available.length === 1 ? available[0] : undefined;
  if (!mealType) return { day, error: `Bạn muốn đổi bữa trưa hay bữa tối ngày ${day}?` };
  if (!dayMeals.some((meal) => meal.mealType === mealType && meal.isDefault !== false))
    return { error: `Ngày ${day} chưa có bữa ${mealType === "lunch" ? "trưa" : mealType === "dinner" ? "tối" : "sáng"} để thay.` };
  return { target: { day, mealType } };
}

export function selectedMealOption(question: string, options: AiMealOption[]): AiMealOption | undefined {
  const text = fold(question);
  if (!/^(chon|lay|dung)\b/.test(text)) return undefined;
  const name = text.replace(/^(chon|lay|dung)\s+/, "").replace(/^quan an\s+|^nha hang\s+/, "");
  const matches = options.filter((option) => {
    const candidate = fold(option.name);
    return text.includes(candidate) || (name.length >= 5 && candidate.includes(name));
  });
  return matches.length === 1 ? matches[0] : undefined;
}

export function mealTypeReply(question: string): MealTarget["mealType"] | undefined {
  const text = fold(question);
  if (/^(?:bua\s+|an\s+)?trua$/.test(text)) return "lunch";
  if (/^(?:bua\s+|an\s+)toi$/.test(text) || /^(?:bữa\s+|ăn\s+)?tối$/i.test(question.trim())) return "dinner";
  if (/^(?:bua\s+|an\s+)?sang$/.test(text)) return "breakfast";
  return undefined;
}

export function replaceDraftMeal(tour: TourConfiguration, option: AiMealOption, target: MealTarget, oldUnitCost?: number): TourConfiguration {
  const newUnitCost = option.source === "P" && option.priceFrom && option.priceTo && option.priceTo >= option.priceFrom
    ? (option.priceFrom + option.priceTo) / 2 : option.priceFrom;
  return { ...tour, timelines: tour.timelines.map((day) => {
    if (day.dayNumber !== target.day) return day;
    const current = day.meals.find((meal) => meal.mealType === target.mealType && meal.isDefault !== false);
    if (!current) return day;
    const difference = oldUnitCost && newUnitCost ? oldUnitCost - newUnitCost : 0;
    const replacement = {
      mealType: target.mealType, restaurantName: option.name, description: option.address ?? null,
      time: current.time, isDefault: true, priceDifference: 0,
      serviceId: option.source === "P" ? option.id : null,
      supplierSource: option.source === "P" ? "PLATFORM_PARTNER" as const : "AGENCY_SUPPLIER" as const,
      agencySupplierId: option.source === "A" ? option.id : null,
      supplier: option.source === "A" ? { address: option.address ?? undefined, area: option.area ?? undefined, referencePrice: option.priceFrom ?? undefined } : null,
    };
    const sameRestaurant = (meal: typeof current) => meal.mealType === target.mealType && meal.restaurantName === option.name
      && meal.serviceId === replacement.serviceId && meal.agencySupplierId === replacement.agencySupplierId;
    const others = day.meals.filter((meal) => !sameRestaurant(meal)).map((meal) => {
      if (meal.mealType !== target.mealType) return meal;
      return { ...meal, isDefault: false, priceDifference: meal.priceDifference + difference };
    });
    return { ...day, meals: [replacement, ...others] };
  }) };
}
