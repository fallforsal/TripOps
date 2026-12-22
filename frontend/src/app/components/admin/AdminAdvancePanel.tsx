import { useCallback, useEffect, useMemo, useState } from "react";
import { Landmark, Loader2, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import { Textarea } from "@/app/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/app/components/ui/dialog";
import { formatVietnamDateTime } from "@/app/services/payos";
import { ListPager } from "@/app/components/common/ListPager";
import { SettlementStat } from "@/app/components/admin/SettlementStat";
import { pageSlice } from "@/app/lib/pagination";
import { ADVANCE_TONE_CLASS, advanceLines, advanceStatus, maxAdvance } from "@/app/lib/advanceStatus";
import {
  formatVND,
  listAdvancePlans,
  payoutAdvance,
  recordManualAdvance,
  syncAdvance,
  type AdvancePlanDto,
} from "@/app/services/settlements";

type Mode = "manual" | "payout";
type Filter = "due" | "advanced" | "waiting" | "all";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Tất cả" },
  { id: "due", label: "Cần ứng" },
  { id: "waiting", label: "Chưa tới mức" },
  { id: "advanced", label: "Đã ứng" },
];

const isDue = (p: AdvancePlanDto) => (p.due > 0 && p.blockers.length === 0) || p.advances.some((a) => a.status === "Processing");
const groupOf = (p: AdvancePlanDto): Exclude<Filter, "all"> => (isDue(p) ? "due" : p.advanced > 0 ? "advanced" : "waiting");

const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

