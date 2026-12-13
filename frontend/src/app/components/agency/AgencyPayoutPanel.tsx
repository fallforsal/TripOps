import { useEffect, useState } from "react";
import { Banknote, CheckCircle2, Clock, HandCoins, Landmark, Loader2 } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import { BankCombobox } from "@/app/components/common/BankCombobox";
import { AccountHolderInput } from "@/app/components/common/AccountHolderInput";
import { finalHolderName, toAccountNumber } from "@/app/lib/bankAccountText";
import { pageSlice } from "@/app/lib/pagination";
import { ListPager } from "@/app/components/common/ListPager";
import { formatVietnamDateTime } from "@/app/services/payos";
import {
  formatVND,
  getAgencyPayoutAccount,
  getAgencyPlatformFee,
  listAgencySettlements,
  listMyAdvances,
  saveAgencyPayoutAccount,
  SETTLEMENT_STATUS_LABEL,
  SETTLEMENT_STATUS_STYLE,
  type AdvancePlanDto,
  type AgencyPayoutAccountDto,
  type PlatformFeeDto,
  type SettlementDto,
  settlementAmountNote,
} from "@/app/services/settlements";

/**
 * Agency tự nhập tài khoản ngân hàng nhận tiền quyết toán và theo dõi tiền về.
 * Tour hoàn thành 2 ngày → hệ thống tự chuyển (đã trừ phí sàn) nếu khách đã trả đủ và không có khiếu nại.
 */
