// Khách sửa lộ trình AI bằng lời trên trang "Thiết kế tour với AI".
// (Đổi A thành B dùng attractionChangeTarget trong aiDraftAttractionEdit.)
import type { TourConfiguration } from "../services/wf02Tours.ts";
import type { AiAttractionOption } from "../services/aiTourDraft.ts";

export type PlanEditIntent =
  | { kind: "remove"; name: string }
  | { kind: "add"; name: string; day?: number }
  | { kind: "stars"; stars: number }
  | { kind: "days"; days: number }
  | { kind: "budget"; budget: number }
  | { kind: "redo" }
  | { kind: "unknown" };

const fold = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, "d")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const tidy = (value: string) => value.trim().replace(/[.!?,;:]+$/u, "").replace(/\s+(đi|nhé|nha|giúp mình|giúp tôi|cho tôi)$/iu, "").trim();

// Chữ cái có dấu đứng đầu phần vần ("ằng", "ành", "ơi"...).
const VOWEL_WITH_MARK = "àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ";
const SPLIT_SYLLABLE = new RegExp(`(^|\\s)([bcdđghklmnpqrstvx]{1,3})\\s+([${VOWEL_WITH_MARK}][^\\s]*)`, "giu");

/**
 * Sửa lỗi bộ gõ tách đôi một tiếng: "b ằng" → "bằng", "th ành" → "thành", "nh à thờ" → "nhà thờ".
 * Chỉ nối khi phía trước là cụm phụ âm đứng riêng (tiếng Việt không có từ nào chỉ gồm phụ âm).
 */
export function fixSplitSyllables(text: string): string {
  return text.replace(SPLIT_SYLLABLE, (_all, lead: string, consonant: string, rest: string) => `${lead}${consonant}${rest}`);
}

/** Tên địa điểm khách gõ toàn chữ thường → viết hoa mỗi chữ ("công viên bạch đằng" → "Công Viên Bạch Đằng"). */
export function placeCase(name: string): string {
  const trimmed = name.trim();
  if (trimmed !== trimmed.toLocaleLowerCase("vi-VN")) return trimmed.replace(/^./u, (c) => c.toLocaleUpperCase("vi-VN"));
  return trimmed.replace(/(^|\s)(\p{L})/gu, (_all, space: string, c: string) => space + c.toLocaleUpperCase("vi-VN"));
}

// "một địa điểm khác", "điểm khác", "chỗ khác", "nơi tham quan khác"...
const SOMEWHERE_ELSE = String.raw`(?:một|1)?\s*(?:địa\s*điểm|điểm|chỗ|nơi)(?:\s+(?:tham quan|đi|chơi))?\s+khác`;
const DAY_SUFFIX = /\s+(?:vào|ở|trong|của)?\s*ngày\s+(\d+)\s*$/iu;
const SWAP_TO_ELSE = new RegExp(String.raw`(?:thay|đổi)\s+(?:(?:điểm|địa\s*điểm)\s+)?(?:tham quan\s+)?(.+?)\s+(?:bằng|sang|thành|qua)\s+${SOMEWHERE_ELSE}`, "iu");
const DONT_WANT_ELSE = new RegExp(String.raw`không\s+(?:muốn|thích)\s+(?:đi\s+)?(?:tham quan\s+)?(.+?)\s*[,.;]?\s*(?:mà\s+|hãy\s+|thì\s+|nên\s+|bạn\s+)*(?:đổi|thay|chọn)\s+(?:sang\s+|bằng\s+|qua\s+|thành\s+)?${SOMEWHERE_ELSE}`, "iu");

/**
 * Khách muốn đổi một điểm sang "điểm khác" mà không nói điểm nào:
 * "đổi Bàu Trắng thành một địa điểm khác", "tôi không muốn đi Bàu Trắng vào ngày 2, hãy đổi địa điểm khác".
 */
export function swapToSomewhereElse(text: string): { name: string; day?: number } | null {
  const m = text.match(SWAP_TO_ELSE) ?? text.match(DONT_WANT_ELSE);
  if (!m) return null;
  let name = m[1].trim().replace(/[,.;:!?]+$/u, "").trim();
  const day = name.match(DAY_SUFFIX);
  if (day) name = name.slice(0, day.index).trim();
  return name.length >= 2 ? { name, day: day ? Number(day[1]) : undefined } : null;
}

type NamedPlan = { timelines: { activities: { name: string }[] }[] };

