import test from "node:test";
import assert from "node:assert/strict";
import { customerNote } from "../src/app/lib/requestNote.ts";

test("only what the customer wrote is shown as the request note", () => {
  const system = "Tiêu chuẩn: khách sạn 3 sao, 2 khách/phòng; 5 bữa chính ~250.000đ/người; Xe 29 chỗ.\nGiá tổng dự kiến (hệ thống tính): 2.820.000đ/khách.";
  assert.equal(customerNote(system), "");
  assert.equal(customerNote(`Có 3 khách ăn chay\n${system}`), "Có 3 khách ăn chay");
  assert.equal(customerNote("Không leo dốc"), "Không leo dốc");
  assert.equal(customerNote(undefined), "");
});
