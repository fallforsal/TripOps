import { useEffect, useState } from "react";
import { AlertTriangle, Ban, CheckCircle2, Loader2, PlayCircle, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import { Textarea } from "@/app/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/app/components/ui/dialog";
import { toast } from "@/app/lib/notifications";
import { formatVietnamDateTime } from "@/app/services/payos";
import { formatVND } from "@/app/services/settlements";
import {
  adminLiabilities,
  adminLiability,
  completeDepositRefund,
  DEPOSIT_KIND,
  DEPOSIT_STATUS,
  enforceViolation,
  recordDeposit,
  recordRepayment,
  REPAYMENT_KIND,
  REPAYMENT_STATUS,
  runLiabilityCheck,
  setDepositRequired,
  type AgencyDepositTx,
  type AgencyLiability,
  type AgencyLiabilityRow,
  type AgencyRepayment,
} from "@/app/services/agencyLiabilities";

type Action =
  | { kind: "required" }
  | { kind: "deposit" }
  | { kind: "refund"; tx: AgencyDepositTx }
  | { kind: "repay"; repayment: AgencyRepayment }
  | { kind: "enforce"; repayment: AgencyRepayment };

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
const digits = (v: string) => Number(v.replace(/\D/g, "")) || 0;

/**
 * Admin: ký quỹ & công nợ của các Agency.
 * Ghi nhận chuyển khoản tay (nộp ký quỹ, hoàn tiền ứng, trả ký quỹ), đặt mức ký quỹ, xử lý vi phạm.
 * Xử lý vi phạm = giữ ký quỹ trừ nợ, khóa tài khoản, hủy các đơn sắp khởi hành và hoàn 100% cho khách.
 */
export function AdminLiabilityPanel() {
  const [rows, setRows] = useState<AgencyLiabilityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<AgencyLiability | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [code, setCode] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try { setRows(await adminLiabilities()); }
    catch (err) { toast.error(message(err, "Không tải được danh sách ký quỹ.")); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const open = async (agencyId: string) => {
    try { setSelected(await adminLiability(agencyId)); }
    catch (err) { toast.error(message(err, "Không tải được chi tiết.")); }
  };

  const start = (a: Action) => {
    setCode("");
    setNote("");
    setAmount(a.kind === "required" && selected ? String(selected.depositRequired)
      : a.kind === "deposit" && selected ? String(selected.depositShortfall || "") : "");
    setAction(a);
  };

  const check = async () => {
    setBusy(true);
    try {
      const r = await runLiabilityCheck();
      toast.success(`Đã quét: ${r.expired} yêu cầu hết hạn, ${r.reminded} nhắc hạn, ${r.overdue} quá hạn, ${r.abandonFlagged} bỏ tour, ${r.enforced} đã xử lý.`);
      if (r.errors.length) toast.error(r.errors.join(" "));
      await load();
      if (selected) await open(selected.agencyId);
    } catch (err) {
      toast.error(message(err, "Không quét được."));
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!action || !selected) return;
    setBusy(true);
    try {
      let next: AgencyLiability;
      switch (action.kind) {
        case "required":
          next = await setDepositRequired(selected.agencyId, digits(amount));
          toast.success("Đã cập nhật mức ký quỹ.");
          break;
        case "deposit":
          next = await recordDeposit(selected.agencyId, code.trim(), digits(amount) || undefined, note);
          toast.success("Đã ghi nhận tiền ký quỹ.");
          break;
        case "refund":
          next = await completeDepositRefund(action.tx.id, code.trim(), note);
          toast.success("Đã ghi nhận trả ký quỹ cho Agency.");
          break;
        case "repay":
          next = await recordRepayment(action.repayment.id, code.trim(), note);
          toast.success("Đã ghi nhận Agency hoàn tiền ứng.");
          break;
        case "enforce":
          next = await enforceViolation(action.repayment.id, note.trim());
          toast.success("Đã xử lý vi phạm: giữ ký quỹ, khóa tài khoản và hủy các đơn sắp khởi hành.");
          break;
      }
      setSelected(next);
      setAction(null);
      await load();
    } catch (err) {
      toast.error(message(err, "Thao tác không thành công."));
    } finally {
      setBusy(false);
    }
  };

  const needCode = action && action.kind !== "required" && action.kind !== "enforce";
  const canSubmit = action && (
    action.kind === "required" ? amount.trim() !== "" :
      action.kind === "enforce" ? note.trim().length >= 5 :
        code.trim().length > 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">

        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Tải lại
          </Button>
          <Button variant="outline" size="sm" onClick={() => void check()} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />} Quét hạn ngay
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-gray-100 bg-white p-4 shadow-2xs">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-100 text-left text-xs text-gray-500">
              <th className="py-2 pr-3">Agency</th>
              <th className="py-2 pr-3">Ký quỹ</th>
              <th className="py-2 pr-3">Công nợ</th>
              <th className="py-2 pr-3">Cần chú ý</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={5} className="py-6 text-center text-xs text-gray-400">{loading ? "Đang tải…" : "Chưa có Agency."}</td></tr>
            )}
            {rows.map((r) => (
              <tr key={r.agencyId} className={`border-b border-gray-50 ${selected?.agencyId === r.agencyId ? "bg-sky-50/50" : ""}`}>
                <td className="py-2.5 pr-3">
                  <p className="font-semibold text-gray-900">{r.agencyName}</p>
                  <p className="text-xs text-gray-500">{r.email}{r.accountStatus === "Banned" && <span className="ml-1 font-semibold text-rose-700">· đã khóa</span>}</p>
                </td>
                <td className="py-2.5 pr-3 whitespace-nowrap">
                  <span className={r.depositOk ? "text-emerald-700" : "font-semibold text-amber-700"}>{formatVND(r.depositBalance)}</span>
                  <span className="text-xs text-gray-400"> / {formatVND(r.depositRequired)}</span>
                </td>
                <td className={`py-2.5 pr-3 whitespace-nowrap ${r.debt > 0 ? "font-semibold text-rose-700" : "text-gray-500"}`}>{formatVND(r.debt)}</td>
                <td className="py-2.5 pr-3">
                  <div className="flex flex-wrap gap-1 text-[11px] font-semibold">
                    {r.abandonRisks > 0 && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-rose-800">{r.abandonRisks} bỏ tour</span>}
                    {r.overdueRepayments > 0 && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-700">{r.overdueRepayments} quá hạn</span>}
                    {r.pendingRepayments > 0 && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">{r.pendingRepayments} chờ hoàn</span>}
                    {r.pendingRefund > 0 && <span className="rounded-full bg-sky-50 px-2 py-0.5 text-sky-800">Xin rút {formatVND(r.pendingRefund)}</span>}
                    {!r.depositOk && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700">Thiếu ký quỹ</span>}
                  </div>
                </td>
                <td className="py-2.5 text-right">
                  <Button size="sm" variant="outline" onClick={() => void open(r.agencyId)}>Chi tiết</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selected && (
        <div className="space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-2xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-base font-bold text-gray-900"><ShieldCheck className="h-5 w-5 text-[#075985]" /> {selected.agencyName}</h3>
              <p className="text-xs text-gray-500">
                Ký quỹ {formatVND(selected.depositBalance)} / {formatVND(selected.depositRequired)} · công nợ {formatVND(selected.debt)}
                {selected.accountStatus === "Banned" && <span className="ml-1 font-semibold text-rose-700">· đã khóa{selected.banReason ? `: ${selected.banReason}` : ""}</span>}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => start({ kind: "required" })}>Đặt mức ký quỹ</Button>
              <Button size="sm" onClick={() => start({ kind: "deposit" })} className="bg-[#075985] text-white hover:bg-[#0C4A6E]">Ghi nhận nộp ký quỹ</Button>
            </div>
          </div>

          <div>
            <h4 className="mb-2 text-sm font-semibold text-gray-800">Khoản hoàn tiền ứng</h4>
            {selected.repayments.length === 0 ? <p className="text-xs text-gray-400">Không có.</p> : (
              <div className="space-y-2">
                {selected.repayments.map((r) => {
                  const open = r.status === "pending" || r.status === "overdue";
                  const enforceable = r.status === "overdue" || r.abandonRisk;
                  return (
                    <div key={r.id} className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border p-3 text-sm ${enforceable ? "border-rose-300 bg-rose-50/40" : "border-gray-100"}`}>
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${REPAYMENT_STATUS[r.status].tone}`}>{REPAYMENT_STATUS[r.status].label}</span>
                          {r.abandonRisk && <span className="flex items-center gap-1 text-[11px] font-bold text-rose-700"><AlertTriangle className="h-3.5 w-3.5" /> Nguy cơ bỏ tour</span>}
                          <span className="text-xs text-gray-600">{REPAYMENT_KIND[r.kind]} · {r.bookingCode ?? `#${r.bookingId}`}</span>
                        </div>
                        <p className="text-gray-800">{r.tourName}{r.startDate ? ` · khởi hành ${new Date(r.startDate).toLocaleDateString("vi-VN")}` : ""}</p>
                        <p className="text-xs text-gray-600">{formatVND(r.amount)} · hạn {formatVietnamDateTime(r.dueAt)}{r.paidAt ? ` · trả ${formatVietnamDateTime(r.paidAt)}` : ""}</p>
                        {r.cancelReason && <p className="text-xs text-gray-500">Lý do: {r.cancelReason}</p>}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {open && <Button size="sm" variant="outline" onClick={() => start({ kind: "repay", repayment: r })}><CheckCircle2 className="h-4 w-4" /> Ghi nhận đã hoàn</Button>}
                        {enforceable && (
                          <Button size="sm" variant="outline" className="border-rose-300 text-rose-700 hover:bg-rose-50" onClick={() => start({ kind: "enforce", repayment: r })}>
                            <Ban className="h-4 w-4" /> Xử lý vi phạm
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <h4 className="mb-2 text-sm font-semibold text-gray-800">Giao dịch ký quỹ</h4>
            {selected.deposits.length === 0 ? <p className="text-xs text-gray-400">Chưa có.</p> : (
              <div className="divide-y divide-gray-100 text-sm">
                {selected.deposits.map((d) => (
                  <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="text-gray-700">
                      {DEPOSIT_KIND[d.kind]} · {d.method} · {formatVietnamDateTime(d.completedAt ?? d.createdAt)}
                      {d.bankReferenceCode ? ` · mã ${d.bankReferenceCode}` : ""}{d.note ? ` · ${d.note}` : ""}
                    </span>
                    <span className="flex items-center gap-2">
                      <b className="text-gray-900">{d.kind === "topup" ? "+" : "−"}{formatVND(d.amount)}</b>
                      <span className="text-xs text-gray-500">{DEPOSIT_STATUS[d.status]}</span>
                      {d.kind === "refund" && d.status === "pending" && (
                        <Button size="sm" variant="outline" onClick={() => start({ kind: "refund", tx: d })}>Ghi nhận đã trả</Button>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <Dialog open={Boolean(action)} onOpenChange={(o) => !o && !busy && setAction(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {action?.kind === "required" && "Đặt mức ký quỹ"}
              {action?.kind === "deposit" && "Ghi nhận Agency nộp ký quỹ"}
              {action?.kind === "refund" && "Ghi nhận đã trả ký quỹ"}
              {action?.kind === "repay" && "Ghi nhận Agency hoàn tiền ứng"}
              {action?.kind === "enforce" && "Xử lý vi phạm"}
            </DialogTitle>
            <DialogDescription>
              {action?.kind === "required" && "Agency có số dư thấp hơn mức này sẽ bị ẩn tour và không nhận yêu cầu mới."}
              {action?.kind === "deposit" && "Chỉ ghi nhận khi tiền đã vào tài khoản TripOps."}
              {action?.kind === "refund" && `Chuyển ${formatVND(action.tx.amount)} vào tài khoản nhận tiền của Agency rồi nhập mã giao dịch.`}
              {action?.kind === "repay" && `Agency chuyển ${formatVND(action.repayment.amount)} cho booking ${action.repayment.bookingCode ?? action.repayment.bookingId}.`}
              {action?.kind === "enforce" &&
                "Giữ ký quỹ để trừ nợ, khóa tài khoản Agency, hủy các đơn chưa khởi hành và hoàn 100% cho khách. Tour đang diễn ra vẫn tiếp tục, quyết toán sẽ trừ nợ còn lại. Không hoàn tác được."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {(action?.kind === "required" || action?.kind === "deposit") && (
              <div className="space-y-1">
                <Label>Số tiền (đ)</Label>
                <Input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))} />
                {amount && <p className="text-xs text-gray-500">{formatVND(digits(amount))}</p>}
              </div>
            )}
            {needCode && (
              <div className="space-y-1">
                <Label>Mã giao dịch ngân hàng</Label>
                <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="VD: FT2612xxxxx" />
              </div>
            )}
            {action && action.kind !== "required" && (
              <div className="space-y-1">
                <Label>{action.kind === "enforce" ? "Lý do (gửi cho Agency)" : "Ghi chú"}</Label>
                <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAction(null)} disabled={busy}>Đóng</Button>
            <Button
              onClick={() => void submit()}
              disabled={!canSubmit || busy}
              className={action?.kind === "enforce" ? "bg-rose-600 text-white hover:bg-rose-700" : "bg-[#075985] text-white hover:bg-[#0C4A6E]"}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {action?.kind === "enforce" ? "Xử lý vi phạm" : "Lưu"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
