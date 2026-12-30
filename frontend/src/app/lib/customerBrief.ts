// Gom thông tin khách đã nói trong khung chat (số khách, ngân sách, sở thích, điểm đến)
// để điền sẵn form "Lên phương án tour cho đoàn". Không gọi AI, chỉ đọc chữ.

export interface CustomerBrief {
  destination?: string;
  groupSize?: number;
  budgetPerPerson?: number;
  days?: number;
  hotelStars?: number;
  interests: string[];
}

/** Khách chê các tour có sẵn / muốn tour khác / muốn tour riêng: mời AI lên phương án. */
export const WANTS_OTHER_TOUR =
  /(muốn|cần|tìm|xem|có)\s+(một\s+|1\s+)?tour\s+khác|không\s+muốn\s+(đi\s+)?(các|những|mấy|cái)?\s*tour|tour\s+khác\s+(đi|được|không)|không\s+(thích|ưng|hợp|phù hợp|vừa ý)|chưa\s+(ưng|hợp|phù hợp|thích|vừa ý)|(tự|riêng)\s+(thiết kế|lên)\s+tour|tour\s+(riêng|theo yêu cầu)/i;

const INTERESTS: [RegExp, string][] = [
  [/biển|tắm biển|bãi biển/i, "đi biển"],
  [/đảo/i, "biển đảo"],
  [/núi|leo núi|trekking/i, "núi, thiên nhiên"],
  [/miền tây|sông nước/i, "miền Tây sông nước"],
  [/văn hóa|lịch sử|di tích/i, "văn hóa, lịch sử"],
  [/ẩm thực|ăn uống|đặc sản/i, "ẩm thực địa phương"],
  [/nghỉ dưỡng|resort|thư giãn/i, "nghỉ dưỡng"],
  [/team ?building|gala/i, "team building"],
];

const PLACES = [
  "Phú Quốc", "Nha Trang", "Đà Nẵng", "Hội An", "Huế", "Quy Nhơn", "Phú Yên", "Đà Lạt", "Vũng Tàu", "Mũi Né", "Phan Thiết",
  "Côn Đảo", "Hạ Long", "Cát Bà", "Sa Pa", "Hà Giang", "Ninh Bình", "Cần Thơ", "Hà Nội", "Quảng Bình", "Lý Sơn", "Bình Ba",
];

export function extractBrief(texts: string[]): CustomerBrief {
  const brief: CustomerBrief = { interests: [] };
  for (const raw of texts) {
    const text = raw.normalize("NFC");
    const guests = text.match(/(\d{1,4})\s*(người|khách|thành viên|bạn|nhân viên)/i);
    if (guests) brief.groupSize = Number(guests[1]);
    const million = text.match(/(\d+(?:[.,]\d+)?)\s*(triệu|tr)\b/i);
    const exact = text.match(/(\d{1,3}(?:[.,]\d{3}){2,})\s*(đ|đồng|vnd)?/i);
    if (million) brief.budgetPerPerson = Math.round(Number(million[1].replace(",", ".")) * 1_000_000);
    else if (exact) brief.budgetPerPerson = Number(exact[1].replace(/[.,]/g, ""));
    const days = text.match(/(\d{1,2})\s*ngày/i);
    if (days) brief.days = Number(days[1]);
    const stars = text.match(/([2-5])\s*(sao|\*)/i);
    if (stars) brief.hotelStars = Number(stars[1]);
    for (const [pattern, label] of INTERESTS)
      if (pattern.test(text) && !brief.interests.includes(label)) brief.interests.push(label);
    const place = PLACES.find((p) => text.toLocaleLowerCase("vi-VN").includes(p.toLocaleLowerCase("vi-VN")));
    if (place) brief.destination = place;
  }
  return brief;
}

const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;

/** "Mô tả khác" gửi cho AI: sở thích + ngân sách, mỗi ý một dòng. */
export function briefStyle(brief: CustomerBrief): string | null {
  const lines = [
    brief.interests.length ? `Sở thích: ${brief.interests.join(", ")}` : null,
    brief.budgetPerPerson ? `Ngân sách khoảng ${vnd(brief.budgetPerPerson)}/khách, chọn khách sạn và nhà hàng vừa túi tiền` : null,
  ].filter(Boolean);
  return lines.length ? lines.join("\n") : null;
}

/** Câu tóm tắt "20 khách, ngân sách ~2.000.000đ/khách, thích đi biển". */
export function briefSummary(brief: CustomerBrief): string {
  return [
    brief.groupSize ? `${brief.groupSize} khách` : null,
    brief.budgetPerPerson ? `ngân sách ~${vnd(brief.budgetPerPerson)}/khách` : null,
    brief.interests.length ? `thích ${brief.interests.join(", ")}` : null,
    brief.destination ? `đi ${brief.destination}` : null,
  ].filter(Boolean).join(", ");
}

/** Gợi ý điểm đến khi khách chỉ nói sở thích ("đi biển") mà chưa nói đi đâu. */
export function suggestPlaces(brief: CustomerBrief): string[] {
  const i = brief.interests.join(" ");
  if (/biển|đảo/.test(i)) return ["Nha Trang", "Quy Nhơn", "Phú Quốc", "Vũng Tàu"];
  if (/núi/.test(i)) return ["Đà Lạt", "Sa Pa", "Hà Giang"];
  if (/miền Tây/.test(i)) return ["Cần Thơ"];
  return ["Đà Nẵng", "Nha Trang", "Đà Lạt", "Phú Quốc"];
}

/** Câu trả lời ngắn khi trợ lý hỏi điểm đến: tên địa danh đã biết, hoặc chính câu đó nếu đủ ngắn. */
export function answerPlace(text: string): string | null {
  const known = extractBrief([text]).destination;
  if (known) return known;
  const t = text.trim().replace(/^(đi|ở|tới|đến)\s+/i, "").replace(/[.!?]+$/, "");
  return t.length >= 2 && t.length <= 40 && !/\d/.test(t) ? t : null;
}

/** "20", "20 người" → 20. */
export function answerGuests(text: string): number | null {
  const m = text.match(/(\d{1,4})/);
  const n = m ? Number(m[1]) : NaN;
  return n >= 1 && n <= 1000 ? n : null;
}

/** "2 triệu", "2tr", "2.000.000", "2" (hiểu là triệu) → 2.000.000. */
export function answerBudget(text: string): number | null {
  const brief = extractBrief([text]);
  if (brief.budgetPerPerson) return brief.budgetPerPerson;
  const m = text.replace(/[.,](?=\d{3})/g, "").match(/(\d+(?:[.,]\d+)?)/);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  const value = n < 1000 ? n * 1_000_000 : n;
  return value >= 100_000 ? Math.round(value) : null;
}

/** "25/12", "25/12/2026", "2026-12-25" → "2026-12-25" (năm hiện tại hoặc năm sau nếu ngày đã qua). */
export function answerDate(text: string, today = new Date()): string | null {
  const iso = text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  const dm = text.match(/(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{2,4}))?/);
  let y: number, mo: number, d: number;
  if (iso) [y, mo, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dm) {
    [d, mo] = [Number(dm[1]), Number(dm[2])];
    y = dm[3] ? Number(dm[3].length === 2 ? `20${dm[3]}` : dm[3]) : today.getFullYear();
    if (!dm[3] && new Date(y, mo - 1, d) < new Date(today.getFullYear(), today.getMonth(), today.getDate())) y += 1;
  } else return null;
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
