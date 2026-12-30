import { test } from "node:test";
import assert from "node:assert/strict";
import { daysChangeTarget } from "../src/app/lib/aiDraftDaysEdit.ts";

const tour = { durationDays: 3 };

test("understands requests to change the number of days", () => {
  for (const [text, days] of [
    ["sửa lại đi 2 ngày", 2], ["đi 2 ngày thôi", 2], ["2 ngày 1 đêm", 2], ["rút gọn còn 2N1Đ", 2], ["đổi 3 ngày thành 2 ngày", 2],
    ["tôi muốn đổi tour sang 4 ngày 3 đêm", 4], ["thêm 1 ngày", 4], ["bớt một ngày đi", 2], ["tăng lên 5 ngày", 5], ["giảm xuống còn hai ngày", 2],
    ["đổi thành 2 ngày được không?", 2],
  ] as const) assert.deepEqual(daysChangeTarget(text, tour), { days }, text);
});

test("leaves other requests to the rest of the assistant", () => {
  for (const text of [
    "Booking nào sắp khởi hành trong 7 ngày tới?", "ngày 2 đổi quán khác", "thêm Ga Đà Lạt vào ngày 2", "đổi khách sạn 2 ngày đầu",
    "đi 2 ngày có hợp lý không?", "hủy trước 3 ngày mất bao nhiêu?", "bỏ ngày 3", "không đi 2 ngày", "thay Ga Đà Lạt bằng Nhà thờ Con Gà",
    "đổi 5 ngày thành 2 ngày", "thêm 1 ngày ở Nha Trang",
  ]) assert.equal(daysChangeTarget(text, tour), null, text);
});

test("explains when the number of days cannot be used", () => {
  assert.match(daysChangeTarget("đi 20 ngày", tour)!.error!, /từ 1 đến 14/);
  assert.match(daysChangeTarget("bớt 3 ngày", tour)!.error!, /từ 1 đến 14/);
  assert.match(daysChangeTarget("đi 3 ngày", tour)!.error!, /đã là 3 ngày/);
  assert.match(daysChangeTarget("đi 2 ngày 2 đêm", tour)!.error!, /2 ngày 1 đêm/);
});
