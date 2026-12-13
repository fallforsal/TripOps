import { test } from "node:test";
import assert from "node:assert/strict";
import { advanceStatus } from "../src/app/lib/advanceStatus.ts";

const base = { bookingStatus: "Deposited", targetPercent: 40, advanced: 0, due: 0, blockers: [] as string[], agencyDebt: 0, nextAt: null as string | null, advances: [] as { status: string }[] };
const date = (iso: string) => iso.slice(0, 10);

test("advance status reads as one plain line", () => {
  assert.equal(advanceStatus({ ...base, blockers: ["Chưa hết 72 giờ"], nextAt: "2026-12-16T16:00:00Z" }, date).text, "Chưa tới mức ứng · từ 2026-12-16");
  assert.equal(advanceStatus({ ...base, blockers: ["x"] }, date).text, "Chưa tới mức ứng");
  assert.equal(advanceStatus({ ...base, due: 35200 }, date).text, "Được ứng 40%");
  assert.equal(advanceStatus({ ...base, targetPercent: 20, advanced: 17600, blockers: ["Đã ứng đủ mức 20%"], nextAt: "2026-12-12T17:00:00Z" }, date).text, "Đã ứng 20% · lên 40% từ 2026-12-12");
  assert.equal(advanceStatus({ ...base, advanced: 35200, blockers: ["Đã ứng đủ 40%."] }, date).text, "Đã ứng đủ 40%");
  assert.equal(advanceStatus({ ...base, bookingStatus: "Cancelled", advanced: 17600 }, date).text, "Đơn đã hủy");
  assert.equal(advanceStatus({ ...base, advances: [{ status: "Processing" }] }, date).text, "Đang chuyển tiền ứng");
});
