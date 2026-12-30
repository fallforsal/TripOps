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

test("failed advance attempts of one stage collapse into one line and disappear once that stage is paid", async () => {
  const { advanceLines } = await import("../src/app/lib/advanceStatus.ts");
  const money = (v: number) => `${v}đ`;
  const fail = (id: number, at: string, note = "Số dư không đủ") => ({ id, stage: 2, amount: 35200, status: "Failed" as const, note, createdAt: at });
  const lines = advanceLines([fail(1, "2026-12-17T10:00:00Z"), fail(2, "2026-12-17T11:00:00Z", "payOS: tài khoản không đủ số dư"), fail(3, "2026-12-17T10:30:00Z")], money);
  assert.deepEqual(lines.map((l) => l.text), ["Lên 40%: 35200đ · lỗi 3 lần"]);
  assert.equal(lines[0].title, "Lần gần nhất: payOS: tài khoản không đủ số dư");
  assert.deepEqual(advanceLines([fail(1, "2026-12-17T10:00:00Z")], money).map((l) => l.text), ["Lên 40%: 35200đ · lỗi"]);
  const paid = advanceLines([fail(1, "2026-12-17T10:00:00Z"), { id: 4, stage: 2, amount: 35200, status: "Paid", createdAt: "2026-12-17T12:00:00Z" }], money);
  assert.deepEqual(paid.map((l) => l.text), ["Lên 40%: 35200đ · đã chuyển"]);
});
