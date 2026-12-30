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
  for (const [text, budget] of [["ngân sách 100k", 100_000], ["ngân sách 800 nghìn", 800_000], ["ngân sách 1,8 triệu", 1_800_000],
    ["ngân sách 2.500.000đ", 2_500_000], ["ngân sách 500", 500_000], ["ngân sách 0,5 triệu", 500_000], ["ngân sách 50k", 50_000]] as const)
    assert.deepEqual(planEditIntent(text, plan), { kind: "budget", budget });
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

test("asking to swap an attraction for somewhere else is recognised, with or without a day", async () => {
  const { swapToSomewhereElse } = await import("../src/app/lib/customerPlanEdit.ts");
  assert.deepEqual(swapToSomewhereElse("hãy đổi điểm tham quan Bàu trắng thành 1 địa điểm khác"), { name: "Bàu trắng", day: undefined });
  assert.deepEqual(swapToSomewhereElse("tôi không muốn đi tham quan Bàu Trắng vào ngày 2 hãy đổi địa điểm khác"), { name: "Bàu Trắng", day: 2 });
  assert.deepEqual(swapToSomewhereElse("không thích chợ đêm, đổi sang chỗ khác"), { name: "chợ đêm", day: undefined });
  assert.deepEqual(swapToSomewhereElse("thay Đồi Cát Bay bằng một nơi tham quan khác"), { name: "Đồi Cát Bay", day: undefined });
  assert.equal(swapToSomewhereElse("đổi Bàu Trắng thành Tháp Chàm Poshanu"), null);
});

test("attractions the customer dropped earlier are remembered so AI does not pick them again", async () => {
  const { droppedAttractions } = await import("../src/app/lib/customerPlanEdit.ts");
  const plan = (...names: string[]) => ({ timelines: [{ activities: names.map((name) => ({ name })) }] });
  const history = [
    plan("Bàu Trắng", "Tham quan Tháp Chăm Poshanư", "Làng chài Mũi Né"),
    plan("Bàu Trắng", "Lâu đài nước", "Làng chài Mũi Né"),
    plan("Bàu Trắng", "Lâu đài nước", "Hòn Rơm"),
  ];
  assert.deepEqual(droppedAttractions(history), ["Tham quan Tháp Chăm Poshanư", "Làng chài Mũi Né"]);
  assert.deepEqual(droppedAttractions([plan("A")]), []);
  assert.deepEqual(droppedAttractions([]), []);
});

test("a plan over the customer's budget comes with a warning and a way out", async () => {
  const { budgetWarning } = await import("../src/app/lib/customerPlanEdit.ts");
  assert.equal(budgetWarning(2_800_000, 3_000_000, 3, true), null);
  const lowest = budgetWarning(6_400_000, 3_000_000, 10, true, 4)!;
  assert.match(lowest, /vượt ngân sách 3\.000\.000đ\/khách \(vượt 3\.400\.000đ\)/);
  assert.match(lowest, /mức thấp nhất/);
  assert.match(lowest, /đi 4 ngày/);
  assert.match(lowest, /ngân sách 6,4 triệu/);
  // Ngân sách không đủ số ngày nào, hoặc số ngày đủ tiền lại quá ngắn so với quãng đường: không gợi ý bớt ngày.
  for (const text of [budgetWarning(1_761_000, 100_000, 3, true, null)!, budgetWarning(1_761_000, 500_000, 3, true, 1, 3)!]) {
    assert.doesNotMatch(text, /nhắn "đi/);
    assert.match(text, /ngân sách 1,8 triệu/);
  }
  const edited = budgetWarning(3_200_000, 3_000_000, 3, false)!;
  assert.doesNotMatch(edited, /mức thấp nhất/);
});
