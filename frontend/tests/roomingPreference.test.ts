import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ROOM_CODES,
  formatRoomingPreference,
  normalizeRoomCode,
  parseRoomingPreference,
  roomCodeStyle,
  summarizeRooming,
} from "../src/app/lib/roomingPreference.ts";

test("room codes range from P01 to P30 and normalize variants", () => {
  assert.equal(ROOM_CODES.length, 30);
  assert.equal(ROOM_CODES[0], "P01");
  assert.equal(ROOM_CODES[29], "P30");
  assert.equal(normalizeRoomCode("p1"), "P01");
  assert.equal(normalizeRoomCode("P02"), "P02");
  assert.equal(normalizeRoomCode("Phan Văn A"), null);
});

test("parseRoomingPreference extracts code and preserves legacy text", () => {
  assert.deepEqual(parseRoomingPreference("P01"), { code: "P01", extraNote: "" });
  assert.deepEqual(parseRoomingPreference("Phòng p2 - 2 giường đơn"), { code: "P02", extraNote: "2 giường đơn" });
  assert.deepEqual(parseRoomingPreference("Muốn ở cùng Nguyễn Văn A"), {
    code: null,
    extraNote: "Muốn ở cùng Nguyễn Văn A",
  });
  assert.equal(formatRoomingPreference("p3", "ưu tiên tầng thấp"), "P03 - ưu tiên tầng thấp");
  assert.equal(formatRoomingPreference(null, "chỉ ghi chú"), "chỉ ghi chú");
});

test("roomCodeStyle assigns identical colors to matching codes", () => {
  assert.deepEqual(roomCodeStyle("P01"), roomCodeStyle("p1"));
  assert.notDeepEqual(roomCodeStyle("P01"), roomCodeStyle("P02"));
});

test("summarizeRooming estimates rooms accurately for couples, families, over-capacity, and unassigned guests by gender", () => {
  const summary = summarizeRooming([
    // P01: Gia đình 2 người lớn + 1 trẻ em + 1 em bé -> 1 phòng gia đình
    { roommateNote: "P01", gender: "male", age: 35 },
    { roommateNote: "P01", gender: "female", age: 33 },
    { roommateNote: "P01", gender: "male", age: 8 },
    { roommateNote: "P01", gender: "female", age: 1 },
    // P02: Cặp 2 người lớn -> 1 phòng chuẩn
    { roommateNote: "P02 - 2 giường đơn", gender: "male", age: 28 },
    { roommateNote: "P02", gender: "male", age: 29 },
    // P03: Nhóm 3 người lớn cùng mã -> tính 1 phòng (cần phòng 3 / giường phụ)
    { roommateNote: "P03", gender: "female", age: 25 },
    { roommateNote: "P03", gender: "female", age: 26 },
    { roommateNote: "P03", gender: "female", age: 27 },
    // Khách ghép tự do: 3 nam + 1 nữ + 1 em bé + 1 ghi chú tự do nữ -> 2 phòng nam + 1 phòng nữ (2 nữ) = 3 phòng
    { roommateNote: "", gender: "male", age: 30 },
    { roommateNote: "", gender: "male", age: 31 },
    { roommateNote: "", gender: "male", age: 32 },
    { roommateNote: "", gender: "female", age: 24 },
    { roommateNote: "Ở cùng bạn cùng lớp", gender: "female", age: 24 },
    { roommateNote: "", gender: "female", age: 1 },
  ]);

  assert.equal(summary.codedGroups.length, 3);
  assert.equal(summary.codedGroups[0].kind, "family");
  assert.equal(summary.codedGroups[0].roomsEstimated, 1);
  assert.equal(summary.codedGroups[1].kind, "standard");
  assert.equal(summary.codedGroups[1].roomsEstimated, 1);
  assert.equal(summary.codedGroups[2].kind, "over_capacity");
  assert.equal(summary.codedGroups[2].roomsEstimated, 1);
  assert.equal(summary.codedRoomsTotal, 3);
  assert.equal(summary.freeMaleCount, 3);
  assert.equal(summary.freeFemaleCount, 2);
  assert.equal(summary.freeInfantCount, 1);
  assert.equal(summary.legacyTextCount, 1);
  assert.equal(summary.freeRoomsTotal, 3);
  assert.equal(summary.totalEstimatedRooms, 6);
});
