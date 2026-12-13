import { ChevronLeft, ChevronRight } from "lucide-react";
import { clampPage, pageButtons, pageCount, PAGE_SIZE, rangeLabel } from "@/app/lib/pagination";

/** Thanh phân trang dưới bảng: "Hiển thị 11–20 / 60" và « Trước · 1 2 … 6 · Sau ». Ẩn nút khi chỉ có một trang. */
export function ListPager({ page, total, onPage, size = PAGE_SIZE }: { page: number; total: number; onPage: (page: number) => void; size?: number }) {
  if (total === 0) return null;
  const pages = pageCount(total, size);
  const current = clampPage(page, total, size);
  const button = "h-8 min-w-8 px-2 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-40 disabled:cursor-not-allowed";
  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-2 pt-3">
      <p className="text-xs text-gray-500">{rangeLabel(current, total, size)}</p>
      {pages > 1 && (
        <nav aria-label="Phân trang" className="flex items-center gap-1">
          <button type="button" aria-label="Trang trước" disabled={current === 1} onClick={() => onPage(current - 1)}
            className={`${button} bg-white text-gray-700 border-gray-200 hover:bg-gray-50`}>
            <ChevronLeft className="w-4 h-4" />
          </button>
          {pageButtons(current, pages).map((p, i) =>
            p === "…" ? (
              <span key={`gap-${i}`} className="px-1 text-xs text-gray-400">…</span>
            ) : (
              <button key={p} type="button" aria-current={p === current ? "page" : undefined} onClick={() => onPage(p)}
                className={`${button} ${p === current ? "bg-[#075985] text-white border-[#075985]" : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"}`}>
                {p}
              </button>
            ),
          )}
          <button type="button" aria-label="Trang sau" disabled={current === pages} onClick={() => onPage(current + 1)}
            className={`${button} bg-white text-gray-700 border-gray-200 hover:bg-gray-50`}>
            <ChevronRight className="w-4 h-4" />
          </button>
        </nav>
      )}
    </div>
  );
}
