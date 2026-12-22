const PREFIX = "tripops:pinned-open-requests:";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Đọc danh sách ID yêu cầu đã ghim của một Agency từ localStorage. */
export function loadPinnedIds(companyId: string, store: Storage | null = storage()): number[] {
  if (!companyId || !store) return [];
  try {
    const raw = store.getItem(PREFIX + companyId);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<number>();
    const result: number[] = [];
    for (const item of parsed) {
      const id = Number(item);
      if (Number.isInteger(id) && id > 0 && !seen.has(id)) {
        seen.add(id);
        result.push(id);
      }
    }
    return result;
  } catch {
    return [];
  }
}

/** Lưu danh sách ID yêu cầu đã ghim của một Agency. */
export function savePinnedIds(companyId: string, ids: readonly number[], store: Storage | null = storage()): void {
  if (!companyId || !store) return;
  try {
    if (ids.length === 0) store.removeItem(PREFIX + companyId);
    else store.setItem(PREFIX + companyId, JSON.stringify(ids));
  } catch {
    /* Bỏ qua nếu trình duyệt chặn localStorage hoặc đầy bộ nhớ. */
  }
}

/** Ghim lên đầu danh sách hoặc bỏ ghim nếu đã có. */
export function togglePinnedId(current: readonly number[], id: number): number[] {
  if (!Number.isInteger(id) || id <= 0) return [...current];
  return current.includes(id) ? current.filter((item) => item !== id) : [id, ...current];
}

/** Đưa các mục đã ghim lên đầu (theo thứ tự ghim mới nhất trước), phần còn lại giữ nguyên thứ tự gốc. */
export function sortWithPinned<T extends { id: number }>(items: readonly T[], pinnedIds: readonly number[]): T[] {
  if (pinnedIds.length === 0 || items.length <= 1) return [...items];
  const rank = new Map(pinnedIds.map((id, index) => [id, index]));
  const pinned: T[] = [];
  const others: T[] = [];
  for (const item of items) {
    if (rank.has(item.id)) pinned.push(item);
    else others.push(item);
  }
  pinned.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  return [...pinned, ...others];
}