/**
 * Điểm khách đã bỏ hoặc đã đổi đi trong phiên chỉnh sửa: có ở một bản trước nhưng không còn ở bản hiện tại.
 * AI chọn "điểm khác" không được chọn lại những điểm này (khách gõ đích danh thì vẫn đổi được).
 */
export function droppedAttractions(history: NamedPlan[]): string[] {
  const current = history[history.length - 1];
  if (!current) return [];
  const key = (name: string) => name.trim().toLocaleLowerCase("vi-VN");
  const kept = new Set(current.timelines.flatMap((d) => d.activities.map((a) => key(a.name))));
  const dropped = new Map<string, string>();
  for (const plan of history.slice(0, -1))
    for (const name of plan.timelines.flatMap((d) => d.activities.map((a) => a.name)))
      if (!kept.has(key(name)) && !dropped.has(key(name))) dropped.set(key(name), name.trim());
  return [...dropped.values()];
}

const vnd = (value: number) => `${Math.round(value).toLocaleString("vi-VN")}đ`;

/**
 * Cảnh báo khi giá dự kiến vượt ngân sách khách đưa ra. lowest = phương án vừa tạo đã hạ hết mức (khách sạn 2 sao,
 * ăn tiết kiệm, bỏ điểm vé đắt) mà vẫn vượt; sau khi khách tự đổi điểm thì chỉ báo vượt.
 * affordableDays = số ngày máy chủ đã tính là ngân sách thật sự đủ; không có thì chỉ gợi ý tăng ngân sách.
 * minDays = số ngày tối thiểu nên đi vì quãng đường xa: không gợi ý ngắn hơn mức này.
 */
export function budgetWarning(total: number, budget: number, days: number, lowest: boolean, affordableDays?: number | null, minDays = 1): string | null {
  if (!(budget > 0) || total <= budget) return null;
  const over = `Lưu ý: giá dự kiến ${vnd(total)}/khách đang vượt ngân sách ${vnd(budget)}/khách (vượt ${vnd(total - budget)}).`;
  if (!lowest) return `${over} Bạn có thể bỏ bớt điểm có vé, giảm hạng khách sạn, bớt ngày hoặc tăng ngân sách.`;
  const fitDays = affordableDays && affordableDays < days && affordableDays >= minDays ? affordableDays : null;
  const raise = Math.ceil(total / 100000) / 10;
  return `${over} Đi ${days} ngày thì đây đã là mức thấp nhất (khách sạn 2 sao, bữa ăn tiết kiệm). ` +
    (fitDays
      ? `Với ngân sách này chỉ đủ đi ${fitDays} ngày (nhắn "đi ${fitDays} ngày"), hoặc tăng ngân sách (nhắn "ngân sách ${raise.toLocaleString("vi-VN")} triệu").`
      : `Bạn có thể tăng ngân sách (nhắn "ngân sách ${raise.toLocaleString("vi-VN")} triệu").`);
}

export function planEditIntent(text: string, plan: TourConfiguration): PlanEditIntent {
  const t = text.trim();
  if (/(lên|tạo|làm)\s+(lại|lộ trình khác|phương án khác)|lộ trình khác|phương án khác/iu.test(t)) return { kind: "redo" };
  const stars = t.match(/([2-5])\s*(sao|\*)/iu);
  if (stars) return { kind: "stars", stars: Number(stars[1]) };
  // "3 triệu", "1,8tr", "500k", "800 nghìn", "2.500.000đ". Không ghi đơn vị: dưới 100 hiểu là triệu, 100–999 hiểu là nghìn.
  const budget = t.match(/(?:ngân sách|budget)[^\d]*(\d+(?:[.,]\d+)*)\s*(?:(triệu|tr|k|nghìn|ngàn)(?!\p{L}))?/iu) ?? t.match(/(\d+(?:[.,]\d+)?)\s*(triệu|tr)\b/iu);
  if (budget) {
    const n = Number(budget[1].replace(/[.,](?=\d{3}(?!\d))/g, "").replace(",", "."));
    const unit = budget[2]?.toLowerCase();
    const value = unit === "triệu" || unit === "tr" ? n * 1_000_000 : unit ? n * 1000 : n < 100 ? n * 1_000_000 : n < 1000 ? n * 1000 : n;
    // Mức quá thấp vẫn nhận là đổi ngân sách để máy chủ báo rõ mức cần có.
    if (value >= 1000) return { kind: "budget", budget: Math.round(value) };
  }
  const more = t.match(/^(thêm|bớt)\s*(một|1)?\s*ngày/iu);
  if (more) return { kind: "days", days: Math.max(1, Math.min(14, plan.durationDays + (more[1].toLowerCase() === "thêm" ? 1 : -1))) };
  const add = t.match(/^(?:thêm|bổ sung|cho thêm)\s+(?:điểm\s+|địa điểm\s+)?(.+?)(?:\s+(?:vào|ở|trong)\s+ngày\s*(\d{1,2}))?$/iu);
  if (add && !/^\d+\s*ngày/iu.test(add[1])) {
    const name = tidy(add[1]);
    if (name.length >= 2) return { kind: "add", name: placeCase(name), day: add[2] ? Number(add[2]) : undefined };
  }
  const days = t.match(/(\d{1,2})\s*ngày/iu);
  if (days) return { kind: "days", days: Math.max(1, Math.min(14, Number(days[1]))) };
  const remove = t.match(/^(?:bỏ|xoá|xóa|bớt|không đi|không muốn đi)\s+(?:điểm\s+|chỗ\s+)?(.+)$/iu);
  if (remove) return { kind: "remove", name: tidy(remove[1]) };
  return { kind: "unknown" };
}

