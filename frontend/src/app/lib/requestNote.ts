/**
 * Ghi chú khách tự viết của một yêu cầu thiết kế. Yêu cầu gửi từ "Thiết kế tour với AI" trước đây có thêm hai dòng
 * hệ thống tự ghi ("Tiêu chuẩn: khách sạn …", "Giá tổng dự kiến (hệ thống tính): …"): bỏ hai dòng đó khi hiển thị.
 */
const SYSTEM_LINE = /^(?:Tiêu chuẩn: khách sạn\b|Giá tổng dự kiến \(hệ thống tính\):)/u;

export function customerNote(text?: string | null): string {
  return (text ?? "")
    .split(/\r?\n/)
    .filter((line) => !SYSTEM_LINE.test(line.trim()))
    .join("\n")
    .trim();
}
