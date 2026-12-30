import { test } from "node:test";
import assert from "node:assert/strict";
import * as briefLib from "../src/app/lib/aiTourBrief.ts";
import { composeTourBrief, parseTourBrief, toggleBriefChoice } from "../src/app/lib/aiTourBrief.ts";

test("quick choices toggle, and single-choice groups replace the previous pick", () => {
  let brief = toggleBriefChoice({}, "audience", "Đoàn công ty");
  brief = toggleBriefChoice(brief, "audience", "Người lớn tuổi");
  assert.equal(brief.audience, "Đoàn công ty, Người lớn tuổi");
  brief = toggleBriefChoice(brief, "audience", "Đoàn công ty");
  assert.equal(brief.audience, "Người lớn tuổi");
  brief = toggleBriefChoice(brief, "pace", "Nhẹ nhàng", true);
  brief = toggleBriefChoice(brief, "pace", "Dày", true);
  assert.equal(brief.pace, "Dày");
});

test("brief is sent as labelled lines in a fixed order and read back for regenerate", () => {
  const text = composeTourBrief({
    avoid: "leo núi", audience: "Đoàn công ty", pace: "Nhẹ nhàng", mustHave: " Langbiang,   gala dinner ", notes: "", food: "Có khách ăn chay",
  });
  assert.equal(text, "Đối tượng khách: Đoàn công ty\nNhịp độ: Nhẹ nhàng\nĂn uống: Có khách ăn chay\nBắt buộc có: Langbiang, gala dinner\nTránh: leo núi");
  assert.deepEqual(parseTourBrief(text), {
    audience: "Đoàn công ty", pace: "Nhẹ nhàng", food: "Có khách ăn chay", mustHave: "Langbiang, gala dinner", avoid: "leo núi",
  });
});

test("an old free-text description becomes notes", () => {
  assert.deepEqual(parseTourBrief("Đoàn 40 người, thích ăn hải sản"), { notes: "Đoàn 40 người, thích ăn hải sản" });
  assert.equal(composeTourBrief({}), "");
});

test("draft card warns about required places still missing and avoided places still present", () => {
  const { briefViolations } = briefLib;
  const draft = { name: "Đà Lạt", timelines: [{ title: "Ngày 1", activities: [{ name: "Dạo hồ Xuân Hương" }, { name: "Đỉnh LangBiang" }] }] };
  assert.deepEqual(briefViolations("Bắt buộc có: Hồ Xuân Hương, Ga Đà Lạt\nTránh: Langbiang, hoạt động leo dốc", draft),
    { missing: ["Ga Đà Lạt"], forbidden: ["Langbiang"] });
});

test("free-text description is checked too", () => {
  const draft = { timelines: [{ activities: [{ name: "Hồ Xuân Hương" }, { name: "Đỉnh Langbiang" }] }] };
  assert.deepEqual(briefLib.briefViolations("Phải đi Ga Đà Lạt và hồ Xuân Hương, tránh Langbiang, có khách ăn chay", draft),
    { missing: ["Ga Đà Lạt"], forbidden: ["Langbiang"] });
});
