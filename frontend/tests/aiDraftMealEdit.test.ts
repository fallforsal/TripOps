import { test } from "node:test";
import assert from "node:assert/strict";
import { mealChangeTarget, mealTypeReply, replaceDraftMeal, selectedMealOption } from "../src/app/lib/aiDraftMealEdit.ts";
import type { TourConfiguration } from "../src/app/services/wf02Tours.ts";
import type { AiMealOption } from "../src/app/services/aiTourDraft.ts";

const tour = {
  durationDays: 3,
  timelines: [
    { dayNumber: 1, meals: [{ mealType: "lunch", restaurantName: "Quán A", isDefault: true, priceDifference: 0 }] },
    { dayNumber: 2, meals: [
      { mealType: "lunch", restaurantName: "Quán ăn Chiêng", isDefault: true, priceDifference: 0, time: "12:00" },
      { mealType: "lunch", restaurantName: "Quán B", isDefault: false, priceDifference: 30_000 },
      { mealType: "dinner", restaurantName: "Quán C", isDefault: true, priceDifference: 0 },
    ] },
  ],
} as TourConfiguration;

const bina = {
  key: "A7", source: "A", id: 7, type: "restaurant", name: "Nhà hàng hấp thuỷ nhiệt - Bina Bina",
  area: "Đà Lạt", priceFrom: 70_000, priceTo: 70_000, address: "Đà Lạt",
  starRating: null, capacity: null,
} as AiMealOption;

test("understands the requested meal and day, not another meal in the tour", () => {
  assert.deepEqual(mealChangeTarget("tôi muốn thay thế quán ăn trưa ngày 2", tour), { target: { day: 2, mealType: "lunch" } });
  assert.deepEqual(mealChangeTarget("ngày 2 thay quán khác", tour), { day: 2, error: "Bạn muốn đổi bữa trưa hay bữa tối ngày 2?" });
  assert.equal(mealChangeTarget("thay tham quan Ga Đà Lạt bằng Nhà thờ Con Gà đi", tour), null);
  assert.equal(mealTypeReply("bữa trưa"), "lunch");
  assert.equal(mealTypeReply("tôi"), undefined);
  assert.equal(mealChangeTarget("bữa tối ngày 2 có gì cần chỉnh?", tour), null);
  assert.deepEqual(mealChangeTarget("thay quán ăn trưa ngày 5", tour), { error: "Bạn muốn đổi bữa ăn ngày nào? Tour này có 3 ngày." });
});

test("infers the only dinner in a two-day one-night tour", () => {
  const shortTour = { ...tour, durationDays: 2, durationNights: 1, timelines: [
    { dayNumber: 1, meals: [
      { mealType: "lunch", restaurantName: "Quán trưa", isDefault: true },
      { mealType: "dinner", restaurantName: "Quán tối", isDefault: true },
    ] },
    { dayNumber: 2, meals: [{ mealType: "lunch", restaurantName: "Quán trưa ngày 2", isDefault: true }] },
  ] } as TourConfiguration;
  assert.deepEqual(mealChangeTarget("thay bữa tối", shortTour), { target: { day: 1, mealType: "dinner" } });
  assert.deepEqual(mealChangeTarget("đổi quán ăn tối", shortTour), { target: { day: 1, mealType: "dinner" } });
  assert.deepEqual(mealChangeTarget("thay bữa tối ngày 2", shortTour), { error: "Ngày 2 chưa có bữa tối để thay." });
  const twoDinners = { ...shortTour, timelines: [shortTour.timelines[0],
    { dayNumber: 2, meals: [{ mealType: "dinner", restaurantName: "Quán tối ngày 2", isDefault: true }] }] } as TourConfiguration;
  assert.deepEqual(mealChangeTarget("thay bữa tối", twoDinners), { error: "Bạn muốn đổi bữa ăn ngày nào? Tour này có 2 ngày." });
});

test("selecting a restaurant updates day 2 lunch and its price differences", () => {
  assert.equal(selectedMealOption("chọn Nhà hàng hấp thuỷ nhiệt - Bina Bina", [bina])?.key, "A7");
  const changed = replaceDraftMeal(tour, bina, { day: 2, mealType: "lunch" }, 120_000);
  assert.equal(changed.timelines[1].meals[0].restaurantName, bina.name);
  assert.equal(changed.timelines[1].meals[0].agencySupplierId, 7);
  assert.equal(changed.timelines[1].meals[0].time, "12:00");
  assert.equal(changed.timelines[1].meals.find((meal) => meal.restaurantName === "Quán ăn Chiêng")?.priceDifference, 50_000);
  assert.equal(changed.timelines[1].meals.find((meal) => meal.restaurantName === "Quán B")?.priceDifference, 80_000);
  assert.equal(changed.timelines[1].meals.find((meal) => meal.mealType === "dinner")?.restaurantName, "Quán C");
  assert.equal(changed.timelines[0].meals[0].restaurantName, "Quán A");
});
