import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  XCircle,
  AlertTriangle,
  CreditCard,
  Building2,
  User as UserIcon,
  Calendar,
  CheckCircle2,
  Clock,
  ArrowRight,
  ShieldAlert,
  Info,
  Banknote,
  Send,
  X,
} from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import { Textarea } from "@/app/components/ui/textarea";
import { Booking, RefundReasonType } from "@/app/types";
import { getCancellationQuote, type CancellationQuoteDto } from "@/app/services/wf05Bookings";
import { BankCombobox } from "@/app/components/common/BankCombobox";
import { AccountHolderInput } from "@/app/components/common/AccountHolderInput";
import { finalHolderName, toAccountNumber, toHolderName } from "@/app/lib/bankAccountText";
import { loadSavedBankAccount } from "@/app/services/profileBankAccount";

interface CancelTourModalProps {
  bookingId: string;
  booking?: Booking;
  tourName?: string;
  onCancel: () => void;
  onConfirm?: (reason: string) => void;
  onImmediateCancel?: (bookingId: string, reason: string) => void;
  onSubmitRefundRequest?: (data: {
    bookingId: string;
    bookingCode?: string;
    tourId?: string;
    tourName: string;
    tourStartDate?: string;
    requestedBy: string;
    customerName: string;
    customerEmail: string;
    customerPhone?: string;
    reason: RefundReasonType;
    reasonDetail: string;
    originalPaidAmount: number;
    approvedRefundAmount: number;
    refundFee: number;
    refundPercentage: number;
    refundBankName: string;
    refundAccountNumber: string;
    refundAccountHolder: string;
  }) => void | boolean | Promise<boolean | void>;
}

// Ngân hàng chi hộ tự động được (khớp mã BIN ở máy chủ); "Khác" thì Admin chuyển khoản tay.

const REASON_OPTIONS: { value: RefundReasonType; label: string; desc: string }[] = [
  {
    value: "CUSTOMER_REQUEST",
    label: "Kế hoạch cá nhân thay đổi",
    desc: "Bận việc đột xuất, sức khỏe hoặc gia đình thay đổi lịch trình",
  },
  {
    value: "WEATHER_FORCE_MAJEURE",
    label: "Thời tiết xấu / Bất khả kháng",
    desc: "Bão, thiên tai, cấm tàu xe hoặc khuyến cáo hạn chế di chuyển",
  },
  {
    value: "SERVICE_QUALITY",
    label: "Không đồng ý điều chỉnh dịch vụ",
    desc: "Thay đổi khách sạn, lịch trình hoặc hướng dẫn viên",
  },
  {
    value: "OTHER",
    label: "Lý do khác",
    desc: "Lý do riêng biệt cần Ban Quản trị xem xét",
  },
];

const CANCELLATION_TIERS: { label: string; fee: string; match: (q: CancellationQuoteDto) => boolean }[] = [
  { label: "Trong 72 giờ sau khi thanh toán và còn ít nhất 15 ngày", fee: "0%", match: (q) => q.coolingOff },
  { label: "Còn từ 30 ngày trở lên", fee: "20%", match: (q) => !q.coolingOff && q.daysBeforeDeparture >= 30 },
  { label: "Còn 15–29 ngày", fee: "40%", match: (q) => !q.coolingOff && q.daysBeforeDeparture >= 15 && q.daysBeforeDeparture < 30 },
  { label: "Còn 8–14 ngày", fee: "60%", match: (q) => q.daysBeforeDeparture >= 8 && q.daysBeforeDeparture < 15 },
  { label: "Còn 3–7 ngày", fee: "80%", match: (q) => q.daysBeforeDeparture >= 3 && q.daysBeforeDeparture < 8 },
  { label: "Còn 1–2 ngày", fee: "100%", match: (q) => q.daysBeforeDeparture >= 1 && q.daysBeforeDeparture < 3 },
  { label: "Ngày khởi hành hoặc tour đã bắt đầu", fee: "100%", match: (q) => q.daysBeforeDeparture <= 0 },
];

const QUICK_UNPAID_REASONS = [
  "Thay đổi kế hoạch cá nhân",
  "Tìm được tour khác phù hợp hơn",
  "Chưa sắp xếp được thời gian nghỉ phép",
  "Chờ thảo luận thêm với người thân / bạn bè",
  "Thời gian khởi hành không còn phù hợp",
];