/** Phần "Ứng trước cho Agency": 20% sau 72 giờ, lên 40% khi phí hủy đạt 40%; quyết toán cuối trừ phần đã ứng. */
export function AdminAdvancePanel({ onChanged }: { onChanged?: () => void }) {
  const [plans, setPlans] = useState<AdvancePlanDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [action, setAction] = useState<{ mode: Mode; plan: AdvancePlanDto } | null>(null);
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [syncingId, setSyncingId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setPlans(await listAdvancePlans());
    } catch (err) {
      toast.error(errorText(err, "Không tải được danh sách ứng trước."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return plans.filter(
      (p) =>
        (filter === "all" || groupOf(p) === filter) &&
        (!q || [p.bookingCode, p.tourName, p.agencyName].some((v) => v?.toLowerCase().includes(q))),
    );
  }, [plans, filter, search]);
  const rows = pageSlice(visible, page);
  const stats = useMemo(() => {
    const paid = plans.flatMap((p) => p.advances.filter((a) => a.status === "Paid"));
    return {
      dueAmount: plans.reduce((sum, p) => sum + (p.blockers.length === 0 ? p.due : 0), 0),
      processing: plans.filter((p) => p.advances.some((a) => a.status === "Processing")).length,
      paidAmount: paid.reduce((sum, a) => sum + a.amount, 0),
    };
  }, [plans]);
  const choose = (next: Filter) => {
    setFilter(next);
    setPage(1);
  };

  const open = (mode: Mode, plan: AdvancePlanDto) => {
    setAction({ mode, plan });
    setCode("");
    setNote("");
  };

  const submit = async () => {
    if (!action) return;
    setSubmitting(true);
    try {
      if (action.mode === "manual") await recordManualAdvance(action.plan.bookingAgencyId, code.trim(), note.trim());
      else await payoutAdvance(action.plan.bookingAgencyId);
      toast.success(`Đã ${action.mode === "manual" ? "ghi nhận" : "tạo lệnh"} ứng ${formatVND(action.plan.due)} cho ${action.plan.agencyName}.`);
      setAction(null);
      onChanged?.();
    } catch (err) {
      toast.error(errorText(err, "Không ứng được tiền."));
    } finally {
      setSubmitting(false);
      await load();
    }
  };

  const sync = async (advanceId: number) => {
    setSyncingId(advanceId);
    try {
      await syncAdvance(advanceId);
      await load();
    } catch (err) {
      toast.error(errorText(err, "Không kiểm tra được lệnh ứng."));
    } finally {
      setSyncingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <SettlementStat label="Cần ứng" value={formatVND(stats.dueAmount)} tone="text-amber-600" />
        <SettlementStat label="Đang chuyển" value={String(stats.processing)} tone="text-sky-700" />
        <SettlementStat label="Đã ứng cho Agency" value={formatVND(stats.paidAmount)} tone="text-emerald-700" />
      </div>

    <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => {
            const count = f.id === "all" ? plans.length : plans.filter((p) => groupOf(p) === f.id).length;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => choose(f.id)}
                className={`h-8 px-3 rounded-lg text-xs font-semibold border ${filter === f.id ? "bg-[#075985] text-white border-[#075985]" : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"}`}
              >
                {f.label} ({count})
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Tìm mã booking, tour, Agency..."
            className="h-9 text-xs md:w-64"
          />
          <Button variant="outline" onClick={() => void load()} className="h-9 gap-1.5 text-xs">
            <RefreshCw className="w-3.5 h-3.5" /> Tải lại
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="py-8 flex justify-center text-gray-400">
          <Loader2 className="w-5 h-5 animate-spin" />
        </div>
      ) : visible.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-500">
          {filter === "due" ? "Chưa có đơn nào tới mức ứng tiền." : "Không có đơn nào trong mục này."}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 border-b border-gray-100">
                <th className="py-2 pr-3 font-semibold">Booking · Agency</th>
                <th className="py-2 pr-3 font-semibold">Khởi hành</th>
                <th className="py-2 pr-3 font-semibold text-right">Được ứng (40%)</th>
                <th className="py-2 pr-3 font-semibold">Tình trạng</th>
                <th className="py-2 pr-3 font-semibold text-right">Đã ứng</th>
                <th className="py-2 pr-3 font-semibold text-right">Còn được ứng</th>
                <th className="py-2 font-semibold text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const processing = p.advances.find((a) => a.status === "Processing");
                return (
                  <tr key={p.bookingAgencyId} className="border-b border-gray-50 align-top">
                    <td className="py-3 pr-3">
                      <p className="flex items-center gap-1.5 font-semibold text-gray-900">
                        {p.urgent && (
                          <span
                            className="rounded-full border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-rose-700"
                            title="Khởi hành dưới 15 ngày kể từ lúc khách thanh toán: không có thời gian hủy miễn phí, ứng ngay được."
                          >
                            Gấp
                          </span>
                        )}
                        {p.bookingCode}
                      </p>
                      <p className="text-xs text-gray-500">{p.tourName}</p>
                      <p className="text-xs text-gray-700">
                        {p.agencyName}
                        {!p.isHost && <span className="ml-1 text-[11px] text-gray-400">(đối tác)</span>}
                      </p>
                    </td>
                    <td className="py-3 pr-3 text-xs text-gray-700 whitespace-nowrap">
                      {new Date(p.startDate).toLocaleDateString("vi-VN")}
                    </td>
                    <td className="py-3 pr-3 text-right">
                      <p className="font-semibold text-gray-900">{formatVND(maxAdvance(p.netShare))}</p>
                    </td>
                    <td className="py-3 pr-3 text-xs">
                      {(() => {
                        const status = advanceStatus(p, formatVietnamDateTime);
                        return <p className={ADVANCE_TONE_CLASS[status.tone]}>{status.text}</p>;
                      })()}
                    </td>
                    <td className="py-3 pr-3 text-right">
                      <p className="font-semibold text-gray-900">{formatVND(p.advanced)}</p>
                      {advanceLines(p.advances, formatVND).map((line) => (
                        <p key={line.key} title={line.title} className={`text-[11px] ${line.failed ? "text-rose-500" : "text-gray-400"}`}>
                          {line.text}
                        </p>
                      ))}
                    </td>
                    <td className="py-3 pr-3 text-right font-bold text-[#075985]">{formatVND(p.due)}</td>
                    <td className="py-3 text-right">
                      <div className="flex flex-col items-end gap-1.5">
                        {processing ? (
                          <Button
                            variant="outline"
                            onClick={() => void sync(processing.id)}
                            disabled={syncingId === processing.id}
                            className="h-8 text-xs gap-1.5"
                          >
                            {syncingId === processing.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                            Kiểm tra lệnh
                          </Button>
                        ) : (
                          <>
                            <Button
                              onClick={() => open("payout", p)}
                              disabled={p.due <= 0 || p.blockers.length > 0}
                              className="h-8 w-48 justify-center text-xs gap-1.5 bg-[#075985] hover:bg-[#0C4A6E] text-white"
                            >
                              <Send className="w-3.5 h-3.5" /> Chuyển khoản tự động
                            </Button>
                            <Button
                              variant="outline"
                              onClick={() => open("manual", p)}
                              disabled={p.due <= 0 || p.blockers.length > 0}
                              className="h-8 w-48 justify-center text-xs gap-1.5"
                            >
                              <Landmark className="w-3.5 h-3.5" /> Ghi nhận đã chuyển tay
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ListPager page={page} total={visible.length} onPage={setPage} />
    </div>

      <Dialog open={!!action} onOpenChange={(value) => !value && setAction(null)}>
        <DialogContent className="max-w-md">
          {action && (
            <>
              <DialogHeader>
                <DialogTitle>{action.mode === "manual" ? "Ghi nhận đã chuyển tiền ứng" : "Chuyển khoản tự động tiền ứng"}</DialogTitle>
                <DialogDescription>
                  {action.plan.bookingCode} · {action.plan.agencyName}: ứng <strong>{formatVND(action.plan.due)}</strong>.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 text-sm">
                <p className="text-gray-600">
                  Tài khoản nhận: {action.plan.bankName || "chưa nhập"} · {action.plan.accountNumber || "—"} ·{" "}
                  {action.plan.accountHolder || "—"}
                </p>
                {action.mode === "manual" ? (
                  <>
                    <div className="space-y-1">
                      <Label htmlFor="advance-code" className="text-xs font-semibold">Mã giao dịch ngân hàng</Label>
                      <Input id="advance-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="VD FT26347000123" />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="advance-note" className="text-xs font-semibold">Ghi chú (không bắt buộc)</Label>
                      <Textarea id="advance-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} />
                    </div>
                  </>
                ) : (
                  <p className="text-amber-700">Chi hộ payOS là chuyển tiền thật vào tài khoản trên.</p>
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setAction(null)} disabled={submitting}>
                  Hủy
                </Button>
                <Button
                  onClick={() => void submit()}
                  disabled={submitting || (action.mode === "manual" && code.trim().length < 3)}
                  className="bg-[#075985] hover:bg-[#0C4A6E] text-white gap-1.5"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  Xác nhận
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
