import { test } from "node:test";
import assert from "node:assert/strict";
import { settlementAmountNote } from "../src/app/lib/settlementNote.ts";

const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;

test("settlement note mentions the advance and the debt taken from the payout", () => {
  assert.equal(settlementAmountNote({ grossAmount: 10000000, customerPaid: 10000000 }, vnd), "Khách đã trả 10.000.000đ");
  assert.equal(
    settlementAmountNote({ grossAmount: 10000000, customerPaid: 10000000, advancePaid: 3600000, debtDeduction: 1800000 }, vnd),
    "Khách đã trả 10.000.000đ · đã ứng 3.600.000đ · trừ công nợ 1.800.000đ",
  );
});
