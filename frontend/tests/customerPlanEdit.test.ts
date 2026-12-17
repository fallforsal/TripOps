import test from "node:test";
import assert from "node:assert/strict";
import { addAttraction, applyRemoval, missingMustHaves, planEditIntent } from "../src/app/lib/customerPlanEdit.ts";
import type { TourConfiguration } from "../src/app/services/wf02Tours.ts";

const plan = {
  name: "Phan Thiết", destination: "Phan Thiết", durationDays: 3, durationNights: 2,
  timelines: [
    { dayNumber: 1, title: "Đến Phan Thiết", activities: [{ name: "Tham quan Bàu Trắng", estimatedTime: "09:00", orderIndex: 0 }, { name: "Chợ đêm Phan Thiết", estimatedTime: "19:00", orderIndex: 1 }] },
    { dayNumber: 2, title: "Mũi Né", activities: [{ name: "Đồi Cát Bay", estimatedTime: "05:00", orderIndex: 0 }] },
    { dayNumber: 3, title: "Về", activities: [{ name: "Trả phòng", estimatedTime: "10:00", orderIndex: 0 }] },
  ],
} as unknown as TourConfiguration;

test("reads the customer's edit requests", () => {
  assert.deepEqual(planEditIntent("bỏ chợ đêm nhé", plan), { kind: "remove", name: "chợ đêm" });
  assert.deepEqual(planEditIntent("thêm Hòn Rơm vào ngày 2", plan), { kind: "add", name: "Hòn Rơm", day: 2 });
  assert.deepEqual(planEditIntent("thêm Tháp Chàm Poshanư", plan), { kind: "add", name: "Tháp Chàm Poshanư", day: undefined });
  assert.deepEqual(planEditIntent("thêm 1 ngày", plan), { kind: "days", days: 4 });
  assert.deepEqual(planEditIntent("đi 2 ngày thôi", plan), { kind: "days", days: 2 });
  assert.deepEqual(planEditIntent("khách sạn 4 sao", plan), { kind: "stars", stars: 4 });
  assert.deepEqual(planEditIntent("ngân sách 3 triệu", plan), { kind: "budget", budget: 3_000_000 });
  assert.deepEqual(planEditIntent("lên lộ trình khác", plan), { kind: "redo" });
  assert.deepEqual(planEditIntent("hôm nay trời đẹp", plan), { kind: "unknown" });
});

test("removes one attraction and adds a new one to the lightest non-return day", () => {
  const removed = applyRemoval(plan, "chợ đêm");
  assert.ok("plan" in removed);
  assert.deepEqual(removed.plan.timelines[0].activities.map((a) => a.name), ["Tham quan Bàu Trắng"]);
  const added = addAttraction(plan, { name: "Hòn Rơm", description: null, ticketPriceKind: "free", ticketPricePerPerson: null, ticketPriceSource: null });
  assert.ok("plan" in added);
  assert.equal(added.day, 2);
  assert.equal(added.plan.timelines[1].activities.at(-1)?.name, "Tham quan Hòn Rơm");
  const duplicate = addAttraction(plan, { name: "Bàu Trắng", description: null, ticketPriceKind: "free", ticketPricePerPerson: null, ticketPriceSource: null });
  assert.match("error" in duplicate ? duplicate.error : "", /đã có trong lộ trình ngày 1/);
});

test("lists must-have places the AI left out", () => {
  assert.deepEqual(missingMustHaves("Lộ trình phải có Bàu Trắng, Tháp Chàm Poshanư; có 3 khách ăn chay", plan), ["Tháp Chàm Poshanư"]);
  assert.deepEqual(missingMustHaves("không leo dốc", plan), []);
});

test("split syllables from the keyboard are joined back, names typed in lowercase are capitalised", async () => {
  const { fixSplitSyllables, placeCase } = await import("../src/app/lib/customerPlanEdit.ts");
  assert.equal(fixSplitSyllables("thay hồ xuân hương b ằng công viên bạch đằng"), "thay hồ xuân hương bằng công viên bạch đằng");
  assert.equal(fixSplitSyllables("đổi chợ đêm th ành nh à thờ con gà"), "đổi chợ đêm thành nhà thờ con gà");
  assert.equal(fixSplitSyllables("đi ăn ở quận 1"), "đi ăn ở quận 1");
  assert.equal(placeCase("công viên bạch đằng"), "Công Viên Bạch Đằng");
  assert.equal(placeCase("chợ Đà Lạt"), "Chợ Đà Lạt");
});
