import { test } from "node:test";
import assert from "node:assert/strict";
import { scheduleStepsForDay } from "../src/app/lib/itinerarySchedule.ts";

test("legacy timed steps in description appear once beside meals and attractions", () => {
  const day = {
    id: "day-1", day: 1, title: "TP.HCM – Đà Lạt",
    description: "00:00 — Tập trung tại Bến xe Miền Đông mới.\n09:00 — Dạo trung tâm Đà Lạt\n12:00 — Ăn trưa tại nhà hàng đã chọn.",
    locations: [{ id: "lake", name: "Dạo trung tâm Đà Lạt", address: "", time: "09:00" }],
    meals: [{ id: "lunch", type: "lunch" as const, time: "12:00" }],
  };
  assert.deepEqual(scheduleStepsForDay(day), [{ time: "00:00", text: "Tập trung tại Bến xe Miền Đông mới." }]);
});

