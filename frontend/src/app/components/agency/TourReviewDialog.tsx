import { useState } from "react";
import { AlertTriangle, CheckCircle2, ClipboardCheck, Info, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/app/components/ui/dialog";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { VietnameseMoneyInput } from "@/app/components/ui/VietnameseMoneyInput";
import {
  CORE_EXTRA_COSTS, EXTRA_UNIT_LABELS, SEVERITY_LABELS, UNIT_LABELS, formatVnd, issueCounts, parseGroupSizes,
  type ExtraCostInput, type ExtraCostUnit, type ReviewTab, type TourReviewResult,
} from "@/app/lib/tourReview";

export type TourReviewOptions = { groupSizes: number[]; marginPercent: number; extraCosts: ExtraCostInput[] };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  loading: boolean;
  error: string;
  result: TourReviewResult | null;
  onRun: (options: TourReviewOptions) => void;
  onGoToTab: (tab: ReviewTab) => void;
};

const severityStyle = {
  error: "border-rose-200 bg-rose-50 text-rose-900",
  warning: "border-amber-200 bg-amber-50 text-amber-900",
  info: "border-sky-200 bg-sky-50 text-sky-900",
} as const;

const SeverityIcon = ({ severity }: { severity: "error" | "warning" | "info" }) =>
  severity === "info" ? <Info className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />;

/**
 * Kết quả "Kiểm tra & tính giá": danh sách vấn đề (bấm để chuyển đến tab cần sửa), giá tạm tính theo cỡ đoàn,
 * các khoản còn thiếu (Agency nhập hoặc đánh dấu không bao gồm rồi tính lại) và lời giải thích của AI nếu có.
 */
