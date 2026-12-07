/**
 * "Mô tả thêm" khi nhờ AI soạn tour: Agency chọn nhanh theo nhóm hoặc gõ tự do, rồi ghép thành các dòng
 * "Nhãn: nội dung". Máy chủ dặn AI cách dùng từng nhãn (vd "Bắt buộc có" phải xuất hiện, "Tránh" không được có),
 * nên AI hiểu đúng ý hơn so với một đoạn văn tự do.
 */

export type TourBriefKey = "audience" | "style" | "pace" | "stay" | "food" | "budget" | "mustHave" | "avoid" | "notes";
export type TourBrief = Partial<Record<TourBriefKey, string>>;

export const BRIEF_LABELS: Record<TourBriefKey, string> = {
  audience: "Đối tượng khách",
  style: "Phong cách",
  pace: "Nhịp độ",
  stay: "Chỗ ở",
  food: "Ăn uống",
  budget: "Ngân sách",
  mustHave: "Bắt buộc có",
  avoid: "Tránh",
  notes: "Ghi chú khác",
};

/** Lựa chọn nhanh; bấm để thêm/bỏ. Nhịp độ chỉ chọn một. */
export const BRIEF_CHOICES: { key: TourBriefKey; single?: boolean; options: string[] }[] = [
  { key: "style", options: ["Team building", "Hội nghị – hội thảo", "Gala dinner", "Du lịch khen thưởng", "Nghỉ dưỡng", "Khám phá – văn hóa"] },
  { key: "pace", single: true, options: ["Nhẹ nhàng", "Vừa phải", "Dày"] },
  { key: "stay", options: ["Khách sạn 3 sao", "Khách sạn 4 sao", "Resort 5 sao", "Homestay", "Ở trung tâm"] },
  { key: "food", options: ["Đặc sản địa phương", "Có khách ăn chay", "Set menu cho đoàn", "Buffet", "Hải sản"] },
  { key: "budget", single: true, options: ["Tiết kiệm", "Trung bình", "Cao cấp"] },
];

/** Các ô gõ tự do (ghép sau phần chọn nhanh). */
export const BRIEF_TEXT_FIELDS: { key: TourBriefKey; placeholder: string }[] = [
  { key: "mustHave", placeholder: "Vd: Langbiang, gala dinner tối ngày 2" },
  { key: "avoid", placeholder: "Vd: leo núi, di chuyển ban đêm" },
  { key: "notes", placeholder: "Vd: khởi hành 6h sáng, có 2 khách đi xe lăn" },
];

const ORDER: TourBriefKey[] = ["audience", "style", "pace", "stay", "food", "budget", "mustHave", "avoid", "notes"];
const clean = (value: string | undefined) => (value ?? "").replace(/\s+/g, " ").trim();

/** Các mục đã chọn của một nhóm (cách nhau bằng dấu phẩy). */
export function briefItems(brief: TourBrief, key: TourBriefKey): string[] {
  return clean(brief[key]).split(",").map((s) => s.trim()).filter(Boolean);
}

/** Bấm một lựa chọn nhanh: thêm nếu chưa có, bỏ nếu đã có; nhóm chỉ chọn một thì thay thế. */
export function toggleBriefChoice(brief: TourBrief, key: TourBriefKey, option: string, single = false): TourBrief {
  const items = briefItems(brief, key);
  const has = items.includes(option);
  const next = single ? (has ? [] : [option]) : has ? items.filter((i) => i !== option) : [...items, option];
  return { ...brief, [key]: next.join(", ") };
}

/** Ghép thành các dòng "Nhãn: nội dung" gửi cho AI; bỏ dòng trống; tối đa 2000 ký tự (giới hạn của máy chủ). */
export function composeTourBrief(brief: TourBrief): string {
  return ORDER.map((key) => (clean(brief[key]) ? `${BRIEF_LABELS[key]}: ${clean(brief[key])}` : ""))
    .filter(Boolean)
    .join("\n")
    .slice(0, 2000);
}

/** Đọc lại mô tả đã gửi (khi bấm "Tạo lại"). Dòng không có nhãn quen thuộc đưa vào "Ghi chú khác". */
export function parseTourBrief(text: string | null | undefined): TourBrief {
  const brief: TourBrief = {};
  const byLabel = new Map(ORDER.map((key) => [BRIEF_LABELS[key].toLowerCase(), key] as const));
  const extra: string[] = [];
  for (const line of (text ?? "").split(/\r?\n/)) {
    const match = /^([^:]{2,30}):\s*(.*)$/.exec(line.trim());
    const key = match ? byLabel.get(match[1].trim().toLowerCase()) : undefined;
    if (key && match) brief[key] = clean(match[2]);
    else if (clean(line)) extra.push(clean(line));
  }
  if (extra.length) brief.notes = [brief.notes, ...extra].filter(Boolean).join(" ");
  return brief;
}

const fold = (value: string) =>
  value.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

type DraftText = {
  name?: string | null; highlights?: string | null;
  timelines?: { title?: string | null; description?: string | null; activities?: { name?: string | null; description?: string | null }[] | null;
    scheduleEvents?: { text?: string | null }[] | null }[] | null;
};

// Mô tả gõ tự do: "phải đi X và Y, tránh Z" (cùng quy tắc với máy chủ).
const MUST_FREE = /(?:phải\s+(?:đi|có|ghé|tham quan)|muốn\s+(?:đi|ghé|tham\s+quan)|bắt\s+buộc(?:\s+có)?|nhất\s+định\s+(?:đi|có))\s+([^,.;\n]+)/giu;
const AVOID_FREE = /(?:tránh|không\s+(?:đi|muốn|có))\s+([^,.;\n]+)/giu;

/** Mục "Bắt buộc có" còn thiếu và mục "Tránh" vẫn có trong khung tour AI soạn (cùng quy tắc với máy chủ). */
export function briefViolations(style: string | null | undefined, draft: DraftText): { missing: string[]; forbidden: string[] } {
  const brief = parseTourBrief(style);
  const parts: (string | null | undefined)[] = [draft.name, draft.highlights];
  for (const day of draft.timelines ?? []) {
    parts.push(day.title, day.description);
    for (const a of day.activities ?? []) parts.push(a.name, a.description);
    for (const e of day.scheduleEvents ?? []) parts.push(e.text);
  }
  const text = ` ${fold(parts.filter(Boolean).join(" | "))} `;
  const has = (item: string) => {
    const key = fold(item);
    const core = key.startsWith("hoat dong ") ? key.slice("hoat dong ".length) : key;
    return key.length > 0 && (text.includes(` ${key} `) || text.includes(` ${core} `));
  };
  const free = (pattern: RegExp) => [...(style ?? "").matchAll(pattern)]
    .flatMap((m) => m[1].split(/\s+và\s+/i))
    .flatMap((item) => item.split(/(?<!^)(?=\b(?:nhà\s+thờ|cây\s+thông|thung\s+lũng|quảng\s+trường|vườn\s+hoa|bãi\s+biển|hồ|ga|chợ|thác|đồi)\b)/iu))
    .map((s) => s.trim()).filter((s) => s.length >= 2 && s.length <= 80);
  const must = briefItems(brief, "mustHave").length ? briefItems(brief, "mustHave") : free(MUST_FREE);
  const avoid = briefItems(brief, "avoid").length ? briefItems(brief, "avoid") : free(AVOID_FREE);
  return { missing: [...new Set(must)].filter((i) => !has(i)), forbidden: [...new Set(avoid)].filter(has) };
}