export function applyRemoval(plan: TourConfiguration, name: string): { plan: TourConfiguration; removed: string } | { error: string } {
  const needle = fold(name);
  const hits = plan.timelines.flatMap((d) => d.activities.map((a) => ({ day: d.dayNumber, name: a.name })))
    .filter((a) => needle.length >= 3 && (fold(a.name).includes(needle) || needle.includes(fold(a.name))));
  if (hits.length === 0) return { error: `Mình không thấy "${name}" trong lộ trình. Bạn ghi đúng tên điểm đang có nhé.` };
  if (hits.length > 1) return { error: `"${name}" có ở nhiều chỗ (${hits.map((h) => `ngày ${h.day}`).join(", ")}). Bạn ghi rõ tên đầy đủ giúp mình.` };
  return {
    removed: hits[0].name,
    plan: { ...plan, timelines: plan.timelines.map((d) => d.dayNumber !== hits[0].day ? d
      : { ...d, activities: d.activities.filter((a) => a.name !== hits[0].name).map((a, i) => ({ ...a, orderIndex: i })) }) },
  };
}

/** Thêm điểm tham quan: vào ngày khách chỉ định, không thì vào ngày (trừ ngày về) đang ít điểm nhất. */
export function addAttraction(plan: TourConfiguration, option: AiAttractionOption, day?: number): { plan: TourConfiguration; day: number } | { error: string } {
  const wanted = fold(option.name);
  const existing = plan.timelines.flatMap((d) => d.activities.map((a) => ({ day: d.dayNumber, name: a.name }))).find((a) => fold(a.name).includes(wanted));
  if (existing) return { error: `${option.name} đã có trong lộ trình ngày ${existing.day} ("${existing.name}").` };
  if (day && !plan.timelines.some((d) => d.dayNumber === day)) return { error: `Lộ trình chỉ có ${plan.timelines.length} ngày.` };
  const candidates = plan.timelines.length > 1 ? plan.timelines.filter((d) => d.dayNumber < plan.timelines.length) : plan.timelines;
  const target = day ?? [...candidates].sort((a, b) => a.activities.length - b.activities.length || a.dayNumber - b.dayNumber)[0]?.dayNumber ?? 1;
  return {
    day: target,
    plan: { ...plan, timelines: plan.timelines.map((d) => d.dayNumber !== target ? d : {
      ...d, activities: [...d.activities, {
        name: `Tham quan ${option.name}`, description: option.description, estimatedTime: null, orderIndex: d.activities.length,
        ticketPriceKind: option.ticketPriceKind,
        ticketPricePerPerson: option.ticketPriceKind === "estimated" ? option.ticketPricePerPerson : null,
        ticketPriceSource: option.ticketPriceKind === "estimated" ? "AI ước tính" : null,
      }],
    }) },
  };
}

/** Điểm khách ghi "phải có A, B" trong yêu cầu thêm mà lộ trình AI chưa có. */
export function missingMustHaves(extra: string, plan: TourConfiguration): string[] {
  const match = extra.match(/(?:phải có|cần có|bắt buộc có|muốn đi|có đi)\s+([^.;\n]+)/iu);
  if (!match) return [];
  const names = match[1].split(/,|\s+và\s+/u).map((x) => tidy(x)).filter((x) => x.length >= 3 && x.length <= 60);
  const text = fold(plan.timelines.flatMap((d) => [d.title, ...d.activities.map((a) => a.name)]).join(" "));
  return names.filter((n) => !text.includes(fold(n)));
}
