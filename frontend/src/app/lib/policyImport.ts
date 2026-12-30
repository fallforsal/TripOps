// File Excel cho tab "Quy định & Chính sách": 3 sheet "Bao gồm", "Không bao gồm", "Lưu ý", mỗi dòng một mục.
// Cũng nhận 1 sheet có 3 cột cùng tên.

export const POLICY_TEMPLATE: Record<"Bao gồm" | "Không bao gồm" | "Lưu ý", string[]> = {
  "Bao gồm": [
    "Xe du lịch máy lạnh đưa đón và tham quan theo chương trình.",
    "Khách sạn theo tiêu chuẩn trong chương trình (2 khách/phòng).",
    "Các bữa ăn theo chương trình.",
    "Vé tham quan một lần tại các điểm có trong lịch trình.",
    "Hướng dẫn viên tiếng Việt đi theo đoàn suốt tuyến.",
    "Bảo hiểm du lịch theo quy định.",
  ],
  "Không bao gồm": [
    "Chi phí cá nhân ngoài chương trình: giặt ủi, điện thoại, mua sắm, minibar...",
    "Đồ uống trong các bữa ăn.",
    "Phụ thu phòng đơn (nếu quý khách muốn ở riêng).",
    "Thuế VAT (nếu quý khách cần xuất hóa đơn).",
  ],
  "Lưu ý": [
    "Quý khách vui lòng có mặt tại điểm hẹn trước giờ khởi hành 15–30 phút.",
    "Mang theo CCCD hoặc hộ chiếu bản gốc còn hiệu lực.",
    "Trẻ em phải đi cùng cha mẹ hoặc người giám hộ.",
  ],
};

export type PolicySection = "included" | "excluded" | "notes";
export interface ImportedPolicy { included: string[]; excluded: string[]; notes: string[]; errors: string[] }

const fold = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, "d").toLowerCase().trim();

/** Tên sheet hoặc tên cột → mục nào. "Không bao gồm" phải xét trước "Bao gồm". */
export function policySection(name: string): PolicySection | null {
  const f = fold(name);
  if (/khong bao gom|exclu/.test(f)) return "excluded";
  if (/bao gom|inclu/.test(f)) return "included";
  if (/luu y|dieu kien|quy dinh|note|condition/.test(f)) return "notes";
  return null;
}

const clean = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();

/**
 * sheets: tên sheet → các dòng (mảng ô). Dòng đầu mỗi sheet là tiêu đề cột thì bỏ qua.
 * Sheet không đúng tên mà có dòng tiêu đề "Bao gồm | Không bao gồm | Lưu ý" thì đọc theo cột.
 */
export function parsePolicySheets(sheets: Record<string, unknown[][]>): ImportedPolicy {
  const out: ImportedPolicy = { included: [], excluded: [], notes: [], errors: [] };
  const push = (section: PolicySection, text: string, where: string) => {
    if (!text) return;
    if (text.length > 500) { out.errors.push(`${where}: mục dài quá 500 ký tự`); return; }
    if (!out[section].some((t) => fold(t) === fold(text))) out[section].push(text);
  };
  for (const [sheetName, rows] of Object.entries(sheets)) {
    const bySheet = policySection(sheetName);
    if (bySheet) {
      rows.forEach((row, i) => {
        const text = clean((row || []).find((c) => clean(c)) ?? "");
        if (i === 0 && policySection(text) === bySheet && text.length < 40) return; // dòng tiêu đề
        push(bySheet, text, `Sheet "${sheetName}" dòng ${i + 1}`);
      });
      continue;
    }
    const header = (rows[0] || []).map((c) => policySection(clean(c)));
    if (!header.some(Boolean)) continue;
    rows.slice(1).forEach((row, i) => header.forEach((section, col) => {
      if (section) push(section, clean(row?.[col]), `Sheet "${sheetName}" dòng ${i + 2}`);
    }));
  }
  return out;
}
