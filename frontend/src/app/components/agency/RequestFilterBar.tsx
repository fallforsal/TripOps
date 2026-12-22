import type { ReactNode } from "react";
import { Search } from "lucide-react";

export interface RequestFilterOption {
  id: string;
  label: string;
  count: number;
}

interface RequestFilterBarProps {
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  searchLabel?: string;
  hint?: ReactNode;
  options: RequestFilterOption[];
  activeId: string;
  onFilterChange: (id: string) => void;
  controlsId?: string;
}

/** Thanh tìm kiếm & lọc trạng thái dùng chung cho cả 3 tab trong Thiết kế tour theo yêu cầu. */
export function RequestFilterBar({
  search,
  onSearchChange,
  searchPlaceholder = "Tìm khách hàng, điểm đến, mã yêu cầu…",
  searchLabel = "Tìm yêu cầu thiết kế",
  hint,
  options,
  activeId,
  onFilterChange,
  controlsId,
}: RequestFilterBarProps) {
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 border-t-4 border-t-[#075985] bg-white shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div className="relative min-w-[240px] flex-1 sm:max-w-lg">
          <Search aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input
            aria-label={searchLabel}
            className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-3 text-sm outline-none transition focus:border-[#075985] focus:bg-white focus:ring-2 focus:ring-sky-100"
            placeholder={searchPlaceholder}
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>
        {hint && <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">{hint}</div>}
      </div>

      <div className="flex gap-1 overflow-x-auto bg-slate-50/40 px-4" role="tablist" aria-label="Trạng thái yêu cầu">
        {options.map((opt) => {
          const isActive = activeId === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={controlsId}
              onClick={() => onFilterChange(opt.id)}
              className={`flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-3 text-sm transition-colors ${
                isActive ? "border-[#075985] font-semibold text-[#075985]" : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              {opt.label}
              <span
                className={`rounded-full px-2 py-0.5 text-xs tabular-nums ${
                  isActive ? "bg-sky-100 text-[#075985]" : "bg-slate-200/70 text-slate-600"
                }`}
              >
                {opt.count}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
