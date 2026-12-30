import { http } from "@/app/lib/http";

/** Ký quỹ, khoản hoàn tiền ứng và công nợ của Agency. Thu qua payOS là tiền thật. */
export interface AgencyDepositTx {
  id: number;
  kind: "topup" | "seize" | "refund";
  amount: number;
  status: "pending" | "paid" | "cancelled" | "expired";
  method: "PAYOS" | "MANUAL" | "SYSTEM";
  checkoutUrl?: string | null;
  expiresAt?: string | null;
  bankReferenceCode?: string | null;
  note?: string | null;
  createdAt: string;
  completedAt?: string | null;
}

export interface AgencyRepayment {
  id: number;
  bookingId: number;
  bookingCode?: string | null;
  tourName?: string | null;
  startDate?: string | null;
  agencyId: string;
  agencyName?: string | null;
  kind: "customer_cancel" | "agency_cancel";
  amount: number;
  status: "pending" | "paid" | "expired" | "withdrawn" | "overdue" | "defaulted";
  dueAt: string;
  cancelReason?: string | null;
  checkoutUrl?: string | null;
  linkExpiresAt?: string | null;
  paidAt?: string | null;
  paidMethod?: string | null;
  bankReferenceCode?: string | null;
  note?: string | null;
  createdAt: string;
  /** Agency xin hủy, hết hạn mà không hoàn tiền ứng, không xác nhận tổ chức, tour sắp khởi hành. */
  abandonRisk: boolean;
}

export interface AgencyLiability {
  agencyId: string;
  agencyName: string;
  email?: string | null;
  accountStatus: "Active" | "Inactive" | "Banned";
  banReason?: string | null;
  depositRequired: number;
  depositBalance: number;
  depositShortfall: number;
  depositOk: boolean;
  debt: number;
  deposits: AgencyDepositTx[];
  repayments: AgencyRepayment[];
  canRequestRefund: boolean;
  refundBlockers: string[];
  autoEnforceEnabled: boolean;
}

export interface AgencyLiabilityRow {
  agencyId: string;
  agencyName: string;
  email?: string | null;
  accountStatus: string;
  depositRequired: number;
  depositBalance: number;
  depositOk: boolean;
  debt: number;
  pendingRepayments: number;
  overdueRepayments: number;
  abandonRisks: number;
  pendingRefund: number;
}

export interface AgencyCheckout {
  checkoutUrl: string;
  amount: number;
  expiresAt: string;
  reused: boolean;
}

export interface AgencyLiabilityRun {
  expired: number;
  reminded: number;
  overdue: number;
  abandonFlagged: number;
  enforced: number;
  errors: string[];
}

const post = (body?: unknown): RequestInit => ({ method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

// Agency
export const myLiabilities = () => http<AgencyLiability>("/agency/liabilities");
export const startDepositCheckout = (amount?: number) => http<AgencyCheckout>("/agency/liabilities/deposit/checkout", post({ amount: amount ?? null }));
export const syncDeposit = (id: number) => http<AgencyLiability>(`/agency/liabilities/deposit/${id}/sync`, post());
export const requestDepositRefund = (note?: string) => http<AgencyLiability>("/agency/liabilities/deposit/refund-request", post({ note: note || null }));
export const startRepaymentCheckout = (id: number) => http<AgencyCheckout>(`/agency/liabilities/repayments/${id}/checkout`, post());
export const syncRepayment = (id: number) => http<AgencyLiability>(`/agency/liabilities/repayments/${id}/sync`, post());
export const withdrawCancellation = (id: number) => http<AgencyLiability>(`/agency/liabilities/repayments/${id}/withdraw`, post());

// Admin
export const adminLiabilities = () => http<AgencyLiabilityRow[]>("/admin/agency-liabilities");
export const adminLiability = (agencyId: string) => http<AgencyLiability>(`/admin/agency-liabilities/${encodeURIComponent(agencyId)}`);
export const setDepositRequired = (agencyId: string, amount: number) =>
  http<AgencyLiability>(`/admin/agency-liabilities/${encodeURIComponent(agencyId)}/deposit-required`, { method: "PUT", body: JSON.stringify({ amount }) });
export const recordDeposit = (agencyId: string, transactionCode: string, amount?: number, note?: string) =>
  http<AgencyLiability>(`/admin/agency-liabilities/${encodeURIComponent(agencyId)}/deposits`, post({ transactionCode, amount: amount ?? null, note: note || null }));
export const completeDepositRefund = (id: number, transactionCode: string, note?: string) =>
  http<AgencyLiability>(`/admin/agency-liabilities/deposits/${id}/refund-complete`, post({ transactionCode, note: note || null }));
export const recordRepayment = (id: number, transactionCode: string, note?: string) =>
  http<AgencyLiability>(`/admin/agency-liabilities/repayments/${id}/manual`, post({ transactionCode, note: note || null }));
export const enforceViolation = (id: number, reason: string) =>
  http<AgencyLiability>(`/admin/agency-liabilities/repayments/${id}/enforce`, post({ reason }));
export const runLiabilityCheck = () => http<AgencyLiabilityRun>("/admin/agency-liabilities/run", post());

export const REPAYMENT_STATUS: Record<AgencyRepayment["status"], { label: string; tone: string }> = {
  pending: { label: "Chờ hoàn", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  overdue: { label: "Quá hạn", tone: "bg-rose-50 text-rose-700 border-rose-200" },
  paid: { label: "Đã hoàn", tone: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  expired: { label: "Yêu cầu hủy hết hiệu lực", tone: "bg-slate-100 text-slate-600 border-slate-200" },
  withdrawn: { label: "Đã rút yêu cầu", tone: "bg-slate-100 text-slate-500 border-slate-200" },
  defaulted: { label: "Đã xử lý vi phạm", tone: "bg-rose-100 text-rose-800 border-rose-300" },
};

export const REPAYMENT_KIND: Record<AgencyRepayment["kind"], string> = {
  customer_cancel: "Khách hủy đơn",
  agency_cancel: "Agency xin hủy tour",
};

export const DEPOSIT_KIND: Record<AgencyDepositTx["kind"], string> = {
  topup: "Nộp ký quỹ",
  seize: "TripOps giữ ký quỹ",
  refund: "Rút ký quỹ",
};

export const DEPOSIT_STATUS: Record<AgencyDepositTx["status"], string> = {
  pending: "Đang chờ",
  paid: "Hoàn tất",
  cancelled: "Đã hủy",
  expired: "Hết hạn",
};
