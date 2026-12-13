/** Số tiền tối đa được ứng (40% phần Agency được nhận sau phí sàn). */
export const maxAdvance = (netShare: number) => Math.round((netShare * 40) / 100);

/** Các trường của một dòng ứng trước cần để viết trạng thái. */
type AdvanceLike = {
  bookingStatus: string;
  targetPercent: number;
  advanced: number;
  due: number;
  blockers: string[];
  agencyDebt: number;
  nextAt?: string | null;
  advances: { status: string }[];
};

export type AdvanceTone = "due" | "done" | "wait" | "stop";

/**
 * Một dòng trạng thái ứng trước dễ hiểu (thay cho mức %, phí hủy và các lý do kỹ thuật).
 * VD "Được ứng 40%", "Đã ứng 20% · lên 40% từ 12/12/2026", "Đã ứng đủ 40%", "Chưa tới mức ứng".
 */
export function advanceStatus(p: AdvanceLike, formatDate: (iso: string) => string): { text: string; tone: AdvanceTone } {
  if (p.advances.some((a) => a.status === "Processing")) return { text: "Đang chuyển tiền ứng", tone: "wait" };
  if (p.bookingStatus === "Cancelled" || p.bookingStatus === "Rejected") return { text: "Đơn đã hủy", tone: "stop" };
  if (p.bookingStatus === "InProgress" || p.bookingStatus === "Completed")
    return { text: "Đã khởi hành · quyết toán sau tour", tone: "stop" };
  if (p.agencyDebt > 0 && p.due <= 0) return { text: "Agency đang có công nợ", tone: "stop" };
  if (p.due > 0 && p.blockers.length === 0) return { text: `Được ứng ${p.targetPercent}%`, tone: "due" };
  if (p.advanced > 0 && p.targetPercent >= 40) return { text: "Đã ứng đủ 40%", tone: "done" };
  if (p.advanced > 0)
    return { text: `Đã ứng 20%${p.nextAt ? ` · lên 40% từ ${formatDate(p.nextAt)}` : ""}`, tone: "done" };
  return { text: `Chưa tới mức ứng${p.nextAt ? ` · từ ${formatDate(p.nextAt)}` : ""}`, tone: "wait" };
}

export const ADVANCE_TONE_CLASS: Record<AdvanceTone, string> = {
  due: "text-[#075985] font-semibold",
  done: "text-emerald-700 font-semibold",
  wait: "text-gray-500",
  stop: "text-gray-500",
};
