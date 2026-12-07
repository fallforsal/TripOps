import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewPayload, extraCostsToSend, parseGroupSizes, issueCounts, formatVnd } from "../src/app/lib/tourReview.ts";

test("review payload keeps an unfinished tour checkable instead of failing server validation", () => {
  const payload = reviewPayload({
    name: "  ",
    destination: "Đà Lạt",
    durationDays: 2,
    durationNights: 1,
    basePrice: 0,
    images: ["blob:http://localhost/1"],
    ownedImages: [{ url: "blob:http://localhost/1" }],
    coHosts: [{ agencyId: "x" }],
    pricingTiers: [{ name: "", minAge: 0 }, { name: "Người lớn", minAge: 12, pricePerGuest: 1 }],
    ownedInclusions: [{ text: " " }, { text: "Xe" }],
    timelines: [{
      dayNumber: 1, title: "",
      activities: [{ name: "" }, { name: "Hồ Xuân Hương" }],
      meals: [{ mealType: "lunch", restaurantName: "" }, { mealType: "dinner", restaurantName: "Quán A" }, { mealType: "snack", restaurantName: "B" }],
      accommodations: [{ hotelName: "", destinationName: "" }, { hotelName: "Ladalat", destinationName: "", starRating: 9, nightsCount: -1 }],
      scheduleEvents: [{ text: "", time: "08:00" }],
    }],
  });
  assert.equal(payload.name, "Tour chưa đặt tên");
  assert.deepEqual(payload.images, []);
  assert.deepEqual(payload.ownedImages, []);
  assert.equal(payload.coHosts, undefined);
  assert.deepEqual(payload.pricingTiers.map((t: { name: string }) => t.name), ["Người lớn"]);
  assert.deepEqual(payload.ownedInclusions.map((t: { text: string }) => t.text), ["Xe"]);
  const day = payload.timelines[0];
  assert.equal(day.title, "Ngày 1");
  assert.deepEqual(day.activities.map((a: { name: string }) => a.name), ["Hồ Xuân Hương"]);
  assert.deepEqual(day.meals.map((m: { restaurantName: string }) => m.restaurantName), ["Quán A"]);
  assert.equal(day.accommodations.length, 1);
  assert.equal(day.accommodations[0].destinationName, "Đà Lạt");
  assert.equal(day.accommodations[0].starRating, 5);
  assert.equal(day.accommodations[0].nightsCount, 0);
  assert.deepEqual(day.scheduleEvents, []);
});

test("only entered or excluded extra costs are sent; blank ones stay missing", () => {
  const rows = extraCostsToSend([
    { key: "transport", unit: "per_group", amount: 6000000, excluded: false },
    { key: "tickets", unit: "per_person", amount: 0, excluded: false },
    { key: "guide", unit: "per_group_day", amount: 500000, excluded: true },
  ]);
  assert.deepEqual(rows.map((r) => [r.key, r.amount, r.excluded]), [["transport", 6000000, false], ["guide", 0, true]]);
});

test("group sizes are parsed, deduplicated, sorted and capped", () => {
  assert.deepEqual(parseGroupSizes("30, 10;20 20 abc 0 5000"), [10, 20, 30]);
  assert.deepEqual(parseGroupSizes("1 2 3 4 5 6"), [1, 2, 3, 4, 5]);
  assert.deepEqual(parseGroupSizes(""), []);
});

test("issue counts and money formatting", () => {
  assert.deepEqual(issueCounts([
    { code: "a", severity: "error", tab: "itinerary", day: 1, message: "" },
    { code: "b", severity: "warning", tab: "pricing", day: null, message: "" },
    { code: "c", severity: "warning", tab: "pricing", day: null, message: "" },
  ]), { error: 1, warning: 2, info: 0 });
  assert.match(formatVnd(1270000), /^1[.,]270[.,]000đ$/);
});