export function TourReviewDialog({ open, onOpenChange, loading, error, result, onRun, onGoToTab }: Props) {
  const [groupText, setGroupText] = useState("");
  const [margin, setMargin] = useState(20);
  const [extras, setExtras] = useState<ExtraCostInput[]>(
    CORE_EXTRA_COSTS.map((c) => ({ key: c.key, name: c.name, unit: c.unit, amount: 0, excluded: false })),
  );
  const options = (): TourReviewOptions => ({ groupSizes: parseGroupSizes(groupText), marginPercent: margin, extraCosts: extras });
  const setExtra = (key: string, patch: Partial<ExtraCostInput>) =>
    setExtras((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const counts = result ? issueCounts(result.issues) : null;
  const estimate = result?.estimate;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto bg-white sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[#075985]">
            <ClipboardCheck className="h-5 w-5" /> Kiểm tra tour & giá tạm tính
          </DialogTitle>
          <DialogDescription>
            Hệ thống kiểm tra lịch trình, chỗ ở, bữa ăn và tính chi phí từ giá nhà cung cấp. Bạn là người chốt giá bán cuối cùng.
          </DialogDescription>
        </DialogHeader>

        {loading && !result && (
          <p className="flex items-center gap-2 py-6 text-sm text-slate-600"><Loader2 className="h-4 w-4 animate-spin" /> Đang kiểm tra tour…</p>
        )}
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}

        {result && counts && estimate && (
          <div className="space-y-6">
            {/* 1. Vấn đề */}
            <section className="space-y-2">
              <h3 className="text-sm font-bold text-slate-900">
                1. Vấn đề cần xem ({counts.error} cần sửa · {counts.warning} nên xem lại · {counts.info} gợi ý)
              </h3>
              {result.issues.length === 0 ? (
                <p className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" /> Không phát hiện vấn đề nào.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {result.issues.map((issue, index) => (
                    <li key={`${issue.code}-${index}`}>
                      <button type="button" onClick={() => onGoToTab(issue.tab)}
                        className={`flex w-full items-start gap-2 rounded-xl border p-2.5 text-left text-sm hover:opacity-90 ${severityStyle[issue.severity]}`}>
                        <SeverityIcon severity={issue.severity} />
                        <span><span className="font-semibold">{SEVERITY_LABELS[issue.severity]}:</span> {issue.message}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 2. Giá theo cỡ đoàn */}
            <section className="space-y-2">
              <h3 className="text-sm font-bold text-slate-900">
                2. {estimate.provisional ? "Giá tạm tính" : "Giá theo chi phí"} (lợi nhuận {estimate.marginPercent}%, phí sàn {estimate.feePercent}%)
              </h3>
              {estimate.provisional && (
                <p className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                  {estimate.missing.length > 0 ? `Còn ${estimate.missing.length} khoản chưa có giá. ` : ""}
                  {estimate.items.some((item) => item.source === "AI ước tính") ? "Giá vé AI ước tính cần được xác nhận. " : ""}
                  Đây là giá tạm tính, chưa phải giá chốt.
                </p>
              )}
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs text-slate-600">
                    <tr>
                      <th className="p-2">Số khách</th><th className="p-2 text-right">Tổng chi phí</th><th className="p-2 text-right">Chi phí/khách</th>
                      <th className="p-2 text-right">Giá gợi ý/khách</th><th className="p-2 text-right">Giá hiện tại</th><th className="p-2 text-right">Bạn nhận/khách</th>
                    </tr>
                  </thead>
                  <tbody>
                    {estimate.scenarios.map((s) => (
                      <tr key={s.guests} className="border-t border-slate-100">
                        <td className="p-2 font-semibold">{s.guests}</td>
                        <td className="p-2 text-right">{formatVnd(s.totalCost)}</td>
                        <td className="p-2 text-right">{formatVnd(s.costPerGuest)}</td>
                        <td className="p-2 text-right font-semibold text-[#075985]">{formatVnd(s.suggestedPricePerGuest)}</td>
                        <td className="p-2 text-right">{s.currentPricePerGuest > 0 ? formatVnd(s.currentPricePerGuest) : "Chưa nhập"}</td>
                        <td className={`p-2 text-right ${s.belowCost ? "font-semibold text-rose-700" : ""}`}>
                          {s.currentPricePerGuest > 0 ? formatVnd(s.agencyNetPerGuest) : "—"}{s.belowCost ? " (lỗ)" : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-slate-500">
                Giá gợi ý = chi phí/khách × (1 + lợi nhuận) ÷ (1 − phí sàn), làm tròn lên nghìn đồng. Đoàn càng đông, chi phí cả đoàn (xe, HDV) càng được chia cho nhiều khách.
              </p>
            </section>

            {/* 3. Chi phí đã biết */}
            <section className="space-y-2">
              <h3 className="text-sm font-bold text-slate-900">3. Chi phí đã biết (đoàn {estimate.referenceGuests} khách)</h3>
              {estimate.items.length === 0 ? <p className="text-sm text-slate-500">Chưa có khoản nào có giá.</p> : (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-left text-xs text-slate-600">
                      <tr><th className="p-2">Khoản</th><th className="p-2">Nguồn</th><th className="p-2 text-right">Số lượng</th><th className="p-2 text-right">Đơn giá</th><th className="p-2 text-right">Thành tiền</th></tr>
                    </thead>
                    <tbody>
                      {estimate.items.map((item) => (
                        <tr key={item.key} className="border-t border-slate-100 align-top">
                          <td className="p-2">
                            {item.day ? `Ngày ${item.day} · ` : ""}{item.name}
                            {item.note && <span className="block text-xs text-amber-700">{item.note}</span>}
                          </td>
                          <td className="p-2 text-xs text-slate-600">{item.source}</td>
                          <td className="p-2 text-right">{item.quantity} {UNIT_LABELS[item.unit] ?? item.unit}</td>
                          <td className="p-2 text-right">{formatVnd(item.unitCost)}</td>
                          <td className="p-2 text-right font-medium">{formatVnd(item.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {estimate.missing.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  <p className="font-semibold">Còn thiếu giá:</p>
                  <ul className="mt-1 list-disc pl-5">{estimate.missing.map((m) => <li key={m.key}>{m.name} – {m.reason}</li>)}</ul>
                </div>
              )}
              {estimate.assumptions.length > 0 && (
                <ul className="list-disc pl-5 text-xs text-slate-500">{estimate.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
              )}
            </section>

            {result.explanation && (
              <section className="rounded-xl border border-violet-200 bg-violet-50 p-3 text-sm text-violet-950">
                <p className="mb-1 flex items-center gap-1.5 font-semibold"><Sparkles className="h-4 w-4" /> Trợ lý AI giải thích</p>
                <p className="whitespace-pre-line">{result.explanation}</p>
                <p className="mt-2 text-xs text-violet-700">Phép tính lấy từ bảng ở trên; giá vé có nhãn AI ước tính cần xác nhận.</p>
              </section>
            )}
          </div>
        )}

        {/* Bổ sung chi phí và tính lại */}
        <section className="space-y-3 border-t border-slate-200 pt-4">
          <h3 className="text-sm font-bold text-slate-900">Bổ sung chi phí hoặc ghi đè giá vé tham quan</h3>
          <div className="space-y-2">
            {extras.map((row) => (
              <div key={row.key} className="grid items-center gap-2 sm:grid-cols-[150px_1fr_190px_auto]">
                <span className="text-sm font-medium text-slate-700">{row.name}{row.key === "tickets" && <small className="block font-normal text-slate-500">Nhập tổng vé/khách để thay các giá vé ước tính</small>}</span>
                <VietnameseMoneyInput value={row.amount ? String(row.amount) : ""} disabled={row.excluded} placeholder="Số tiền (đ)"
                  className="h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm disabled:bg-slate-100"
                  onValueChange={(raw) => setExtra(row.key, { amount: Math.max(0, Number(raw) || 0) })} />
                <select className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm" value={row.unit} disabled={row.excluded}
                  onChange={(e) => setExtra(row.key, { unit: e.target.value as ExtraCostUnit })}>
                  {(Object.keys(EXTRA_UNIT_LABELS) as ExtraCostUnit[]).map((u) => <option key={u} value={u}>{EXTRA_UNIT_LABELS[u]}</option>)}
                </select>
                <label className="flex items-center gap-1.5 text-xs text-slate-600">
                  <input type="checkbox" checked={row.excluded} onChange={(e) => setExtra(row.key, { excluded: e.target.checked })} />
                  Không bao gồm
                </label>
              </div>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className="font-medium text-slate-700">Thử với số khách (cách nhau bằng dấu phẩy)</span>
              <Input value={groupText} onChange={(e) => setGroupText(e.target.value)} placeholder="Để trống: số khách tối thiểu, giữa, tối đa" />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium text-slate-700">Lợi nhuận mong muốn (%)</span>
              <Input type="number" min={0} max={200} value={margin} onChange={(e) => setMargin(Math.min(200, Math.max(0, Number(e.target.value) || 0)))} />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Đóng</Button>
            <Button type="button" disabled={loading} onClick={() => onRun(options())} className="bg-[#075985] text-white hover:bg-sky-800">
              {loading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1.5 h-4 w-4" />}
              {result ? "Tính lại" : "Kiểm tra"}
            </Button>
          </div>
        </section>
      </DialogContent>
    </Dialog>
  );
}
