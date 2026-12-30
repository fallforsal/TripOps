import { toTourApiTime } from "./tourClockTime.ts";

// File Excel điểm tham quan: mỗi dòng = Ngày + Giờ + Điểm tham quan (không có khách sạn, quán ăn).
export const ATTRACTION_TEMPLATE_ROWS = [
  { "Ngày (*)": 1, "Giờ (HH:mm) (*)": "08:30", "Điểm tham quan (*)": "Hồ Xuân Hương" },
  { "Ngày (*)": 1, "Giờ (HH:mm) (*)": "10:00", "Điểm tham quan (*)": "Quảng trường Lâm Viên" },
  { "Ngày (*)": 1, "Giờ (HH:mm) (*)": "14:30", "Điểm tham quan (*)": "Thung lũng Tình Yêu" },
  { "Ngày (*)": 2, "Giờ (HH:mm) (*)": "08:00", "Điểm tham quan (*)": "Nhà thờ Con Gà" },
  { "Ngày (*)": 2, "Giờ (HH:mm) (*)": "19:30", "Điểm tham quan (*)": "Chợ đêm Đà Lạt" },
];

export interface ImportedAttraction { day: number; time: string; name: string }

const text = (value: unknown) => String(value ?? "").trim();

function cell(row: Record<string, unknown>, keywords: string[]): unknown {
  const key = Object.keys(row).find((k) => {
    const lower = k.toLowerCase();
    return keywords.some((word) => lower.includes(word));
  });
  return key === undefined ? "" : row[key];
}

// Excel lưu ô giờ dạng phân số của ngày (0.354166… = 08:30).
function clock(value: unknown, context: string): string {
  if (typeof value === "number" && value >= 0 && value < 1) {
    const minutes = Math.round(value * 24 * 60) % (24 * 60);
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  }
  const api = toTourApiTime(text(value), context);
  if (!api) throw new Error(`${context}: thiếu giờ.`);
  return api.slice(0, 5);
}

export function parseAttractionRows(rows: Record<string, unknown>[], dayCount?: number) {
  const items: ImportedAttraction[] = [];
  const errors: string[] = [];
  const maxDay = typeof dayCount === "number" ? dayCount : 365;
  rows.forEach((row, index) => {
    const line = `Dòng ${index + 2}`;
    const rawDay = cell(row, ["ngày", "ngay", "day"]);
    const rawTime = cell(row, ["giờ", "gio", "time"]);
    const name = text(cell(row, ["điểm", "diem", "tham quan", "địa điểm", "location", "place"]));
    if (!text(rawDay) && !text(rawTime) && !name) return;
    const day = Number(text(rawDay).match(/\d+/)?.[0]);
    if (!Number.isInteger(day) || day < 1 || day > maxDay) {
      const reason = typeof dayCount === "number" ? ` (tour có ${dayCount} ngày)` : " (phải từ 1 đến 365)";
      errors.push(`${line}: ngày "${text(rawDay) || "trống"}" không hợp lệ${reason}`);
      return;
    }
    if (!name) { errors.push(`${line}: thiếu tên điểm tham quan`); return; }
    if (name.length > 255) { errors.push(`${line}: tên điểm tham quan quá 255 ký tự`); return; }
    try {
      items.push({ day, time: clock(rawTime, line), name });
    } catch (error) {
      errors.push(error instanceof Error ? error.message : `${line}: giờ không hợp lệ`);
    }
  });
  return { items, errors };
}
