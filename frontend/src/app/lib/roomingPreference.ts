export const ROOM_CODE_COUNT = 30;

/** Danh sách mã ghép phòng chuẩn: P01 .. P30. */
export const ROOM_CODES: readonly string[] = Array.from(
  { length: ROOM_CODE_COUNT },
  (_, index) => `P${String(index + 1).padStart(2, "0")}`,
);

export interface ParsedRooming {
  code: string | null;
  extraNote: string;
}

const ROOM_CODE_PREFIX_RE = /^(?:(?:phòng|phong|nhóm|nhom|mã|ma)\s+)?p0*(\d{1,3})(?:\s*(?:[-–:|,/]|\s)\s*(.*))?$/i;

/** Chuẩn hóa mã ghép phòng dạng P01 (P1 -> P01, p02 -> P02). */
export function normalizeRoomCode(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/^p0*(\d{1,3})$/i);
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isInteger(num) || num < 1 || num > 999) return null;
  return `P${String(num).padStart(2, "0")}`;
}

/**
 * Tách chuỗi nguyện vọng xếp phòng thành mã ghép phòng (P01, P02...) và ghi chú đi kèm (nếu có).
 * Giữ tương thích với dữ liệu text tự do cũ (code = null, extraNote = nguyên văn).
 */
export function parseRoomingPreference(note?: string | null): ParsedRooming {
  const trimmed = (note ?? "").trim();
  if (!trimmed) return { code: null, extraNote: "" };

  const match = trimmed.match(ROOM_CODE_PREFIX_RE);
  if (match) {
    const num = Number(match[1]);
    if (Number.isInteger(num) && num >= 1 && num <= 999) {
      const code = `P${String(num).padStart(2, "0")}`;
      const extraNote = (match[2] ?? "").trim();
      return { code, extraNote };
    }
  }

  return { code: null, extraNote: trimmed };
}

/** Ghép lại mã P01 và ghi chú phụ thành chuỗi lưu trữ thống nhất vào roommateNote. */
export function formatRoomingPreference(code: string | null, extraNote?: string | null): string {
  const cleanCode = normalizeRoomCode(code);
  const cleanNote = (extraNote ?? "").trim();
  if (cleanCode && cleanNote) return `${cleanCode} - ${cleanNote}`;
  if (cleanCode) return cleanCode;
  return cleanNote;
}

export interface RoomColorStyle {
  badge: string;
  rowTint: string;
  chipActive: string;
  chipIdle: string;
  dot: string;
}

