import { NotificationMessage } from "@/app/components/ui/NotificationMessage";
import { useEffect, useRef, useState } from "react";
import { Wallet } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/app/components/ui/dialog";
import { Button } from "@/app/components/ui/button";
import { VietnameseMoneyInput } from "@/app/components/ui/VietnameseMoneyInput";
import { toast } from "@/app/lib/notifications";
import { http } from "@/app/lib/http";
import type { BookingDto } from "@/app/services/wf05Bookings";
import type { BookingAgencyShare } from "@/app/types";

export function BookingSurchargeDialog({ open, onOpenChange, bookingId, expectedTotal, agencies, onChanged }:
  { open: boolean; onOpenChange: (open: boolean) => void; bookingId: string; expectedTotal: number; agencies:BookingAgencyShare[]; onChanged?: (booking: BookingDto) => void }) {
  const [beneficiary,setBeneficiary]=useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef("");
  // Số âm là giảm giá: áp dụng ngay, không cần khách đồng ý.
  const reducing = Number(amount) < 0;
  const amountTone = reducing ? "text-emerald-700" : "text-amber-700";
  useEffect(() => { if (open) { setAmount(""); setReason(""); setError("");setBeneficiary(agencies.length===1?agencies[0].agencyId:""); requestId.current = crypto.randomUUID(); } }, [open]);
  const save = async () => {
    if (saving) return;
    setSaving(true); setError("");
    try {
      const updated = await http<BookingDto>(`/agency/bookings/${bookingId}/surcharges`, { method: "POST",
        body: JSON.stringify({ amount: Number(amount), reason: reason.trim(), expectedTotal, requestId: requestId.current,beneficiaryAgencyId:beneficiary }) });
      onChanged?.(updated); window.dispatchEvent(new Event("booking-financial-changed")); onOpenChange(false);
      toast.success(reducing ? "Đã giảm giá booking và báo cho khách." : "Đã gửi phụ thu cho khách. Khách đồng ý thì mới tính tiền.");
    } catch (e) { setError(e instanceof Error ? e.message : "Không lưu được phụ thu."); }
    finally { setSaving(false); }
  };
  return <Dialog open={open} onOpenChange={next => !saving && onOpenChange(next)}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-[560px]">
      <DialogHeader className={`-mx-6 -mt-6 border-b px-6 py-4 transition-colors ${reducing ? "border-emerald-200 bg-emerald-50" : "border-sky-200 bg-sky-50"}`}>
        <DialogTitle className={`flex items-center gap-2 pr-8 ${reducing ? "text-emerald-800" : "text-[#075985]"}`}><Wallet className="h-5 w-5 shrink-0" />Điều chỉnh phụ thu cho booking #{bookingId}</DialogTitle>
      </DialogHeader>
      <p className={`rounded-lg border p-3 text-xs leading-relaxed ${reducing ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>{reducing
        ? "Khoản giảm được áp dụng ngay và khách nhận thông báo. Hệ thống trừ vào tiền khách chưa trả; nếu khách đã trả dư thì phần dư chuyển sang yêu cầu hoàn tiền."
        : "Giá tour đã chốt được giữ nguyên. Khách nhận thông báo và có 48 giờ để đồng ý hoặc từ chối. Khách đồng ý thì phụ thu mới được cộng vào booking và lịch thanh toán."}</p>
      <label className="space-y-1.5 text-sm font-semibold">Số tiền tăng / giảm (VNĐ) <span className="text-rose-500">*</span>
        <VietnameseMoneyInput signed value={amount} onValueChange={setAmount} placeholder="VD: 200.000 hoặc -200.000" className={`h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-semibold tabular-nums ${amountTone}`} />
        <span className="block text-xs font-normal text-slate-500">Nhập số dương để tăng, thêm dấu trừ phía trước để giảm.</span>
      </label>
      <label className="space-y-1.5 text-sm font-semibold">{reducing ? "Agency chịu khoản giảm" : "Agency nhận khoản phụ thu"} <span className="text-rose-500">*</span><select value={beneficiary} onChange={e=>setBeneficiary(e.target.value)} className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-normal"><option value="">Chọn Agency</option>{agencies.map(a=><option key={a.agencyId} value={a.agencyId}>{a.agencyName}</option>)}</select><span className="block text-xs font-normal text-slate-500">{reducing ? "Khoản này được trừ khỏi phần quyết toán của Agency đã chọn." : "Khoản này được cộng vào phần quyết toán của Agency đã chọn."}</span></label>
      <label className="space-y-1.5 text-sm font-semibold">{reducing ? "Lý do giảm giá" : "Lý do phụ thu"} <span className="text-rose-500">*</span>
        <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} maxLength={240} placeholder={reducing ? "VD: Giảm giá do đổi khách sạn thấp hơn" : "VD: Phụ thu nâng cấp phòng theo yêu cầu của khách"} className="w-full rounded-lg border border-slate-300 bg-white p-3 text-xs font-normal" />
      </label>
      {error && <NotificationMessage tone="error" message={error} />}
      <div className="flex justify-end gap-2 border-t pt-3">
        <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>Hủy bỏ</Button>
        <Button disabled={saving || !beneficiary || !Number.isSafeInteger(Number(amount)) || Number(amount) === 0 || reason.trim().length < 3} onClick={save}
          className={`text-white ${reducing ? "bg-emerald-600 hover:bg-emerald-700" : "bg-[#075985] hover:bg-[#0369a1]"}`}>{saving ? "Đang gửi…" : reducing ? "Áp dụng giảm giá" : "Gửi khách xác nhận"}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
