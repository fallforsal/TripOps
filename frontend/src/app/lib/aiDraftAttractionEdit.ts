import type { TourConfiguration } from "@/app/services/wf02Tours";
import type { AiAttractionOption } from "@/app/services/aiTourDraft";

const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d")
  .toLocaleLowerCase("vi-VN").replace(/[^a-z0-9]+/g, " ").trim();
const placeOnly = (name: string) => name.replace(/^(?:tham quan|khám phá|dạo|chiêm ngưỡng|ghé thăm)\s+/i, "").trim();
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function replaceAttractionReference(value: string | null | undefined, oldName: string, newName: string): string | null | undefined {
  if (!value) return value;
  return value.replace(new RegExp(escapeRegex(placeOnly(oldName)), "giu"), newName);
}

export type AttractionChange = { day: number; index: number; oldName: string; newName: string };

export function attractionChangeTarget(question: string, tour: TourConfiguration): { change?: AttractionChange; error?: string } | null {
  const match = question.trim().match(/(?:^|\s)(?:thay|đổi|doi)\s+(?:(?:điểm|địa điểm)\s+)?(.+?)\s+(?:bằng|bang|sang|thành|thanh)\s+(.+?)(?:\s+(?:đi|cho tôi))?\s*$/iu);
  if (!match) return null;
  const oldName = match[1].trim();
  const newName = match[2].trim().replace(/[.!?,;:]+$/u, "").trim().replace(/^./u, (first) => first.toLocaleUpperCase("vi-VN"));
  // Bữa ăn, nhà hàng, khách sạn: để phần đổi bữa ăn / khách sạn xử lý.
  if (/(?:quán|nhà hàng|bữa\s*(?:ăn|sáng|trưa|tối)|khách sạn)/iu.test(oldName) || oldName.length < 4 || newName.length < 4) return null;
  const needle = fold(oldName);
  const all = tour.timelines.flatMap((day) => day.activities.map((activity, index) => ({ day: day.dayNumber, index, name: activity.name })));
  const matches = all.filter((activity) => fold(activity.name).includes(needle) || needle.includes(fold(activity.name)) || fold(placeOnly(activity.name)) === needle);
  // Điểm mới đã có trong lịch trình (ví dụ đã ghi trong mô tả lúc soạn): báo lại, không thay.
  const wanted = fold(placeOnly(newName));
  const existing = wanted.length >= 4 ? all.find((activity) => fold(activity.name).includes(wanted)) : undefined;
  if (existing) return { error: `${placeOnly(newName)} đã có trong lịch trình ngày ${existing.day} (“${existing.name}”). Bạn muốn thay ${oldName} bằng điểm khác không?` };
  if (matches.length === 0) return { error: `Mình không thấy điểm “${oldName}” trong bản nháp. Hãy ghi đúng tên điểm đang có trong lịch trình.` };
  if (matches.length > 1) return { error: `Điểm “${oldName}” xuất hiện nhiều lần. Hãy ghi rõ ngày cần thay.` };
  return { change: { day: matches[0].day, index: matches[0].index, oldName: matches[0].name, newName } };
}

export function replaceDraftAttraction(tour: TourConfiguration, change: AttractionChange, option: AiAttractionOption): TourConfiguration {
  const oldPlace = placeOnly(change.oldName);
  const newPlace = option.name.trim();
  const prefix = change.oldName.match(/^(tham quan|khám phá|dạo|chiêm ngưỡng|ghé thăm)\s+/i)?.[1];
  const replaceText = (value: string | null): string | null => replaceAttractionReference(value, oldPlace, newPlace) ?? null;
  return {
    ...tour,
    name: replaceText(tour.name) ?? tour.name,
    description: replaceText(tour.description),
    highlights: replaceText(tour.highlights),
    timelines: tour.timelines.map((day) => day.dayNumber === change.day ? {
      ...day, title: replaceText(day.title) ?? day.title, description: replaceText(day.description),
      activities: day.activities.map((activity, index) => index === change.index ? {
        ...activity, id: undefined,
        name: prefix ? `${prefix} ${newPlace}` : newPlace,
        description: option.description,
        ticketPriceKind: option.ticketPriceKind,
        ticketPricePerPerson: option.ticketPriceKind === "estimated" ? option.ticketPricePerPerson : null,
        ticketPriceSource: option.ticketPriceKind === "estimated" ? "AI ước tính" : null,
      } : activity),
    } : day),
  };
}
