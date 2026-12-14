import { useState, type FormEvent } from "react";
import { Loader2, Send } from "lucide-react";
import { OPEN_REQUEST_DAYS } from "@/app/services/openRequests";

export interface OpenRequestSendValues {
  departureDate: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  budgetPerPerson: number | null;
  businessName: string | null;
  note: string | null;
}

const isoDate = (date: Date) => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
};

/**
 * Khách xác nhận gửi phương án AI thành yêu cầu mở: ngày đi, người liên hệ, ngân sách.
 * Email và số điện thoại chỉ hiện cho công ty được khách chọn.
 */
export function OpenRequestSendForm({
  initial,
  disabled,
  onSubmit,
}: {
  initial: Partial<OpenRequestSendValues>;
  disabled: boolean;
  onSubmit: (values: OpenRequestSendValues) => void;
}) {
  const earliest = isoDate(new Date(Date.now() + (OPEN_REQUEST_DAYS + 1) * 86_400_000));
  const [departureDate, setDepartureDate] = useState(initial.departureDate ?? "");
  const [contactName, setContactName] = useState(initial.contactName ?? "");
  const [contactEmail, setContactEmail] = useState(initial.contactEmail ?? "");
  const [contactPhone, setContactPhone] = useState(initial.contactPhone ?? "");
  const [budget, setBudget] = useState(initial.budgetPerPerson ? String(initial.budgetPerPerson) : "");
  const [businessName, setBusinessName] = useState(initial.businessName ?? "");
  const [note, setNote] = useState(initial.note ?? "");
  const [problem, setProblem] = useState("");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!departureDate || departureDate < earliest)
      return setProblem(`Ngày khởi hành phải từ ${new Date(earliest).toLocaleDateString("vi-VN")} để các công ty kịp báo giá trong ${OPEN_REQUEST_DAYS} ngày.`);
    if (!contactName.trim()) return setProblem("Vui lòng nhập tên người liên hệ.");
    if (!/^\S+@\S+\.\S+$/.test(contactEmail.trim())) return setProblem("Email chưa đúng.");
    if (!/^[0-9+ ]{9,15}$/.test(contactPhone.trim())) return setProblem("Số điện thoại chưa đúng.");
    const money = budget.replace(/[^\d]/g, "");
    setProblem("");
    onSubmit({
      departureDate,
      contactName: contactName.trim(),
      contactEmail: contactEmail.trim(),
      contactPhone: contactPhone.trim(),
      budgetPerPerson: money ? Number(money) : null,
      businessName: businessName.trim() || null,
      note: note.trim() || null,
    });
  };

  return (
    <form className="ai-design-form" onSubmit={submit} noValidate>
      <label>
        <span>Ngày khởi hành <b aria-hidden="true">*</b></span>
        <input type="date" min={earliest} value={departureDate} onChange={(e) => setDepartureDate(e.target.value)} disabled={disabled} required />
      </label>
      <label>
        <span>Người liên hệ <b aria-hidden="true">*</b></span>
        <input value={contactName} onChange={(e) => setContactName(e.target.value.slice(0, 150))} disabled={disabled} required />
      </label>
      <label>
        <span>Email <b aria-hidden="true">*</b></span>
        <input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value.slice(0, 191))} disabled={disabled} required />
      </label>
      <label>
        <span>Số điện thoại <b aria-hidden="true">*</b></span>
        <input value={contactPhone} onChange={(e) => setContactPhone(e.target.value.slice(0, 15))} disabled={disabled} required />
      </label>
      <label>
        <span>Ngân sách mỗi khách (đ)</span>
        <input inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^\d]/g, "").slice(0, 10))}
          placeholder="Ví dụ: 2000000" disabled={disabled} />
      </label>
      <label>
        <span>Tên công ty/đơn vị (nếu đi theo đoàn công ty)</span>
        <input value={businessName} onChange={(e) => setBusinessName(e.target.value.slice(0, 255))} disabled={disabled} />
      </label>
      <label>
        <span>Ghi chú cho công ty lữ hành</span>
        <textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 2000))} rows={2}
          placeholder="Ví dụ: có 3 trẻ em, cần xe đón tại công ty…" disabled={disabled} />
      </label>
      <small className="ai-design-hint">
        Mọi công ty lữ hành trên TripOps sẽ thấy phương án và báo giá trong {OPEN_REQUEST_DAYS} ngày. Email, số điện thoại chỉ gửi cho công ty bạn chọn.
      </small>
      {problem && <p className="ai-design-problem" role="alert">{problem}</p>}
      <button type="submit" disabled={disabled}>
        {disabled ? <Loader2 size={14} className="ai-spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />}
        Gửi cho các công ty
      </button>
    </form>
  );
}
