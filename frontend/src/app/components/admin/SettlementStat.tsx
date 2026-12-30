/** Thẻ số liệu ở đầu các tab quyết toán. */
export function SettlementStat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone: string }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-1">
      <span className="text-xs text-gray-500 font-medium">{label}</span>
      <p className={`text-2xl font-extrabold ${tone}`}>{value}</p>
      {hint && <p className="text-[11px] text-gray-400">{hint}</p>}
    </div>
  );
}
