import type { TourConfiguration } from "@/app/services/wf02Tours";

/** Trùng với AI_TOUR_MAX_DAYS và giới hạn của máy chủ. */
const MAX_DAYS = 14;
const NUMBER_WORDS: Record<string, number> = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10 };
/** Ngoài số ngày, câu chỉ được có các từ này. Có từ khác (tên điểm, khách sạn, booking...) thì không phải lệnh đổi số ngày. */
const COMMAND_WORDS = new Set(("toi minh em ban muon can hay giup cho sua doi thay chinh lai rut gon ngan keo dai xuong con thanh sang len tu "
  + "chuyen giam tang bot them bo di lam soan tao tour lich trinh lo khung nay thoi nhe nha a voi chi").split(" "));

const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Nhận lệnh đổi số ngày của khung tour: "sửa lại đi 2 ngày", "đổi 3 ngày thành 2 ngày", "rút còn 2N1Đ", "thêm 1 ngày".
 * Câu hỏi góp ý hoặc câu nhắc tới một ngày cụ thể ("ngày 2 đổi quán khác") trả null để chuyển cho phần khác.
 */
export function daysChangeTarget(question: string, tour: Pick<TourConfiguration, "durationDays">): { days?: number; error?: string } | null {
  const text = fold(question)
    .replace(/\b(\d{1,2})\s?n\s?(\d{1,2})\s?d\b/g, "$1 ngay $2 dem")
    .replace(/\s+(?:duoc|dc) (?:khong|ko|k)$/, "");
  const count = `(\\d{1,2}|${Object.keys(NUMBER_WORDS).join("|")})`;
  const found = [...text.matchAll(new RegExp(`\\b${count} ngay(?: ${count} dem)?\\b`, "g"))];
  const value = (word: string) => NUMBER_WORDS[word] ?? Number(word);
  // Hai số ngày chỉ hợp lệ khi số đầu là số ngày hiện tại: "đổi 3 ngày thành 2 ngày".
  if (found.length === 0 || found.length > 2 || (found.length === 2 && value(found[0][1]) !== tour.durationDays)) return null;
  const rest = found.reduce((left, match) => left.replace(match[0], " "), text).split(" ").filter(Boolean);
  if (rest.some((word) => !COMMAND_WORDS.has(word))) return null;

  const target = found[found.length - 1];
  const number = value(target[1]);
  const before = text.slice(0, target.index).trim();
  const relative = found.length === 1 ? before.match(/\b(them|tang|bot|giam|bo)(?: di)?$/)?.[1] : undefined;
  const days = !relative ? number : relative === "them" || relative === "tang" ? tour.durationDays + number : tour.durationDays - number;
  if (days < 1 || days > MAX_DAYS) return { error: `Số ngày phải từ 1 đến ${MAX_DAYS}. Khung tour hiện có ${tour.durationDays} ngày.` };
  if (target[2] && !relative && value(target[2]) !== days - 1)
    return { error: `Mình soạn tour theo dạng ${days} ngày ${days - 1} đêm. Bạn nhắn "đi ${days} ngày" nếu đồng ý nhé.` };
  if (days === tour.durationDays) return { error: `Khung tour hiện đã là ${days} ngày.` };
  return { days };
}