const ROOM_COLOR_PALETTE: readonly RoomColorStyle[] = [
  {
    badge: "bg-sky-100 text-sky-900 border-sky-300",
    rowTint: "bg-sky-50 hover:bg-sky-100/70 border-l-4 border-l-sky-500",
    chipActive: "bg-sky-700 text-white border-sky-700",
    chipIdle: "bg-sky-50 text-sky-900 border-sky-200 hover:bg-sky-100",
    dot: "bg-sky-500",
  },
  {
    badge: "bg-emerald-100 text-emerald-900 border-emerald-300",
    rowTint: "bg-emerald-50 hover:bg-emerald-100/70 border-l-4 border-l-emerald-500",
    chipActive: "bg-emerald-700 text-white border-emerald-700",
    chipIdle: "bg-emerald-50 text-emerald-900 border-emerald-200 hover:bg-emerald-100",
    dot: "bg-emerald-500",
  },
  {
    badge: "bg-amber-100 text-amber-950 border-amber-300",
    rowTint: "bg-amber-50 hover:bg-amber-100/70 border-l-4 border-l-amber-500",
    chipActive: "bg-amber-700 text-white border-amber-700",
    chipIdle: "bg-amber-50 text-amber-950 border-amber-200 hover:bg-amber-100",
    dot: "bg-amber-500",
  },
  {
    badge: "bg-violet-100 text-violet-900 border-violet-300",
    rowTint: "bg-violet-50 hover:bg-violet-100/70 border-l-4 border-l-violet-500",
    chipActive: "bg-violet-700 text-white border-violet-700",
    chipIdle: "bg-violet-50 text-violet-900 border-violet-200 hover:bg-violet-100",
    dot: "bg-violet-500",
  },
  {
    badge: "bg-rose-100 text-rose-900 border-rose-300",
    rowTint: "bg-rose-50 hover:bg-rose-100/70 border-l-4 border-l-rose-500",
    chipActive: "bg-rose-700 text-white border-rose-700",
    chipIdle: "bg-rose-50 text-rose-900 border-rose-200 hover:bg-rose-100",
    dot: "bg-rose-500",
  },
  {
    badge: "bg-teal-100 text-teal-900 border-teal-300",
    rowTint: "bg-teal-50 hover:bg-teal-100/70 border-l-4 border-l-teal-500",
    chipActive: "bg-teal-700 text-white border-teal-700",
    chipIdle: "bg-teal-50 text-teal-900 border-teal-200 hover:bg-teal-100",
    dot: "bg-teal-500",
  },
  {
    badge: "bg-indigo-100 text-indigo-900 border-indigo-300",
    rowTint: "bg-indigo-50 hover:bg-indigo-100/70 border-l-4 border-l-indigo-500",
    chipActive: "bg-indigo-700 text-white border-indigo-700",
    chipIdle: "bg-indigo-50 text-indigo-900 border-indigo-200 hover:bg-indigo-100",
    dot: "bg-indigo-500",
  },
  {
    badge: "bg-orange-100 text-orange-950 border-orange-300",
    rowTint: "bg-orange-50 hover:bg-orange-100/70 border-l-4 border-l-orange-500",
    chipActive: "bg-orange-700 text-white border-orange-700",
    chipIdle: "bg-orange-50 text-orange-950 border-orange-200 hover:bg-orange-100",
    dot: "bg-orange-500",
  },
  {
    badge: "bg-cyan-100 text-cyan-900 border-cyan-300",
    rowTint: "bg-cyan-50 hover:bg-cyan-100/70 border-l-4 border-l-cyan-500",
    chipActive: "bg-cyan-700 text-white border-cyan-700",
    chipIdle: "bg-cyan-50 text-cyan-900 border-cyan-200 hover:bg-cyan-100",
    dot: "bg-cyan-500",
  },
  {
    badge: "bg-fuchsia-100 text-fuchsia-900 border-fuchsia-300",
    rowTint: "bg-fuchsia-50 hover:bg-fuchsia-100/70 border-l-4 border-l-fuchsia-500",
    chipActive: "bg-fuchsia-700 text-white border-fuchsia-700",
    chipIdle: "bg-fuchsia-50 text-fuchsia-900 border-fuchsia-200 hover:bg-fuchsia-100",
    dot: "bg-fuchsia-500",
  },
  {
    badge: "bg-lime-100 text-lime-950 border-lime-300",
    rowTint: "bg-lime-50 hover:bg-lime-100/70 border-l-4 border-l-lime-600",
    chipActive: "bg-lime-700 text-white border-lime-700",
    chipIdle: "bg-lime-50 text-lime-950 border-lime-200 hover:bg-lime-100",
    dot: "bg-lime-600",
  },
  {
    badge: "bg-blue-100 text-blue-900 border-blue-300",
    rowTint: "bg-blue-50 hover:bg-blue-100/70 border-l-4 border-l-blue-500",
    chipActive: "bg-blue-700 text-white border-blue-700",
    chipIdle: "bg-blue-50 text-blue-900 border-blue-200 hover:bg-blue-100",
    dot: "bg-blue-500",
  },
];

/** Trả về bộ màu cố định theo mã phòng P01, P02... để những khách cùng mã luôn trùng màu. */
export function roomCodeStyle(code: string): RoomColorStyle {
  const normalized = normalizeRoomCode(code);
  const num = normalized ? Number(normalized.slice(1)) : 1;
  const idx = Math.max(0, num - 1) % ROOM_COLOR_PALETTE.length;
  return ROOM_COLOR_PALETTE[idx];
}

export interface RoomablePassenger {
  roommateNote?: string | null;
  gender?: string | null;
  age?: number;
  ageGroup?: "adult" | "child_2_11" | "child_under_2";
}

export interface RoomCodeGroupSummary {
  code: string;
  totalGuests: number;
  adults: number;
  children: number;
  infants: number;
  roomsEstimated: number;
  kind: "standard" | "single" | "family" | "over_capacity";
}

export interface RoomingSummary {
  codedGroups: RoomCodeGroupSummary[];
  codedRoomsTotal: number;
  codedGuestsTotal: number;
  freeMaleCount: number;
  freeFemaleCount: number;
  freeUnknownGenderCount: number;
  freeInfantCount: number;
  freeRoomsTotal: number;
  freeGuestsTotal: number;
  legacyTextCount: number;
  totalEstimatedRooms: number;
}