function formatVND(n: number) {
  return n.toLocaleString("vi-VN") + "đ";
}

export function CancelTourModal({
  bookingId,
  booking,
  tourName = "Tour du lịch",
  onCancel,
  onConfirm,
  onImmediateCancel,
  onSubmitRefundRequest,
}: CancelTourModalProps) {
  // Đơn chưa có tiền (chưa duyệt hoặc chưa thanh toán): hủy liền, không mất phí, không cần Admin duyệt.
  // Đơn đã có tiền: gửi yêu cầu hủy; phí và số hoàn do máy chủ tính theo chính sách chung, đơn chỉ hủy khi Admin duyệt.
  const hasPaidMoney = (booking?.paidAmount ?? 0) > 0;
  const canCancelImmediately = !hasPaidMoney;

  // State cho hủy ngay (Unpaid)
  const [unpaidReason, setUnpaidReason] = useState("");
  const [unpaidError, setUnpaidError] = useState("");

  // State cho yêu cầu hoàn tiền (Paid)
  const [refundReasonType, setRefundReasonType] = useState<RefundReasonType>("CUSTOMER_REQUEST");
  const [reasonDetail, setReasonDetail] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountHolder, setAccountHolder] = useState(
    toHolderName(booking?.contactName || booking?.userName || "")
  );
  const [usingSavedAccount, setUsingSavedAccount] = useState(false);

  // Tự điền tài khoản đã lưu trong hồ sơ (nhập ở hồ sơ hoặc lần hoàn tiền trước).
  useEffect(() => {
    if (!hasPaidMoney) return;
    let active = true;
    loadSavedBankAccount().then((saved) => {
      if (!active || !saved) return;
      setBankName(saved.bankName ?? "");
      setAccountNumber(saved.accountNumber ?? "");
      setAccountHolder(saved.accountHolder ?? "");
      setUsingSavedAccount(true);
    });
    return () => {
      active = false;
    };
  }, [hasPaidMoney]);
  const [paidErrors, setPaidErrors] = useState<{ [key: string]: string }>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Báo giá hủy do máy chủ tính tại thời điểm này (không tự tính ở trình duyệt).
  const [quote, setQuote] = useState<CancellationQuoteDto | null>(null);
  const [quoteError, setQuoteError] = useState("");
  useEffect(() => {
    if (!hasPaidMoney) return;
    let active = true;
    getCancellationQuote(Number(bookingId))
      .then((result) => {
        if (active) setQuote(result);
      })
      .catch((err) => {
        if (active) setQuoteError(err instanceof Error ? err.message : "Không tải được phí hủy từ máy chủ.");
      });
    return () => {
      active = false;
    };
  }, [bookingId, hasPaidMoney]);

  const daysRemaining = quote?.daysBeforeDeparture ?? 0;
  const activePolicyRowIndex = quote?.policy && !quote.coolingOff
    ? daysRemaining <= 0
      ? quote.policy.rows.length - 1
      : quote.policy.rows.findIndex((row) => {
          const minimumDays = row.range.match(/\d+/)?.[0];
          return minimumDays !== undefined && daysRemaining >= Number(minimumDays);
        })
    : -1;
  const actualPaidAmount = quote?.paidAmount ?? booking?.paidAmount ?? 0;
  const refundFee = quote?.fee ?? 0;
  const approvedRefundAmount = quote?.refundAmount ?? 0;
  const refundPercentage = actualPaidAmount > 0 ? Math.round((approvedRefundAmount * 100) / actualPaidAmount) : 0;
  const needsBankAccount = approvedRefundAmount > 0;
  const departureDateStr = booking?.tourStartDate || "";

  // Xử lý HỦY LIỀN (Chưa thanh toán)
  const handleImmediateSubmit = () => {
    if (!unpaidReason.trim()) {
      setUnpaidError("Vui lòng chọn hoặc nhập lý do hủy tour.");
      return;
    }

    if (onImmediateCancel) {
      onImmediateCancel(bookingId, unpaidReason.trim());
    } else if (onConfirm) {
      onConfirm(unpaidReason.trim());
    }
  };

  // Xử lý NỘP ĐƠN HOÀN TIỀN (Đã thanh toán)
  const handleRefundSubmit = async () => {
    const errors: { [key: string]: string } = {};

    if (!quote) {
      setQuoteError(quoteError || "Chưa tải được phí hủy từ máy chủ. Vui lòng thử lại.");
      return;
    }
    if (reasonDetail.trim().length < 3) {
      errors.reasonDetail = "Vui lòng nhập mô tả chi tiết lý do hủy.";
    }
    if (needsBankAccount && !/^\d{6,30}$/.test(accountNumber.replace(/\s/g, ""))) {
      errors.accountNumber = "Số tài khoản chỉ gồm 6–30 chữ số.";
    }
    if (needsBankAccount && !finalHolderName(accountHolder)) {
      errors.accountHolder = "Vui lòng nhập tên chủ tài khoản thụ hưởng.";
    }
    if (needsBankAccount && !bankName) {
      errors.bankName = "Vui lòng chọn ngân hàng thụ hưởng.";
    }

    if (Object.keys(errors).length > 0) {
      setPaidErrors(errors);
      return;
    }

    setIsSubmitting(true);

    const finalBankName = bankName;
    const originalPaid = actualPaidAmount;

    if (onSubmitRefundRequest) {
      const ok = await onSubmitRefundRequest({
        bookingId,
        bookingCode: booking?.id ? `BK-${booking.id}` : undefined,
        tourId: booking?.tourId,
        tourName: booking?.tour?.name || tourName,
        tourStartDate: departureDateStr,
        requestedBy: booking?.userId || "user-1",
        customerName: booking?.userName || booking?.contactName || "Khách hàng",
        customerEmail: booking?.userEmail || booking?.contactEmail || "",
        customerPhone: booking?.contactPhone || "",
        reason: refundReasonType,
        reasonDetail: reasonDetail.trim(),
        originalPaidAmount: originalPaid,
        approvedRefundAmount,
        refundFee,
        refundPercentage,
        refundBankName: finalBankName,
        refundAccountNumber: accountNumber.replace(/\s/g, ""),
        refundAccountHolder: finalHolderName(accountHolder),
      });
      if (ok === false) setIsSubmitting(false);
    } else if (onConfirm) {
      onConfirm(`[Yêu cầu hoàn tiền ${refundPercentage}%]: ${reasonDetail.trim()}`);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 16 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 16 }}
        transition={{ type: "spring", duration: 0.35, bounce: 0.15 }}
        className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden my-6"
      >
        {/* ========================================================================= */}
        {/* TRƯỜNG HỢP 1: CHƯA THANH TOÁN HOẶC AGENCY CHƯA DUYỆT -> CHO HỦY LIỀN    */}
        {/* ========================================================================= */}
        {canCancelImmediately ? (
          <div>
            {/* Header */}
            <div className="p-6 bg-gradient-to-r from-rose-50 via-slate-50 to-white border-b border-slate-200/80 flex items-start justify-between">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0 shadow-2xs">
                  <XCircle className="w-6 h-6" />
                </div>
                <div>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-emerald-100 text-emerald-800 border border-emerald-200 mb-1">
                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                    <span>Hủy trực tiếp · Không mất phí</span>
                  </div>
                  <h3 className="text-xl font-black text-slate-900 tracking-tight">
                    Xác nhận hủy đơn đặt tour
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">
                    Tour: <strong className="text-slate-800">{tourName}</strong>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onCancel}
                className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Content */}
            <div className="p-6 space-y-5 text-xs">
              {/* Thông báo chưa thanh toán */}
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-200 text-amber-900 space-y-1.5">
                <div className="font-bold flex items-center gap-2 text-amber-950">
                  <Info className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>Đơn đặt tour chưa phát sinh thanh toán (0đ)</span>
                </div>
                <p className="text-[11px] text-amber-900/85 leading-relaxed pl-6">
                  Vì bạn chưa thanh toán tiền cọc hoặc Agency chưa chốt yêu cầu thanh toán,
                  hệ thống sẽ <strong>hủy đơn ngay lập tức</strong> mà không cần qua Ban Quản trị phê duyệt
                  hoàn tiền.
                </p>
              </div>

              {/* Gợi ý lý do nhanh */}
              <div className="space-y-2">
                <Label className="text-xs font-bold text-slate-800">
                  Gợi ý lý do phổ biến (Bấm để chọn nhanh):
                </Label>
                <div className="flex flex-wrap gap-2">
                  {QUICK_UNPAID_REASONS.map((preset, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setUnpaidReason(preset);
                        setUnpaidError("");
                      }}
                      className={`px-3 py-1.5 rounded-xl border text-left transition-all cursor-pointer ${
                        unpaidReason === preset
                          ? "bg-[#075985] text-white border-[#075985] font-bold shadow-2xs"
                          : "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700 hover:text-slate-900"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* Ô nhập lý do chi tiết */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-800 flex items-center justify-between">
                  <span>Lý do hủy đơn <span className="text-rose-600">*</span></span>
                  <span className="text-[11px] text-slate-400 font-normal">Tối thiểu 5 ký tự</span>
                </Label>
                <Textarea
                  value={unpaidReason}
                  onChange={(e) => {
                    setUnpaidReason(e.target.value);
                    setUnpaidError("");
                  }}
                  rows={3}
                  placeholder="Vui lòng cho chúng tôi biết lý do bạn hủy đơn này để sàn cải thiện chất lượng dịch vụ..."
                  className={`text-xs bg-slate-50 focus:bg-white resize-none ${
                    unpaidError ? "border-rose-500 focus:ring-rose-500" : ""
                  }`}
                />
                {unpaidError && (
                  <p className="text-[11px] text-rose-600 font-semibold">{unpaidError}</p>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 sm:p-5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="outline"
                onClick={onCancel}
                className="text-xs h-10 px-5 rounded-xl cursor-pointer"
              >
                Không, giữ lại
              </Button>
              <Button
                type="button"
                onClick={handleImmediateSubmit}
                className="bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs h-10 px-5 rounded-xl gap-2 cursor-pointer shadow-xs"
              >
                <XCircle className="w-4 h-4" />
                <span>Xác nhận hủy đơn ngay</span>
              </Button>
            </div>
          </div>
        ) : (
          /* ========================================================================= */
          /* TRƯỜNG HỢP 2: ĐÃ THANH TOÁN -> FORM YÊU CẦU HOÀN TIỀN (REFUND_REQUESTS) */
          /* ========================================================================= */
          <div>
            {/* Header */}
            <div className="p-6 bg-gradient-to-r from-amber-500/10 via-sky-50/40 to-white border-b border-slate-200/80 flex items-start justify-between">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-2xs">
                  <Banknote className="w-6 h-6" />
                </div>
                <div>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-amber-100 text-amber-900 border border-amber-300 mb-1">
                    <Clock className="w-3 h-3 text-amber-700" />
                    <span>Đã thanh toán · Yêu cầu hoàn tiền sàn TripOps</span>
                  </div>
                  <h3 className="text-xl font-black text-slate-900 tracking-tight">
                    Yêu cầu hủy tour & Hoàn tiền
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Tour: <strong className="text-slate-800">{tourName}</strong> · Khởi hành:{" "}
                    <strong className="text-slate-800">{departureDateStr}</strong>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onCancel}
                className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="p-6 space-y-5 text-xs max-h-[70vh] overflow-y-auto bg-slate-50/50">
              {/* KHỐI 1: CHÍNH SÁCH HOÀN TIỀN TỰ ĐỘNG THEO NGÀY KHỞI HÀNH */}
              <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs space-y-3.5">
                <div className="flex items-center justify-between pb-2.5 border-b border-slate-100">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-900 flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-amber-600" />
                    <span>1. Chính sách hoàn tiền áp dụng</span>
                  </span>
                  <span className="text-[11px] font-bold text-[#075985] bg-sky-50 px-2.5 py-1 rounded-lg border border-sky-200">
                    Còn {daysRemaining > 0 ? `${daysRemaining} ngày` : "Đã đến hạn"} tới khởi hành
                  </span>
                </div>

                {/* Box tính toán số tiền */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-[11px] text-slate-500 font-medium block">
                      Bạn đã thanh toán
                    </span>
                    <span className="font-bold text-slate-900 text-sm mt-0.5 block">
                      {formatVND(actualPaidAmount)}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-[11px] text-slate-500 font-medium block">
                      Phí hủy ({quote ? `${quote.feePercent}% giá tour` : "đang tính"})
                    </span>
                    <span className="font-bold text-rose-600 text-sm mt-0.5 block">
                      {refundFee > 0 ? `- ${formatVND(refundFee)}` : "0đ (Miễn phí)"}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-300">
                    <span className="text-[11px] text-emerald-800 font-medium block">
                      Thực nhận hoàn ({refundPercentage}%)
                    </span>
                    <span className="font-black text-emerald-700 text-base mt-0.5 block">
                      {formatVND(approvedRefundAmount)}
                    </span>
                  </div>
                </div>

                {quoteError && (
                  <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">{quoteError}</p>
                )}
                {quote && (
                  <p className="text-[11px] text-slate-700 bg-amber-50/70 border border-amber-200 rounded-lg p-2.5 leading-relaxed">
                    {quote.explanation}
                  </p>
                )}

                <div className="text-[11px] text-slate-500 leading-relaxed bg-slate-50/80 p-3 rounded-xl border border-slate-200/80">
                  <strong>{quote?.policy && !quote.policy.isDefault ? "Chính sách hủy ghi trong xác nhận đặt tour của đơn này" : "Chính sách hủy chung của TripOps"}</strong> (phí tính trên tổng giá trị tour, theo số ngày còn lại trước khởi hành lúc bạn gửi yêu cầu):
                  {quote?.policy ? (
                    <ul className="list-disc list-inside mt-1 space-y-0.5 text-slate-600">
                      <li className={quote.coolingOff ? "text-amber-800 font-bold" : ""}>Trong 72 giờ sau khi thanh toán và còn ít nhất 15 ngày: phí 0%</li>
                      {quote.policy.rows.map((row, index) => (
                        <li key={row.range} className={index === activePolicyRowIndex ? "font-bold text-amber-900" : ""}
                          aria-current={index === activePolicyRowIndex ? "true" : undefined}>
                          {row.range}: phí {row.fee}
                        </li>
                      ))}
                      {quote.policy.note && <li className="list-none italic">Ghi chú: {quote.policy.note}</li>}
                    </ul>
                  ) : (
                    <ul className="list-disc list-inside mt-1 space-y-0.5 text-slate-600">
                      {CANCELLATION_TIERS.map((tier) => (
                        <li
                          key={tier.label}
                          className={quote && tier.match(quote) ? "text-amber-800 font-bold" : ""}
                        >
                          {tier.label}: phí {tier.fee}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-1">Số tiền hoàn = số đã thanh toán − phí hủy (không âm). Đơn được hủy ngay khi gửi yêu cầu; Admin chuyển tiền hoàn vào tài khoản trong hồ sơ của bạn.</p>
                </div>
              </div>

              {/* KHỐI 2: LÝ DO YÊU CẦU HỦY (BẢNG REFUND_REQUESTS) */}
              <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs space-y-3.5">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-900 flex items-center gap-2 pb-2.5 border-b border-slate-100">
                  <AlertTriangle className="w-4 h-4 text-[#075985]" />
                  <span>2. Lý do hủy tour & Hoàn tiền</span>
                </span>

                <div className="space-y-3">
                  <div>
                    <Label className="text-xs font-bold text-slate-800 mb-1.5 block">
                      Phân loại lý do hủy <span className="text-rose-600">*</span>
                    </Label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {REASON_OPTIONS.map((item) => (
                        <button
                          key={item.value}
                          type="button"
                          onClick={() => setRefundReasonType(item.value)}
                          className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                            refundReasonType === item.value
                              ? "bg-sky-50 border-[#075985] text-slate-900 shadow-2xs ring-1 ring-[#075985]"
                              : "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-600"
                          }`}
                        >
                          <div className="font-bold text-xs flex items-center justify-between">
                            <span>{item.label}</span>
                            {refundReasonType === item.value && (
                              <CheckCircle2 className="w-4 h-4 text-[#075985]" />
                            )}
                          </div>
                          <p className="text-[10px] text-slate-500 mt-0.5 line-clamp-1">
                            {item.desc}
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold text-slate-800 flex items-center justify-between">
                      <span>Mô tả chi tiết nguyên nhân <span className="text-rose-600">*</span></span>
                      <span className="text-[11px] text-slate-400 font-normal">Gửi tới Quản trị viên</span>
                    </Label>
                    <Textarea
                      value={reasonDetail}
                      onChange={(e) => {
                        setReasonDetail(e.target.value);
                        if (paidErrors.reasonDetail) {
                          setPaidErrors({ ...paidErrors, reasonDetail: "" });
                        }
                      }}
                      rows={3}
                      placeholder="Ghi rõ lý do bạn cần hủy để Ban Quản trị sàn đối chiếu chính sách và giải ngân hoàn tiền nhanh nhất..."
                      className={`text-xs bg-slate-50 focus:bg-white resize-none ${
                        paidErrors.reasonDetail ? "border-rose-500 focus:ring-rose-500" : ""
                      }`}
                    />
                    {paidErrors.reasonDetail && (
                      <p className="text-[11px] text-rose-600 font-semibold">{paidErrors.reasonDetail}</p>
                    )}
                  </div>
                </div>
              </div>

              {/* KHỐI 3: THÔNG TIN TÀI KHOẢN NGÂN HÀNG THỤ HƯỞNG (REFUND_BANK_NAME, ACCOUNT_NUMBER, HOLDER) */}
              <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs space-y-3.5">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-900 flex items-center gap-2 pb-2.5 border-b border-slate-100">
                  <CreditCard className="w-4 h-4 text-[#075985]" />
                  <span>3. Tài khoản ngân hàng nhận tiền hoàn</span>
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold text-slate-800">
                      Ngân hàng thụ hưởng <span className="text-rose-600">*</span>
                    </Label>
                    <BankCombobox
                      id="refund-bank"
                      value={bankName}
                      onChange={(name) => {
                        setBankName(name);
                        if (paidErrors.bankName) setPaidErrors({ ...paidErrors, bankName: "" });
                      }}
                    />
                    {paidErrors.bankName && (
                      <p className="text-[11px] text-rose-600 font-semibold">{paidErrors.bankName}</p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold text-slate-800">
                      Số tài khoản nhận tiền (STK) <span className="text-rose-600">*</span>
                    </Label>
                    <Input
                      value={accountNumber}
                      onChange={(e) => {
                        setAccountNumber(toAccountNumber(e.target.value));
                        if (paidErrors.accountNumber) {
                          setPaidErrors({ ...paidErrors, accountNumber: "" });
                        }
                      }}
                      placeholder="VD: 0011004329876..."
                      className={`text-xs h-10 font-mono ${
                        paidErrors.accountNumber ? "border-rose-500 focus:ring-rose-500" : ""
                      }`}
                    />
                    {paidErrors.accountNumber && (
                      <p className="text-[11px] text-rose-600 font-semibold">{paidErrors.accountNumber}</p>
                    )}
                  </div>

                  <div className="sm:col-span-2 space-y-1.5">
                    <Label className="text-xs font-bold text-slate-800">
                      Tên chủ tài khoản (Viết in hoa không dấu) <span className="text-rose-600">*</span>
                    </Label>
                    <AccountHolderInput
                      value={accountHolder}
                      onChange={(value) => {
                        setAccountHolder(value);
                        if (paidErrors.accountHolder) {
                          setPaidErrors({ ...paidErrors, accountHolder: "" });
                        }
                      }}
                      placeholder="VD: PHAM HAI DANG"
                      className={`text-xs h-10 font-bold ${
                        paidErrors.accountHolder ? "border-rose-500 focus:ring-rose-500" : ""
                      }`}
                    />
                    {paidErrors.accountHolder && (
                      <p className="text-[11px] text-rose-600 font-semibold">{paidErrors.accountHolder}</p>
                    )}
                  </div>
                </div>

                <p className="text-[11px] text-slate-500 italic">
                  ℹ️ {needsBankAccount
                    ? `Ban Quản trị TripOps chuyển khoản hoàn về tài khoản trên trong vòng 7 ngày làm việc kể từ khi duyệt. ${
                        usingSavedAccount ? "Đã điền sẵn từ hồ sơ của bạn; " : ""
                      }Tài khoản này sẽ được lưu vào hồ sơ để dùng cho lần sau.`
                    : "Theo chính sách, yêu cầu này không có khoản hoàn nên không bắt buộc nhập tài khoản."}
                </p>
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 sm:p-5 bg-white border-t border-slate-200 flex items-center justify-between gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={onCancel}
                disabled={isSubmitting}
                className="text-xs h-10 px-5 rounded-xl cursor-pointer"
              >
                Đóng / Giữ lại
              </Button>

              <Button
                type="button"
                onClick={handleRefundSubmit}
                disabled={isSubmitting || !quote}
                className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs h-10 px-6 rounded-xl gap-2 cursor-pointer shadow-xs"
              >
                <Send className="w-4 h-4" />
                <span>{isSubmitting ? "Đang gửi yêu cầu..." : "Gửi yêu cầu hoàn tiền"}</span>
              </Button>
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
}
