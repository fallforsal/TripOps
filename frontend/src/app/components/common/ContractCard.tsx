import { NotificationMessage } from "@/app/components/ui/NotificationMessage";
import { useEffect, useMemo, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import { Download, ExternalLink, FileSignature, FileText, QrCode, X } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { contractFileUrl, signPageUrl, type ContractDto, type SignSessionStartDto } from "@/app/services/wf05Bookings";
import { formatVietnamDateTime } from "@/app/services/payos";

const STATUS: Record<ContractDto["status"], { label: string; tone: string }> = {
  AwaitingSignature: { label: "Chờ khách xác nhận", tone: "bg-amber-50 text-amber-800 border-amber-300" },
  Signed: { label: "Đã tải bản ký – chờ công ty xác nhận", tone: "bg-sky-50 text-sky-800 border-sky-300" },
  Verified: { label: "Đã xác nhận hợp lệ", tone: "bg-emerald-50 text-emerald-800 border-emerald-300" },
  ResignRequested: { label: "Cần xác nhận lại", tone: "bg-rose-50 text-rose-800 border-rose-300" },
};

const WEB_SIGNED = { label: "Đã xác nhận trực tuyến (OTP)", tone: "bg-emerald-50 text-emerald-800 border-emerald-300" };

const formatVND = (n: number) => `${n.toLocaleString("vi-VN")}đ`;

/** Ảnh SVG mã QR (dạng data URL) cho đường dẫn trang ký. */
function qrSvgDataUrl(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true }))}`;
}

interface ContractCardProps {
  bookingId: string;
  contract: ContractDto;
  /** Khách: tạo mã ký trực tuyến một lần (hiện QR). */
  onStartWebSign?: () => Promise<SignSessionStartDto | null>;
  /** Khách: hỏi lại trạng thái hợp đồng trong lúc chờ ký trên điện thoại. */
  onRefresh?: () => Promise<ContractDto | null>;
  /** Lý do không cho ký (vd. đơn đã quá hạn thanh toán); có giá trị thì ẩn nút ký. */
  signBlockedReason?: string | null;
}

/** Hợp đồng lữ hành của đơn: tải PDF và ký trực tuyến bằng QR + OTP (khách). */
export function ContractCard({ bookingId, contract: c, onStartWebSign, onRefresh, signBlockedReason }: ContractCardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [signSession, setSignSession] = useState<SignSessionStartDto | null>(null);
  const webSigned = c.status === "Signed" && c.signMethod === "web";
  const status = webSigned ? WEB_SIGNED : STATUS[c.status] ?? STATUS.AwaitingSignature;
  const canSign = c.status !== "Verified" && !webSigned;
  const canWebSign = Boolean(onStartWebSign) && canSign && !signBlockedReason;
  const signUrl = useMemo(() => (signSession ? signPageUrl(signSession.token) : ""), [signSession]);
  const qrImage = useMemo(() => (signUrl ? qrSvgDataUrl(signUrl) : ""), [signUrl]);

  // Đang mở QR: cứ 4 giây hỏi máy chủ, khách ký xong trên điện thoại thì tự đóng.
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;
  useEffect(() => {
    if (!signSession) return;
    const timer = window.setInterval(async () => {
      const latest = await refresh.current?.();
      if (latest?.status === "Signed" && latest.signMethod === "web") setSignSession(null);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [signSession]);

  const startWebSign = async () => {
    if (!onStartWebSign) return;
    setBusy(true);
    setError("");
    const session = await onStartWebSign();
    setBusy(false);
    if (session) setSignSession(session);
  };

  const closeWebSign = async () => {
    setSignSession(null);
    await onRefresh?.();
  };
  const hasSigned = c.status === "Signed" || c.status === "Verified" || (c.status === "ResignRequested" && Boolean(c.signedAt));

  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-xs space-y-3 text-xs text-gray-700">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider flex items-center gap-2">
          <FileSignature className="w-4 h-4 text-teal-600" />
          Xác nhận đặt tour
        </h3>
        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${status.tone}`}>{status.label}</span>
      </div>
      <p>
        Mã xác nhận <strong>{c.contractNo}</strong> · phiên bản {c.version} · tổng giá trị <strong>{formatVND(c.totalAmount)}</strong>
      </p>
      {c.requiredBeforePayment && canWebSign && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-amber-900 leading-relaxed">
          Bấm “Xác nhận trực tuyến”, quét mã QR bằng điện thoại, ký tên và nhập mã OTP gửi về email. Xác nhận xong mở thanh toán ngay.
        </div>
      )}
      {canSign && signBlockedReason && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-rose-800 leading-relaxed">{signBlockedReason}</div>
      )}
      {c.signedAt && (
        <p className="text-gray-500">
          {c.signMethod === "web" ? "Khách xác nhận trực tuyến lúc" : "Khách tải bản đã ký lúc"} {formatVietnamDateTime(c.signedAt)}
                  </p>
      )}
      {c.status === "ResignRequested" && c.reviewNote && (
        <p className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-rose-800">Lý do cần xác nhận lại: {c.reviewNote}</p>
      )}

      <div className="grid grid-cols-1 gap-2">
        <a
          href={contractFileUrl(bookingId, "document")}
          target="_blank"
          rel="noreferrer"
          className="inline-flex w-full items-center justify-center gap-2 min-h-10 px-3 py-2 rounded-md border border-gray-300 font-semibold text-center hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-[#075985]"
        >
          <Download className="w-3.5 h-3.5" /> Tải bản xác nhận (PDF)
        </a>
        {hasSigned && (
          <a
            href={contractFileUrl(bookingId, "signed")}
            target="_blank"
            rel="noreferrer"
            className="inline-flex w-full items-center justify-center gap-2 min-h-10 px-3 py-2 rounded-md border border-gray-300 font-semibold text-center hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-[#075985]"
          >
            <FileText className="w-3.5 h-3.5" /> Xem bản đã ký
          </a>
        )}
        {canWebSign && (
          <Button size="sm" disabled={busy} onClick={startWebSign} className="h-auto min-h-10 w-full whitespace-normal rounded-md py-2 text-xs gap-2 bg-[#075985] hover:bg-[#0C4A6E] text-white">
            <QrCode className="w-3.5 h-3.5" /> Xác nhận trực tuyến
          </Button>
        )}
      </div>

      {error && <NotificationMessage tone="error" message={error} />}

      {signSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl space-y-3 text-sm text-gray-700">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-bold text-gray-900">Xác nhận đặt tour trực tuyến</p>
                <p className="text-xs text-gray-500">Mã xác nhận {signSession.contractNo} · phiên bản {signSession.version}</p>
              </div>
              <button type="button" onClick={closeWebSign} aria-label="Đóng" className="text-gray-400 hover:text-gray-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <img src={qrImage} alt="Mã QR xác nhận đặt tour" className="mx-auto w-56 h-56" />
            <p className="text-center text-xs leading-relaxed">
              Mở camera điện thoại quét mã, ký tên và nhập mã OTP gửi về email của bạn.
              Mã dùng một lần, hết hạn lúc {formatVietnamDateTime(signSession.expiresAt)}.
            </p>
            <p className="text-center text-[11px] text-gray-400">Xác nhận xong, trang này tự cập nhật.</p>
            <a
              href={signUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-center gap-1.5 h-9 rounded-lg border border-gray-300 text-xs font-semibold hover:bg-gray-50"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Xác nhận ngay trên máy này
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
