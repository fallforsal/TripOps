import { ArrowLeft, Building2, Sparkles } from "lucide-react";

/**
 * Trang "Thiết kế tour" có 2 phần: gửi yêu cầu cho một công ty lữ hành (#/custom-tour)
 * và tự thiết kế với AI rồi gửi cho mọi công ty (#/ai-design).
 */
export function DesignTourTabs({ active, onChange, onBack }: { active: "request" | "ai"; onChange: (tab: "request" | "ai") => void; onBack: () => void }) {
  const tabs = [
    { id: "request" as const, label: "Gửi yêu cầu cho công ty lữ hành", hint: "Mô tả nhu cầu, chọn công ty thiết kế", Icon: Building2 },
    { id: "ai" as const, label: "Thiết kế tour với AI", hint: "AI lên lộ trình, gửi mọi công ty báo giá", Icon: Sparkles },
  ];
  return (
    <div className="mx-auto mb-2 max-w-7xl px-4 pt-1 sm:px-6 lg:px-8">
      <button type="button" onClick={onBack}
        className="mb-3 inline-flex items-center gap-1.5 rounded-[6px] py-1 text-xs font-medium text-[#475569] transition-colors hover:text-[#075985] focus:outline-none focus:ring-2 focus:ring-[#075985]">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Quay lại
      </button>
      <div role="tablist" aria-label="Cách thiết kế tour" className="grid grid-cols-1 gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-2xs sm:grid-cols-2">
        {tabs.map(({ id, label, hint, Icon }) => (
          <button key={id} type="button" role="tab" aria-selected={active === id} onClick={() => active !== id && onChange(id)}
            className={`flex items-center gap-3 rounded-xl px-4 py-2.5 text-left transition ${active === id ? "bg-[#075985] text-white" : "text-slate-700 hover:bg-slate-50"}`}>
            <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{label}</span>
              <span className={`block truncate text-xs ${active === id ? "text-sky-100" : "text-slate-500"}`}>{hint}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
