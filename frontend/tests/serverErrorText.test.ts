import { test } from "node:test";
import assert from "node:assert/strict";
import { serverErrorText } from "../src/app/lib/serverErrorText.ts";

test("English server errors are shown in Vietnamese", () => {
  assert.equal(serverErrorText("Tour not found."), "Không tìm thấy tour.");
  assert.equal(serverErrorText("Invalid status."), "Trạng thái lọc không hợp lệ.");
});

test("other messages are left untouched", () => {
  assert.equal(serverErrorText("Mã tour đã được sử dụng."), "Mã tour đã được sử dụng.");
  // Trang sửa tour tự dịch các lỗi thiếu ô nhập theo tên ô.
  assert.equal(serverErrorText("The Name field is required."), "The Name field is required.");
});
