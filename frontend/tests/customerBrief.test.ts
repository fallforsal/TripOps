import test from "node:test";
import assert from "node:assert/strict";
import { answerBudget, answerDate, answerGuests, answerPlace, briefStyle, briefSummary, extractBrief, suggestPlaces, WANTS_OTHER_TOUR } from "../src/app/lib/customerBrief.ts";

test("reads group size, budget and interests from the customer's chat", () => {
  const brief = extractBrief(["đoàn tôi có 20 người mỗi người budget 2 triệu muốn đi biển", "tôi muốn một tour khác"]);
  assert.equal(brief.groupSize, 20);
  assert.equal(brief.budgetPerPerson, 2_000_000);
  assert.deepEqual(brief.interests, ["đi biển"]);
  assert.equal(brief.destination, undefined);
  assert.equal(briefSummary(brief), "20 khách, ngân sách ~2.000.000đ/khách, thích đi biển");
  assert.match(briefStyle(brief)!, /Ngân sách khoảng 2\.000\.000đ\/khách/);
});

test("later messages override earlier numbers and pick up a destination", () => {
  const brief = extractBrief(["đoàn 20 khách 2 triệu", "thôi 25 người, đi Quy Nhơn, 2.500.000đ mỗi người"]);
  assert.deepEqual([brief.groupSize, brief.budgetPerPerson, brief.destination], [25, 2_500_000, "Quy Nhơn"]);
});

test("detects when the customer wants something other than the listed tours", () => {
  for (const q of ["tôi muốn một tour khác", "mấy tour này không hợp", "chưa ưng lắm", "có tour khác không", "muốn tự thiết kế tour", "tôi muốn đi nha trang nhưng không muốn đi các tour này", "Tôi không muốn đi những tour này"])
    assert.ok(WANTS_OTHER_TOUR.test(q), q);
  for (const q of ["Phú Quốc có gì chơi", "tour nào rẻ nhất", "chính sách hủy tour"])
    assert.ok(!WANTS_OTHER_TOUR.test(q), q);
});

test("reads days and hotel class, and short answers to the assistant's questions", () => {
  const brief = extractBrief(["đi 4 ngày, khách sạn 4 sao, thích biển"]);
  assert.deepEqual([brief.days, brief.hotelStars], [4, 4]);
  assert.deepEqual(suggestPlaces(brief).slice(0, 2), ["Nha Trang", "Quy Nhơn"]);
  assert.equal(answerPlace("Nha Trang nhé"), "Nha Trang");
  assert.equal(answerPlace("đi Côn Sơn"), "Côn Sơn");
  assert.equal(answerGuests("khoảng 20 người"), 20);
  assert.equal(answerBudget("2tr"), 2_000_000);
  assert.equal(answerBudget("2"), 2_000_000);
  assert.equal(answerBudget("1.800.000"), 1_800_000);
  const today = new Date(2026, 11, 14);
  assert.equal(answerDate("25/12", today), "2026-12-25");
  assert.equal(answerDate("5/1", today), "2027-01-05");
  assert.equal(answerDate("2027-02-03", today), "2027-02-03");
  assert.equal(answerDate("31/02", today), null);
});
