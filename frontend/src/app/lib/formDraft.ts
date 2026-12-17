/**
 * Lưu tạm form đang điền vào sessionStorage của tab hiện tại, để khách chưa đăng nhập bấm gửi → sang màn đăng nhập
 * → quay lại vẫn còn nội dung đã điền. Tự mất khi đóng tab; xoá khi gửi thành công hoặc khi đăng xuất.
 */
const PREFIX = "tripops:draft:";

export const FORM_DRAFT_KEYS = { aiDesign: "ai-design", customTour: "custom-tour" } as const;

function storage(): Storage | null {
  try { return typeof window === "undefined" ? null : window.sessionStorage; } catch { return null; }
}

export function loadFormDraft<T>(key: string): Partial<T> | null {
  try {
    const raw = storage()?.getItem(PREFIX + key);
    const value = raw ? JSON.parse(raw) : null;
    return value && typeof value === "object" ? value as Partial<T> : null;
  } catch { return null; }
}

export function saveFormDraft(key: string, value: unknown) {
  try { storage()?.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* đầy bộ nhớ / chế độ riêng tư: bỏ qua */ }
}

export function clearFormDraft(key: string) {
  try { storage()?.removeItem(PREFIX + key); } catch { /* bỏ qua */ }
}

/** Đăng xuất: xoá mọi bản lưu tạm để người dùng sau trên cùng tab không thấy. */
export function clearFormDrafts() {
  const s = storage();
  if (!s) return;
  try {
    for (const key of Object.keys(s)) if (key.startsWith(PREFIX)) s.removeItem(key);
  } catch { /* bỏ qua */ }
}
