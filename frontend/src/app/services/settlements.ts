import { http } from "@/app/lib/http";

/** Trạng thái một khoản quyết toán (một Agency trong một booking). */
export type SettlementStatus = "Unpaid" | "Ready" | "Processing" | "Paid" | "Failed" | "OnHold";

export interface SettlementDto {
  id: number;
  bookingId: number;
  bookingCode: string;
  tourName?: string | null;
  startDate: string;
  agencyId: string;
  agencyName: string;
  isHost: boolean;
  bookingStatus: string;
  paymentStatus?: string | null;
  bookingTotal: number;
  /** Tiền khách đã trả (trừ phần đã hoàn). */
  customerPaid: number;
  /** Phần tiền thuộc Agency này. */
  grossAmount: number;
  feePercent: number;
  platformFee: number;
  /** Agency nhận = grossAmount − platformFee (hoặc số đã chuyển thực tế). */
  netPayout: number;
  status: SettlementStatus;
  tourCompletedAt?: string | null;
  autoPayoutAt?: string | null;
  payoutMethod?: "PAYOS" | "MANUAL" | null;
  payoutReference?: string | null;
  payoutAttempts: number;
  transferredAt?: string | null;
  bankReferenceCode?: string | null;
  payoutNote?: string | null;
  settledBy?: string | null;
  bankName?: string | null;
  bankBin?: string | null;
  accountNumber?: string | null;
  accountHolder?: string | null;
  openComplaints: number;
  hasOpenRefund: boolean;
  /** Lý do chưa chuyển được kể cả thủ công. */
  payoutBlockers: string[];
  /** Lý do chưa chuyển TỰ ĐỘNG (rỗng = lượt quét kế tiếp sẽ chuyển). */
  autoBlockers: string[];
  /** true = khoản từ phí hủy của đơn đã hủy (grossAmount là phần phí hủy của Agency này). */
  fromCancellation?: boolean;
  /** Tổng phí hủy thực giữ lại của cả đơn (đã thu − đã hoàn cho khách). */
  cancellationFeeRetained?: number;
  /** Số đã ứng trước khởi hành (đã trừ khỏi netPayout). */
  advancePaid?: number;
  /** Công nợ (tiền ứng của tour Agency tự hủy) trừ vào khoản này. */
  debtDeduction?: number;
}

/** Một lần TripOps ứng trước cho Agency. stage 1 = lên 20%, 2 = lên 40%. */
export interface AdvanceDto {
  id: number;
  stage: number;
  amount: number;
  status: "Processing" | "Paid" | "Failed";
  method: "PAYOS" | "MANUAL";
  reference: string;
  transferredAt?: string | null;
  bankReferenceCode?: string | null;
  note?: string | null;
  createdAt: string;
}

/**
 * Tình trạng ứng trước của một Agency trong một booking: 20% sau 72 giờ, lên 40% khi phí hủy đạt 40%,
 * tính trên phần Agency được nhận (đã trừ phí sàn) và không vượt quá phí hủy lúc đó.
 */
export interface AdvancePlanDto {
  bookingAgencyId: number;
  bookingId: number;
  bookingCode: string;
  tourName?: string | null;
  startDate: string;
  agencyId: string;
  agencyName: string;
  isHost: boolean;
  bookingStatus: string;
  shareAmount: number;
  feePercent: number;
  netShare: number;
  customerPaid: number;
  cancellationFeePercent: number;
  targetPercent: number;
  targetAmount: number;
  advanced: number;
  due: number;
  nextAt?: string | null;
  blockers: string[];
  autoBlockers: string[];
  advances: AdvanceDto[];
  bankName?: string | null;
  accountNumber?: string | null;
  accountHolder?: string | null;
  agencyDebt: number;
  /** Khởi hành dưới 15 ngày kể từ lúc khách trả tiền: ứng ngay, không chờ 72 giờ. */
  urgent?: boolean;
}

export interface SettlementRunResult {
  configured: boolean;
  started: number;
  synced: number;
  waiting: number;
  errors: string[];
}

export interface AgencyPayoutAccountDto {
  bankName?: string | null;
  bankBin?: string | null;
  accountNumber?: string | null;
  accountHolder?: string | null;
  updatedAt?: string | null;
  configured: boolean;
}

const json = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

// ------------------------------------------------------------ Admin

/**
 * Tour liên minh: mỗi Agency chỉ được chia một phần tiền khách trả (grossAmount < customerPaid).
 * Trả về % phần chia để UI ghi "Phần chia 45% · khách trả 70.400đ"; tour 1 Agency trả null.
 */
export function settlementSharePercent(s: Pick<SettlementDto, "grossAmount" | "customerPaid">): number | null {
  if (!(s.customerPaid > 0) || Math.round(s.grossAmount) >= Math.round(s.customerPaid)) return null;
  return Math.round((s.grossAmount * 100) / s.customerPaid);
}

export { settlementAmountNote } from "@/app/lib/settlementNote";

export const listSettlements = (status?: SettlementStatus) =>
  http<SettlementDto[]>(`/admin/settlements${status ? `?status=${status}` : ""}`);

/** Chuyển ngay qua chi hộ payOS (tiền thật). amount bỏ trống = đúng số Agency được nhận. */
export const payoutSettlement = (id: number, amount?: number | null, note?: string | null) =>
  http<SettlementDto>(`/admin/settlements/${id}/payout`, json({ amount: amount ?? null, note: note || null }));

