import { test } from "node:test";
import assert from "node:assert/strict";
import { attractionChangeTarget, replaceDraftAttraction } from "../src/app/lib/aiDraftAttractionEdit.ts";
import { mealChangeTarget } from "../src/app/lib/aiDraftMealEdit.ts";
import type { TourConfiguration } from "../src/app/services/wf02Tours.ts";

const tour = {
  name: "Tour Ga Đà Lạt - Chợ đêm", description: "Tham quan Ga Đà Lạt rồi về khách sạn.",
  highlights: "Ga Đà Lạt\nChợ đêm", durationDays: 2,
  timelines: [
    { dayNumber: 1, title: "TP.HCM - Ga Đà Lạt", description: "Dạo Ga Đà Lạt.",
      activities: [{ name: "Tham quan Ga Đà Lạt", description: "Ga cổ", estimatedTime: "14:00", orderIndex: 0,
        ticketPriceKind: "estimated", ticketPricePerPerson: 200_000 }] },
    { dayNumber: 2, title: "Về TP.HCM", activities: [{ name: "Khởi hành về TP.HCM", estimatedTime: "13:30" }] },
  ],
} as TourConfiguration;

test("attraction change is not mistaken for a restaurant change", () => {
  const prompt = "thay tham quan ga đà lạt bằng nhà thờ con gà đi";
  assert.equal(mealChangeTarget(prompt, tour), null);
  assert.deepEqual(attractionChangeTarget(prompt, tour), { change: {
    day: 1, index: 0, oldName: "Tham quan Ga Đà Lạt", newName: "Nhà thờ con gà",
  } });
});

test("replaces only that attraction and clears its old ticket price", () => {
  const change = attractionChangeTarget("thay tham quan Ga Đà Lạt bằng Nhà thờ Con Gà đi", tour)?.change;
  assert.ok(change);
  const updated = replaceDraftAttraction(tour, change, {
    name: "Nhà thờ Con Gà", description: "Trung tâm Đà Lạt", ticketPriceKind: "free",
    ticketPricePerPerson: null, ticketPriceSource: null,
  });
  assert.equal(updated.timelines[0].activities[0].name, "Tham quan Nhà thờ Con Gà");
  assert.equal(updated.timelines[0].activities[0].estimatedTime, "14:00");
  assert.equal(updated.timelines[0].activities[0].ticketPriceKind, "free");
  assert.equal(updated.timelines[0].activities[0].ticketPricePerPerson, null);
  assert.equal(updated.timelines[0].title, "TP.HCM - Nhà thờ Con Gà");
  assert.equal(updated.name, "Tour Nhà thờ Con Gà - Chợ đêm");
  assert.equal(updated.timelines[1].activities[0].name, "Khởi hành về TP.HCM");
});

test("replacing with a place already in the itinerary is refused with the day it is on", () => {
  const withChurch = { ...tour, timelines: [tour.timelines[0], { ...tour.timelines[1], activities: [
    { name: "Chiêm ngưỡng Nhà thờ Con Gà", estimatedTime: "09:00" }, ...tour.timelines[1].activities] }] } as TourConfiguration;
  const result = attractionChangeTarget("Thay Ga Đà Lạt bằng Nhà thờ Con Gà.", withChurch);
  assert.equal(result?.change, undefined);
  assert.match(result?.error ?? "", /Nhà thờ Con Gà đã có trong lịch trình ngày 2/);
});

test("trailing punctuation is not kept in the new attraction name, and meals are left to the meal edit", () => {
  assert.equal(attractionChangeTarget("Thay Ga Đà Lạt bằng Hồ Tuyền Lâm.", tour)?.change?.newName, "Hồ Tuyền Lâm");
  assert.equal(attractionChangeTarget("Thay bữa tối bằng nhà hàng khác.", tour), null);
});