export function AgencyPayoutPanel() {
  const [account, setAccount] = useState<AgencyPayoutAccountDto | null>(null);
  const [items, setItems] = useState<SettlementDto[]>([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const settlementTabs = [{ id: "all", label: "Tất cả" }, ...Object.entries(SETTLEMENT_STATUS_LABEL).map(([id, label]) => ({ id, label }))];
  const filteredItems = items.filter(item => statusFilter === "all" || item.status === statusFilter);
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [holder, setHolder] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [platformFee, setPlatformFee] = useState<PlatformFeeDto | null>(null);
  const [advances, setAdvances] = useState<AdvancePlanDto[]>([]);
  const [advancePage, setAdvancePage] = useState(1);
  const [page, setPage] = useState(1);

  useEffect(() => {
    getAgencyPlatformFee().then(setPlatformFee).catch(() => setPlatformFee(null));
    listMyAdvances().then(setAdvances).catch(() => setAdvances([]));
  }, []);

  useEffect(() => {
    Promise.all([getAgencyPayoutAccount(), listAgencySettlements().catch(() => [] as SettlementDto[])])
      .then(([acc, list]) => {
        setAccount(acc);
        setBankName(acc.bankName ?? "");
        setAccountNumber(acc.accountNumber ?? "");
        setHolder(acc.accountHolder ?? "");
        // Khoản mới nhất lên trên cùng.
        const time = (s: SettlementDto) => new Date(s.tourCompletedAt ?? s.startDate).getTime() || 0;
        setItems([...list].sort((a, b) => time(b) - time(a) || b.id - a.id));
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Không tải được tài khoản nhận tiền."))
      .finally(() => setLoading(false));
  }, []);

  const save = async () => {
    setError("");
    setSaved(false);
    if (!bankName) return setError("Vui lòng gõ và chọn ngân hàng trong danh sách gợi ý.");
    if (!/^\d{6,30}$/.test(accountNumber.replace(/\s/g, ""))) return setError("Số tài khoản chỉ gồm chữ số (6–30 số).");
    if (holder.trim().length < 2) return setError("Vui lòng nhập tên chủ tài khoản.");
    setSaving(true);
    try {
      const next = await saveAgencyPayoutAccount(bankName, accountNumber, finalHolderName(holder));
      setAccount(next);
      setAccountNumber(next.accountNumber ?? "");
      setHolder(next.accountHolder ?? "");
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không lưu được tài khoản.");
    } finally {
      setSaving(false);
    }
  };

  const changed =
    bankName !== (account?.bankName ?? "") ||
    accountNumber.replace(/\s/g, "") !== (account?.accountNumber ?? "") ||
    finalHolderName(holder) !== (account?.accountHolder ?? "");

  if (loading) return <div className="p-6 text-sm text-slate-500">Đang tải tài khoản nhận tiền...</div>;

  return (
    <div className="space-y-5">
      <div className="rounded-3xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
            <Landmark className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Số tài khoản</h2>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <Label htmlFor="payout-bank">Ngân hàng</Label>
            <BankCombobox id="payout-bank" value={bankName} onChange={setBankName} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="payout-number">Số tài khoản</Label>
            <Input id="payout-number" inputMode="numeric" value={accountNumber} onChange={(e) => setAccountNumber(toAccountNumber(e.target.value))} className="h-10 rounded-xl" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="payout-holder">Tên chủ tài khoản</Label>
            <AccountHolderInput id="payout-holder" value={holder} onChange={setHolder} placeholder="VD CONG TY TNHH ABC" className="h-10 rounded-xl" />
          </div>
        </div>
        <p className="text-[11px] text-slate-500">
          Sau khi đổi tài khoản, khoản tiền đến hạn trong 24 giờ đầu sẽ chờ đủ 24 giờ rồi mới tự chuyển vào tài khoản mới.
        </p>
        {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
        {saved && !changed && (
          <p className="text-xs text-emerald-700 flex items-center gap-1">
            <CheckCircle2 className="w-4 h-4" /> Đã lưu tài khoản nhận tiền.
          </p>
        )}
        <div className="flex items-center justify-between gap-3">
          <p className="text-[11px] text-slate-400">
            {account?.updatedAt ? `Cập nhật lần cuối: ${formatVietnamDateTime(account.updatedAt)}` : "Chưa có tài khoản nhận tiền."}
          </p>
          <Button type="button" disabled={saving || !changed} onClick={save} className="rounded-xl bg-[#075985] hover:bg-[#0C4A6E] text-white gap-1.5">
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            Lưu tài khoản
          </Button>
        </div>
      </div>

      <div className="rounded-3xl border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <HandCoins className="w-5 h-5 text-[#075985]" /> Tiền ứng trước khởi hành
        </h2>

        {advances.length === 0 ? (
          <p className="text-xs text-slate-500">Chưa có đơn nào đang chờ khởi hành.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-600">
              <thead className="bg-slate-50 text-slate-700 font-bold text-[11px] border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Booking</th>
                  <th className="py-2.5 px-3">Khởi hành</th>
                  <th className="py-2.5 px-3 text-right">Bạn được nhận</th>
                  <th className="py-2.5 px-3 text-right">Đã ứng</th>
                  <th className="py-2.5 px-3">Tình trạng</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pageSlice(advances, advancePage).map((p) => (
                  <tr key={p.bookingAgencyId} className="align-top">
                    <td className="py-2.5 px-3">
                      <p className="font-semibold text-slate-900">{p.bookingCode}</p>
                      <p className="text-[11px] text-slate-500 max-w-[320px] truncate">{p.tourName}</p>
                    </td>
                    <td className="py-2.5 px-3">{new Date(p.startDate).toLocaleDateString("vi-VN")}</td>
                    <td className="py-2.5 px-3 text-right">{formatVND(p.netShare)}</td>
                    <td className="py-2.5 px-3 text-right font-bold text-emerald-700">
                      {formatVND(p.advanced)}
                      {p.advances.filter((a) => a.status === "Paid").map((a) => (
                        <p key={a.id} className="font-normal text-[11px] text-slate-400">
                          {formatVND(a.amount)} · {formatVietnamDateTime(a.transferredAt)}
                        </p>
                      ))}
                    </td>
                    <td className="py-2.5 px-3 text-[11px]">
                      {p.due > 0 && p.blockers.length === 0 ? (
                        <p className="text-[#075985] font-semibold">Đang chờ TripOps ứng {formatVND(p.due)} ({p.targetPercent}%)</p>
                      ) : (
                        <p className="text-slate-500">{p.blockers[0]}</p>
                      )}
                      {p.nextAt && <p className="text-slate-400">Mức tiếp theo từ {formatVietnamDateTime(p.nextAt)}</p>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <ListPager page={advancePage} total={advances.length} onPage={setAdvancePage} />
      </div>

      <div className="rounded-3xl border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <Banknote className="w-5 h-5 text-emerald-600" /> Tiền nhận từ tour
        </h2>
        {platformFee !== null && (
          <p className="text-xs text-slate-600 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
            Phí sàn hiện hành: <strong>{platformFee.commissionPercent.toLocaleString("vi-VN")}%</strong>, chốt cho mỗi đơn tại lúc bạn duyệt đơn.
            {platformFee.upcomingPercent != null && platformFee.upcomingFrom && (
              <> Từ <strong>{formatVietnamDateTime(platformFee.upcomingFrom)}</strong> đổi thành{" "}
                <strong className="text-amber-700">{platformFee.upcomingPercent.toLocaleString("vi-VN")}%</strong> cho đơn duyệt sau thời điểm đó.</>
            )}
          </p>
        )}
        <div role="tablist" aria-label="Trạng thái tiền quyết toán" className="flex flex-wrap gap-1">
          {settlementTabs.map(tab => <button key={tab.id} type="button" role="tab" aria-selected={statusFilter === tab.id} onClick={() => { setStatusFilter(tab.id); setPage(1); }} className={`rounded-lg px-3 py-2 text-xs font-medium transition-colors ${statusFilter === tab.id ? "bg-[#075985] text-white" : "text-slate-600 hover:bg-slate-50"}`}>
            {tab.label} <span className="ml-1 opacity-80">({items.filter(item => tab.id === "all" || item.status === tab.id).length})</span>
          </button>)}
        </div>
        {filteredItems.length === 0 ? (
          <p className="text-xs text-slate-500">{statusFilter === "all" ? "Chưa có tour nào hoàn thành." : "Chưa có khoản quyết toán trong trạng thái này."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-600">
              <thead className="bg-slate-50 text-slate-700 font-bold text-[11px] border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Booking</th>
                  <th className="py-2.5 px-3 text-right">Doanh thu</th>
                  <th className="py-2.5 px-3 text-right">Phí sàn</th>
                  <th className="py-2.5 px-3 text-right">Bạn nhận</th>
                  <th className="py-2.5 px-3">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pageSlice(filteredItems, page).map((s) => (
                  <tr key={s.id} className="align-top">
                    <td className="py-2.5 px-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="font-semibold text-slate-900">{s.bookingCode}</p>
                        {s.fromCancellation && (
                          <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-px text-[10px] font-semibold leading-4 text-amber-800"
                            title="Khách hủy đơn: khoản này là phần phí hủy của công ty">
                            Đơn hủy
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 max-w-[420px] truncate">{s.tourName}</p>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <p>{formatVND(s.grossAmount)}</p>
                      <p className="text-[11px] text-slate-400">{settlementAmountNote(s, formatVND)}</p>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {formatVND(s.platformFee)} <span className="text-slate-400">({s.feePercent}%)</span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold text-emerald-700">{formatVND(s.netPayout)}</td>
                    <td className="py-2.5 px-3 space-y-0.5">
                      <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${SETTLEMENT_STATUS_STYLE[s.status]}`}>
                        {SETTLEMENT_STATUS_LABEL[s.status]}
                      </span>
                      {s.status === "Paid" ? (
                        <p className="text-[11px] text-slate-500">
                          {formatVietnamDateTime(s.transferredAt)}
                          {s.bankReferenceCode && <> · Mã GD {s.bankReferenceCode}</>}
                        </p>
                      ) : s.status === "Ready" && s.autoPayoutAt && s.openComplaints === 0 ? (
                        <p className="text-[11px] text-slate-500 flex items-center gap-1">
                          <Clock className="w-3 h-3" /> Dự kiến từ {formatVietnamDateTime(s.autoPayoutAt)}
                        </p>
                      ) : s.openComplaints > 0 ? (
                        <p className="text-[11px] text-amber-700">Có khiếu nại: Admin sẽ liên hệ trước khi chuyển</p>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <ListPager page={page} total={filteredItems.length} onPage={setPage} />
      </div>
    </div>
  );
}