export const syncSettlement = (id: number) =>
  http<SettlementDto>(`/admin/settlements/${id}/payout/sync`, { method: "POST" });

/** Admin đã tự chuyển khoản: ghi nhận mã giao dịch ngân hàng. */
export const recordManualSettlement = (id: number, transactionCode: string, amount?: number | null, note?: string | null) =>
  http<SettlementDto>(`/admin/settlements/${id}/manual`, json({ transactionCode, amount: amount ?? null, note: note || null }));

export const holdSettlement = (id: number, reason: string) =>
  http<SettlementDto>(`/admin/settlements/${id}/hold`, json({ reason }));

export const releaseSettlement = (id: number) =>
  http<SettlementDto>(`/admin/settlements/${id}/release`, { method: "POST" });

// ------------------------------------------------------------ Ứng trước cho Agency

export const listAdvancePlans = () => http<AdvancePlanDto[]>(`/admin/settlements/advances`);
export const listMyAdvances = () => http<AdvancePlanDto[]>(`/agency/advances`);

/** Ứng ngay số còn được ứng qua chi hộ payOS (tiền thật). */
export const payoutAdvance = (bookingAgencyId: number) =>
  http<AdvancePlanDto>(`/admin/settlements/advances/${bookingAgencyId}/payout`, { method: "POST" });

/** Admin đã tự chuyển khoản số còn được ứng: ghi nhận mã giao dịch. */
export const recordManualAdvance = (bookingAgencyId: number, transactionCode: string, note?: string | null) =>
  http<AdvancePlanDto>(`/admin/settlements/advances/${bookingAgencyId}/manual`, json({ transactionCode, note: note || null }));

export const syncAdvance = (advanceId: number) =>
  http<AdvancePlanDto>(`/admin/settlements/advances/payouts/${advanceId}/sync`, { method: "POST" });

/** Chạy lượt chuyển tự động ngay (cùng điều kiện với tác vụ chạy ngầm). */
export const runSettlements = () => http<SettlementRunResult>(`/admin/settlements/run`, { method: "POST" });

// ------------------------------------------------------------ Admin: STK sàn + phí sàn

export interface PlatformBankAccountDto {
  bankName?: string | null;
  bankCode?: string | null;
  accountNumber?: string | null;
  accountHolder?: string | null;
  branch?: string | null;
  notes?: string | null;
  /** Phí sàn (%) áp dụng cho tour hoàn thành từ bây giờ. */
  commissionPercent: number;
  updatedAt?: string | null;
  configured: boolean;
}

export const getPlatformBankAccount = () => http<PlatformBankAccountDto>(`/admin/platform-bank-account`);

export const savePlatformBankAccount = (input: {
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  branch?: string;
  notes?: string;
  commissionPercent: number;
}) => http<PlatformBankAccountDto>(`/admin/platform-bank-account`, { method: "PUT", body: JSON.stringify(input) });

/** Phí sàn đang áp dụng và lịch đổi sắp tới (mức mới hiệu lực sau 3 ngày kể từ lúc Admin lưu). */
export interface PlatformFeeDto {
  commissionPercent: number;
  upcomingPercent?: number | null;
  upcomingFrom?: string | null;
}

/** Phí sàn (%) chốt cho đơn khi Agency duyệt. Đổi ở trang Quyết toán Agency. */
export const getPlatformFee = () => http<PlatformFeeDto>(`/admin/platform-fee`);

export const savePlatformFee = (commissionPercent: number) =>
  http<PlatformFeeDto>(`/admin/platform-fee`, {
    method: "PUT",
    body: JSON.stringify({ commissionPercent }),
  });

// ------------------------------------------------------------ Agency

export const getAgencyPayoutAccount = () => http<AgencyPayoutAccountDto>(`/agency/payout-account`);

export const saveAgencyPayoutAccount = (bankName: string, accountNumber: string, accountHolder: string) =>
  http<AgencyPayoutAccountDto>(`/agency/payout-account`, {
    method: "PUT",
    body: JSON.stringify({ bankName, accountNumber, accountHolder }),
  });

export const listAgencySettlements = () => http<SettlementDto[]>(`/agency/settlements`);

/** Phí sàn hiện hành (Agency xem): áp dụng cho đơn được duyệt từ bây giờ; đơn đã duyệt giữ mức phí lúc duyệt. */
export const getAgencyPlatformFee = () => http<PlatformFeeDto>(`/agency/platform-fee`);

// ------------------------------------------------------------ hiển thị

export const SETTLEMENT_STATUS_LABEL: Record<SettlementStatus, string> = {
  Unpaid: "Tour chưa xong",
  Ready: "Chờ chuyển",
  Processing: "Đang chuyển",
  Paid: "Đã chuyển",
  Failed: "Chuyển lỗi",
  OnHold: "Tạm giữ",
};

export const SETTLEMENT_STATUS_STYLE: Record<SettlementStatus, string> = {
  Unpaid: "bg-gray-100 text-gray-700 border-gray-200",
  Ready: "bg-amber-50 text-amber-800 border-amber-200",
  Processing: "bg-sky-50 text-sky-800 border-sky-200",
  Paid: "bg-emerald-50 text-emerald-800 border-emerald-200",
  Failed: "bg-rose-50 text-rose-800 border-rose-200",
  OnHold: "bg-violet-50 text-violet-800 border-violet-200",
};

export const formatVND = (n: number | null | undefined) => `${Math.round(n ?? 0).toLocaleString("vi-VN")}đ`;
