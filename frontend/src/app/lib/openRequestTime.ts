// Hạn của yêu cầu mở (3 ngày) và số yêu cầu mở Agency chưa xem.

/** "Còn 2 ngày", "Còn 5 giờ", "Hết hạn". */
export function timeLeft(expiresAt: string, now = Date.now()): string {
  const ms = new Date(expiresAt).getTime() - now;
  if (!(ms > 0)) return "Hết hạn";
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 24) return `Còn ${Math.ceil(ms / 86_400_000)} ngày`;
  if (hours >= 1) return `Còn ${hours} giờ`;
  return `Còn ${Math.max(1, Math.ceil(ms / 60_000))} phút`;
}

/** Agency chưa bấm xem/báo giá các yêu cầu này: dùng làm số trên tab "Yêu cầu mở". */
export const unseenOpenCount = (rows: { state: string }[]) => rows.filter((r) => r.state === "new").length;
