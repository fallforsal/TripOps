import test from "node:test";
import assert from "node:assert/strict";
import { travelNotice } from "../src/app/lib/travelDistance.ts";
import { VIETNAM_PROVINCES } from "../src/app/data/vietnamProvinces.ts";

test("near trips, unknown places and a missing departure give no notice", () => {
  assert.equal(travelNotice("TP_HCM", "Vũng Tàu", 1), null);
  assert.equal(travelNotice("TP_HCM", "Phan Thiết", 1), null);
  assert.equal(travelNotice("HA_NOI", "Hạ Long", 1), null);
  assert.equal(travelNotice("", "Đà Lạt", 1), null);
  assert.equal(travelNotice("HA_NOI", "Một nơi lạ", 1), null);
});

test("far trips are flagged, and too few days are called out", () => {
  const near = travelNotice("TP_HCM", "Đà Lạt", 1)!;
  assert.deepEqual([near.minDays, near.tooShort], [2, true]);
  assert.match(near.text, /nên đi từ 2 ngày/);
  const far = travelNotice("HA_NOI", "da nang", 3)!;
  assert.deepEqual([far.minDays, far.tooShort], [3, false]);
  assert.match(far.text, /máy bay hoặc tàu/);
  assert.equal(travelNotice("HA_NOI", "TP. Hồ Chí Minh", 2)!.tooShort, true);
});

test("islands always need a flight or boat", () => {
  const notice = travelNotice("TP_HCM", "Phú Quốc", 1)!;
  assert.match(notice.text, /Phú Quốc là đảo/);
  assert.equal(notice.tooShort, true);
});

test("every departure province has a location", () => {
  for (const p of VIETNAM_PROVINCES) assert.ok(travelNotice(p.code, "Phú Quốc", 3), p.code);
  // Từ mọi tỉnh tới ít nhất một trong hai đầu đất nước là đường dài.
  for (const p of VIETNAM_PROVINCES) assert.ok(travelNotice(p.code, "Hà Nội", 3) ?? travelNotice(p.code, "Cà Mau", 3), p.code);
});