function classifyAge(p: RoomablePassenger): "adult" | "child" | "infant" {
  if (typeof p.age === "number") {
    if (p.age < 2) return "infant";
    if (p.age < 12) return "child";
    return "adult";
  }
  if (p.ageGroup === "child_under_2") return "infant";
  if (p.ageGroup === "child_2_11") return "child";
  return "adult";
}

function normalizeGender(raw?: string | null): "male" | "female" | "unknown" {
  const g = (raw ?? "").trim().toLowerCase();
  if (g === "male" || g === "nam" || g === "m") return "male";
  if (g === "female" || g === "nữ" || g === "nu" || g === "f") return "female";
  return "unknown";
}

/**
 * Thống kê nhóm mã phòng và ước tính số phòng cần chuẩn bị cho khách sạn (mặc định 2 người lớn/phòng).
 * - Nhóm theo mã (P01, P02...): <= 2 người lớn tính 1 phòng (gia đình có trẻ em vẫn 1 phòng/giường phụ); > 2 người lớn tính ceil(adults / 2) và đánh dấu over_capacity.
 * - Khách không chọn mã (hoặc ghi chú text cũ): tách theo giới tính Nam/Nữ (trừ em bé < 2 tuổi) rồi tính ceil(count / 2).
 */
export function summarizeRooming(
  passengers: readonly RoomablePassenger[],
  adultsPerRoom = 2,
): RoomingSummary {
  const capacity = Math.max(1, adultsPerRoom);
  const byCode = new Map<string, { adults: number; children: number; infants: number; total: number }>();

  let freeMaleCount = 0;
  let freeFemaleCount = 0;
  let freeUnknownGenderCount = 0;
  let freeInfantCount = 0;
  let freeGuestsTotal = 0;
  let legacyTextCount = 0;

  for (const p of passengers) {
    const parsed = parseRoomingPreference(p.roommateNote);
    const bucket = classifyAge(p);

    if (parsed.code) {
      const entry = byCode.get(parsed.code) ?? { adults: 0, children: 0, infants: 0, total: 0 };
      entry.total += 1;
      if (bucket === "adult") entry.adults += 1;
      else if (bucket === "child") entry.children += 1;
      else entry.infants += 1;
      byCode.set(parsed.code, entry);
      continue;
    }

    freeGuestsTotal += 1;
    if (parsed.extraNote) legacyTextCount += 1;
    if (bucket === "infant") {
      freeInfantCount += 1;
      continue;
    }
    const g = normalizeGender(p.gender);
    if (g === "male") freeMaleCount += 1;
    else if (g === "female") freeFemaleCount += 1;
    else freeUnknownGenderCount += 1;
  }

  const codedGroups: RoomCodeGroupSummary[] = [...byCode.entries()]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([code, counts]) => {
      // Mỗi mã phòng (P01, P02...) tương ứng 1 phòng mà các thành viên muốn ở cùng nhau.
      const roomsEstimated = 1;
      const kind: RoomCodeGroupSummary["kind"] =
        counts.adults > capacity
          ? "over_capacity"
          : counts.children + counts.infants > 0
            ? "family"
            : counts.adults === 1
              ? "single"
              : "standard";
      return {
        code,
        totalGuests: counts.total,
        adults: counts.adults,
        children: counts.children,
        infants: counts.infants,
        roomsEstimated,
        kind,
      };
    });

  const codedRoomsTotal = codedGroups.reduce((sum, g) => sum + g.roomsEstimated, 0);
  const codedGuestsTotal = codedGroups.reduce((sum, g) => sum + g.totalGuests, 0);
  const freeRoomsTotal =
    Math.ceil(freeMaleCount / capacity) +
    Math.ceil(freeFemaleCount / capacity) +
    Math.ceil(freeUnknownGenderCount / capacity);

  return {
    codedGroups,
    codedRoomsTotal,
    codedGuestsTotal,
    freeMaleCount,
    freeFemaleCount,
    freeUnknownGenderCount,
    freeInfantCount,
    freeRoomsTotal,
    freeGuestsTotal,
    legacyTextCount,
    totalEstimatedRooms: codedRoomsTotal + freeRoomsTotal,
  };
}
