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

/** Một lần ứng (đủ trường để hiện lịch sử). */
type AdvanceAttempt = { id: number; stage: number; amount: number; status: "Processing" | "Paid" | "Failed"; note?: string | null; createdAt: string };
export type AdvanceLine = { key: string; text: string; failed: boolean; title?: string };

/**
 * Lịch sử ứng gọn cho bảng Admin: lần chuyển xong / đang chuyển hiện từng dòng; các lần lỗi cùng đợt gộp thành một dòng
 * "lỗi N lần" (lý do lần gần nhất xem khi rê chuột), và ẩn hẳn khi đợt đó sau đó đã chuyển được.
 */
export function advanceLines(advances: AdvanceAttempt[], formatMoney: (value: number) => string): AdvanceLine[] {
  const label = (stage: number) => (stage === 2 ? "Lên 40%" : "20%");
  const lines: AdvanceLine[] = [];
  const stages = [...new Set(advances.map((a) => a.stage))].sort((a, b) => a - b);
  for (const stage of stages) {
    const items = advances.filter((a) => a.stage === stage);
    for (const a of items.filter((x) => x.status !== "Failed"))
      lines.push({ key: String(a.id), failed: false, text: `${label(stage)}: ${formatMoney(a.amount)} · ${a.status === "Paid" ? "đã chuyển" : "đang chuyển"}` });
    const failed = items.filter((x) => x.status === "Failed").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (failed.length === 0 || items.some((x) => x.status === "Paid")) continue;
    const last = failed[0];
    lines.push({
      key: `failed-${stage}`,
      failed: true,
      text: `${label(stage)}: ${formatMoney(last.amount)} · lỗi${failed.length > 1 ? ` ${failed.length} lần` : ""}`,
      title: last.note ? `Lần gần nhất: ${last.note}` : undefined,
    });
  }
  return lines;
}
