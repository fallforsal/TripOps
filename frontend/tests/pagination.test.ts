import { test } from "node:test";
import assert from "node:assert/strict";
import { clampPage, pageButtons, pageCount, pageSlice, rangeLabel } from "../src/app/lib/pagination.ts";

test("60 settlements make 6 pages of 10 with a range label", () => {
  const items = Array.from({ length: 60 }, (_, i) => i + 1);
  assert.equal(pageCount(60), 6);
  assert.deepEqual(pageSlice(items, 2), [11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  assert.equal(rangeLabel(2, 60), "Hiển thị 11–20 / 60");
  assert.equal(rangeLabel(6, 58), "Hiển thị 51–58 / 58");
  assert.equal(rangeLabel(1, 0), "Không có dòng nào");
});

test("a page past the end after filtering falls back to the last page", () => {
  assert.equal(clampPage(5, 12), 2);
  assert.equal(clampPage(0, 12), 1);
  assert.deepEqual(pageSlice([1, 2, 3], 4), [1, 2, 3]);
});

test("page buttons keep first, last and neighbours with gaps", () => {
  assert.deepEqual(pageButtons(1, 6), [1, 2, "…", 6]);
  assert.deepEqual(pageButtons(4, 6), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(pageButtons(5, 10), [1, "…", 4, 5, 6, "…", 10]);
  assert.deepEqual(pageButtons(1, 1), [1]);
});
