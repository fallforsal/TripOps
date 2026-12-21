import { test } from "node:test";
import assert from "node:assert/strict";
import { ATTRACTION_TEMPLATE_ROWS, parseAttractionRows } from "../src/app/lib/attractionImport.ts";

test("the attraction template imports as day, time and place only", () => {
  const { items, errors } = parseAttractionRows(ATTRACTION_TEMPLATE_ROWS, 2);
  assert.deepEqual(errors, []);
  assert.deepEqual(items[0], { day: 1, time: "08:30", name: "Hồ Xuân Hương" });
  assert.equal(items.length, 5);
});

test("excel time cells, loose time text and blank rows are handled", () => {
  const { items, errors } = parseAttractionRows([
    { "Ngày": "Ngày 2", "Giờ": 0.3541666667, "Điểm tham quan": "Đồi chè Cầu Đất" },
    { "Ngày": 1, "Giờ": "9h30", "Điểm tham quan": "Ga Đà Lạt" },
    { "Ngày": "", "Giờ": "", "Điểm tham quan": "" },
  ], 3);
  assert.deepEqual(errors, []);
  assert.deepEqual(items, [{ day: 2, time: "08:30", name: "Đồi chè Cầu Đất" }, { day: 1, time: "09:30", name: "Ga Đà Lạt" }]);
});

test("wrong day, time or missing place is reported with its row number", () => {
  const { items, errors } = parseAttractionRows([
    { "Ngày": 5, "Giờ": "08:00", "Điểm tham quan": "A" },
    { "Ngày": 1, "Giờ": "25:00", "Điểm tham quan": "B" },
    { "Ngày": 1, "Giờ": "08:00", "Điểm tham quan": "" },
  ], 2);
  assert.equal(items.length, 0);
  assert.match(errors[0], /^Dòng 2: ngày "5" không hợp lệ \(tour có 2 ngày\)/);
  assert.match(errors[1], /^Dòng 3: giờ "25:00" không hợp lệ/);
  assert.equal(errors[2], "Dòng 4: thiếu tên điểm tham quan");
});

test("omitting dayCount allows higher day numbers for automatic day expansion", () => {
  const { items, errors } = parseAttractionRows([
    { "Ngày (*)": 3, "Giờ (HH:mm) (*)": "15:45", "Điểm tham quan (*)": "Điểm A" },
    { "Ngày (*)": 4, "Giờ (HH:mm) (*)": "06:30", "Điểm tham quan (*)": "Điểm B" },
    { "Ngày (*)": 0, "Giờ (HH:mm) (*)": "08:00", "Điểm tham quan (*)": "Điểm C" },
  ]);
  assert.equal(items.length, 2);
  assert.deepEqual(items, [
    { day: 3, time: "15:45", name: "Điểm A" },
    { day: 4, time: "06:30", name: "Điểm B" },
  ]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^Dòng 4: ngày "0" không hợp lệ/);
});
