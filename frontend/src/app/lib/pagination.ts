/** Số dòng mỗi trang cho các bảng tiền (quyết toán, ứng trước). */
export const PAGE_SIZE = 10;

export function pageCount(total: number, size = PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / size));
}

/** Trang hợp lệ (1..số trang): danh sách ngắn lại sau khi lọc thì không kẹt ở trang trống. */
export function clampPage(page: number, total: number, size = PAGE_SIZE): number {
  return Math.min(Math.max(1, Math.floor(page) || 1), pageCount(total, size));
}

export function pageSlice<T>(items: readonly T[], page: number, size = PAGE_SIZE): T[] {
  const current = clampPage(page, items.length, size);
  return items.slice((current - 1) * size, current * size);
}

/** Các nút số trang: luôn có trang đầu, trang cuối và 1 trang hai bên trang hiện tại; chỗ bỏ qua là "…". */
export function pageButtons(page: number, pages: number): (number | "…")[] {
  const wanted = new Set([1, pages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pages));
  const sorted = [...wanted].sort((a, b) => a - b);
  const result: (number | "…")[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] === 2) result.push(p - 1);
    else if (i > 0 && p - sorted[i - 1] > 2) result.push("…");
    result.push(p);
  });
  return result;
}

/** "Hiển thị 11–20 / 60". */
export function rangeLabel(page: number, total: number, size = PAGE_SIZE): string {
  if (total === 0) return "Không có dòng nào";
  const current = clampPage(page, total, size);
  return `Hiển thị ${(current - 1) * size + 1}–${Math.min(current * size, total)} / ${total}`;
}
