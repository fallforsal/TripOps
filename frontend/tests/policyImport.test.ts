import test from "node:test";
import assert from "node:assert/strict";
import { parsePolicySheets, policySection, POLICY_TEMPLATE } from "../src/app/lib/policyImport.ts";

test("three sheets map to included, excluded and notes; header rows and duplicates are skipped", () => {
  const result = parsePolicySheets({
    "Bao gồm": [["Bao gồm"], ["Xe đưa đón"], [""], ["xe đưa đón"], ["Khách sạn 3 sao"]],
    "Không bao gồm": [["Chi phí cá nhân"]],
    "Lưu ý": [["Mang CCCD"]],
  });
  assert.deepEqual(result.included, ["Xe đưa đón", "Khách sạn 3 sao"]);
  assert.deepEqual(result.excluded, ["Chi phí cá nhân"]);
  assert.deepEqual(result.notes, ["Mang CCCD"]);
  assert.deepEqual(result.errors, []);
});

test("a single sheet with three columns also works", () => {
  const result = parsePolicySheets({ Sheet1: [["Bao gồm", "Không bao gồm", "Điều kiện & lưu ý"], ["Ăn 3 bữa", "VAT", "Đúng giờ"], ["Vé", "", ""]] });
  assert.deepEqual([result.included, result.excluded, result.notes], [["Ăn 3 bữa", "Vé"], ["VAT"], ["Đúng giờ"]]);
});

test("'không bao gồm' is never read as 'bao gồm', and the template covers all three", () => {
  assert.equal(policySection("Không bao gồm"), "excluded");
  assert.equal(policySection("Giá tour bao gồm"), "included");
  assert.equal(Object.keys(POLICY_TEMPLATE).map(policySection).join(), "included,excluded,notes");
});
