import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, RefreshCw, ShieldCheck, Undo2, Wallet } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { toast } from "@/app/lib/notifications";
import { confirmAction, requestText } from "@/app/lib/notificationDialogs";
import { formatVietnamDateTime } from "@/app/services/payos";
import { formatVND } from "@/app/services/settlements";
import {
  DEPOSIT_KIND,
  DEPOSIT_STATUS,
  myLiabilities,
  REPAYMENT_KIND,
  REPAYMENT_STATUS,
  requestDepositRefund,
  startDepositCheckout,
  startRepaymentCheckout,
  syncDeposit,
  syncRepayment,
  withdrawCancellation,
  type AgencyLiability,
  type AgencyRepayment,
} from "@/app/services/agencyLiabilities";

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

/**
 * Ký quỹ & công nợ của Agency:
 *  - ký quỹ phải duy trì (Admin đặt): chưa đủ thì tour không mở bán, không nhận yêu cầu mới;
 *  - khoản phải hoàn tiền đã ứng (khách hủy: 7 ngày; Agency xin hủy tour: 48 giờ);
 *  - rút ký quỹ khi ngừng hoạt động.
 */
export function AgencyLiabilityPanel() {
  const [data, setData] = useState<AgencyLiability | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try { setData(await myLiabilities()); }
    catch (err) { toast.error(message(err, "Không tải được ký quỹ & công nợ.")); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const run = async (key: string, action: () => Promise<AgencyLiability | void>, ok?: string) => {
    setBusy(key);
    try {
      const next = await action();
      if (next) setData(next);
      if (ok) toast.success(ok);
    } catch (err) {
      toast.error(message(err, "Thao tác không thành công."));
    } finally {
      setBusy(null);
    }
  };

  const openCheckout = (url: string) => window.open(url, "_blank", "noopener,noreferrer");

  const payDeposit = () => run("deposit", async () => {
    const link = await startDepositCheckout();
    openCheckout(link.checkoutUrl);
    toast.info(`Đã mở trang thanh toán payOS ${formatVND(link.amount)}. Trả xong bấm "Kiểm tra thanh toán".`);
    return await myLiabilities();
  });

  const repay = (r: AgencyRepayment) => run(`repay-${r.id}`, async () => {
    const link = await startRepaymentCheckout(r.id);
    openCheckout(link.checkoutUrl);
    toast.info(`Đã mở trang thanh toán payOS ${formatVND(link.amount)}. Trả xong bấm "Kiểm tra thanh toán".`);
    return await myLiabilities();
  });

  const withdraw = async (r: AgencyRepayment) => {
    const ok = await confirmAction(`Rút yêu cầu hủy booking ${r.bookingCode ?? `#${r.bookingId}`} và xác nhận bạn vẫn tổ chức tour?`,
      { title: "Xác nhận tổ chức tour", confirmLabel: "Vẫn tổ chức tour", tone: "info" });
    if (ok) await run(`withdraw-${r.id}`, () => withdrawCancellation(r.id), "Đã rút yêu cầu hủy. Bạn vẫn tổ chức tour này.");
  };

  const askRefund = async () => {
    const note = await requestText("Ghi chú cho Admin (không bắt buộc), ví dụ lý do ngừng hoạt động:", "",
      { title: "Yêu cầu rút ký quỹ", confirmLabel: "Gửi yêu cầu", tone: "warning" });
    if (note === null) return;
    await run("refund", () => requestDepositRefund(note), "Đã gửi yêu cầu rút ký quỹ. Admin sẽ chuyển trả vào tài khoản nhận tiền của bạn.");
  };

  if (loading && !data) return <div className="flex items-center gap-2 p-6 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Đang tải…</div>;
  if (!data) return null;

  const open = data.repayments.filter((r) => r.status === "pending" || r.status === "overdue" || r.status === "expired");
  const history = data.repayments.filter((r) => !open.includes(r));
  const pendingTopup = data.deposits.find((d) => d.kind === "topup" && d.status === "pending" && d.method === "PAYOS");

  return (
    <div className="space-y-5">
      {/* Ký quỹ */}
      <section className={`rounded-2xl border bg-white p-5 shadow-2xs ${data.depositOk ? "border-slate-200" : "border-amber-300"}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900"><ShieldCheck className="h-5 w-5 text-[#075985]" /> Ký quỹ</h2>

          </div>
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Tải lại
          </Button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <Stat label="Mức phải duy trì" value={formatVND(data.depositRequired)} />
          <Stat label="Số dư hiện có" value={formatVND(data.depositBalance)} tone={data.depositOk ? "text-emerald-700" : "text-amber-700"} />
          <Stat label="Công nợ" value={formatVND(data.debt)} tone={data.debt > 0 ? "text-rose-700" : "text-slate-900"} />
        </div>
        {!data.depositOk && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
            <p className="flex items-start gap-2 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              Còn thiếu <b className="mx-1">{formatVND(data.depositShortfall)}</b> ký quỹ: tour đang tạm ẩn khỏi trang khách.
            </p>
            <div className="flex gap-2">
              {pendingTopup && (
                <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => run(`sync-d-${pendingTopup.id}`, () => syncDeposit(pendingTopup.id))}>
                  {busy === `sync-d-${pendingTopup.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Kiểm tra thanh toán
                </Button>
              )}
              <Button size="sm" disabled={busy !== null} onClick={() => void payDeposit()} className="bg-[#075985] text-white hover:bg-[#0C4A6E]">
                {busy === "deposit" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wallet className="h-4 w-4" />} Nộp {formatVND(data.depositShortfall)} qua payOS
              </Button>
            </div>
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <p className="text-xs text-slate-500">
            {data.canRequestRefund
              ? "Bạn có thể yêu cầu rút ký quỹ khi ngừng hoạt động trên TripOps."
              : data.refundBlockers.length > 0 ? `Chưa rút ký quỹ được: ${data.refundBlockers.join(" ")}` : ""}
          </p>
          <Button variant="outline" size="sm" disabled={!data.canRequestRefund || busy !== null} onClick={() => void askRefund()}>
            {busy === "refund" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />} Yêu cầu rút ký quỹ
          </Button>
        </div>
      </section>

      {/* Khoản phải hoàn */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <h2 className="text-base font-bold text-slate-900">Khoản phải hoàn tiền đã ứng</h2>

        {open.length === 0 ? (
          <p className="mt-4 flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800"><CheckCircle2 className="h-4 w-4" /> Không có khoản nào cần hoàn.</p>
        ) : (
          <div className="mt-4 space-y-3">
            {open.map((r) => (
              <div key={r.id} className={`rounded-xl border p-4 ${r.status === "overdue" || r.abandonRisk ? "border-rose-300 bg-rose-50/40" : "border-amber-200 bg-amber-50/30"}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${REPAYMENT_STATUS[r.status].tone}`}>{REPAYMENT_STATUS[r.status].label}</span>
                      <span className="text-xs font-semibold text-slate-600">{REPAYMENT_KIND[r.kind]}</span>
                      <span className="text-xs text-slate-400">{r.bookingCode ?? `#${r.bookingId}`}</span>
                    </div>
                    <p className="font-semibold text-slate-900">{r.tourName ?? "Tour"}{r.startDate ? ` · khởi hành ${new Date(r.startDate).toLocaleDateString("vi-VN")}` : ""}</p>
                    <p className="text-slate-700">Cần hoàn <b>{formatVND(r.amount)}</b> · hạn {formatVietnamDateTime(r.dueAt)}</p>
                    {r.cancelReason && <p className="text-xs text-slate-500">Lý do xin hủy: {r.cancelReason}</p>}
                    {r.status === "expired" && (
                      <p className="text-xs font-semibold text-rose-700">
                        Yêu cầu hủy đã hết hiệu lực. Bạn vẫn phải tổ chức tour: bấm "Vẫn tổ chức tour" để xác nhận, nếu không sẽ bị xử lý vi phạm.
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {r.kind === "agency_cancel" && (r.status === "pending" || r.status === "expired") && (
                      <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void withdraw(r)}>
                        {busy === `withdraw-${r.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
                        {r.status === "expired" ? "Vẫn tổ chức tour" : "Rút yêu cầu hủy"}
                      </Button>
                    )}
                    {(r.status === "pending" || r.status === "overdue") && (
                      <>
                        {r.checkoutUrl && (
                          <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => run(`sync-r-${r.id}`, () => syncRepayment(r.id))}>
                            {busy === `sync-r-${r.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Kiểm tra thanh toán
                          </Button>
                        )}
                        <Button size="sm" disabled={busy !== null} onClick={() => void repay(r)} className="bg-[#075985] text-white hover:bg-[#0C4A6E]">
                          {busy === `repay-${r.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />} Hoàn {formatVND(r.amount)} qua payOS
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Lịch sử */}
      {(history.length > 0 || data.deposits.length > 0) && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <h2 className="text-base font-bold text-slate-900">Lịch sử</h2>
          <div className="mt-3 divide-y divide-slate-100 text-sm">
            {data.deposits.map((d) => (
              <div key={`d${d.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-slate-700">{DEPOSIT_KIND[d.kind]} · {formatVietnamDateTime(d.completedAt ?? d.createdAt)}{d.note ? ` · ${d.note}` : ""}</span>
                <span className="font-semibold text-slate-900">{d.kind === "topup" ? "+" : "−"}{formatVND(d.amount)} <span className="text-xs font-normal text-slate-500">({DEPOSIT_STATUS[d.status]})</span></span>
              </div>
            ))}
            {history.map((r) => (
              <div key={`r${r.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-slate-700">{REPAYMENT_KIND[r.kind]} · {r.bookingCode ?? `#${r.bookingId}`}</span>
                <span className="flex items-center gap-2 font-semibold text-slate-900">{formatVND(r.amount)}
                  <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${REPAYMENT_STATUS[r.status].tone}`}>{REPAYMENT_STATUS[r.status].label}</span>
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function Stat({ label, value, tone = "text-slate-900" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
      <span className="block text-xs text-slate-500">{label}</span>
      <b className={`mt-0.5 block text-lg ${tone}`}>{value}</b>
    </div>
  );
}
