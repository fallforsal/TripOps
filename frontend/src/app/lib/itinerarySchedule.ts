import type { DailyItinerary } from "@/app/types";

export interface ScheduleStep {
  time: string;
  text: string;
}

export function scheduleStepsForDay(day: DailyItinerary): ScheduleStep[] {
  const lines = (day.description || "").split(/\r?\n/).map((line) => {
    const match = line.match(/^(\d{2}:\d{2})\s*[—–-]\s*(.+)$/);
    return match ? { time: match[1], text: match[2].trim() } : null;
  }).filter((line): line is ScheduleStep => line !== null);

  return lines.filter(({ time, text }, index, all) => {
    if (all.findIndex((step) => step.time === time && step.text === text) !== index) return false;
    const meal = (day.meals || []).find((item) =>
      (item.time || (item.type === "breakfast" ? "07:30" : item.type === "lunch" ? "12:00" : "18:30")) === time &&
      (item.type === "lunch" && /^ăn trưa\b/i.test(text) ||
        item.type === "dinner" && /^ăn tối\b/i.test(text) ||
        item.type === "breakfast" && /^ăn sáng\b/i.test(text)));
    if (meal) return false;

    return !(day.locations || []).some((location) =>
      location.time === time &&
      text.toLocaleLowerCase("vi-VN").includes(location.name.toLocaleLowerCase("vi-VN")));
  });
}

/** Mô tả ngày đã bỏ các dòng "HH:MM — ..." (các dòng này đã hiện trong timeline theo giờ). */
export function descriptionWithoutSchedule(day: DailyItinerary): string {
  return (day.description || "")
    .split(/\r?\n/)
    .filter((line) => !/^\d{2}:\d{2}\s*[—–-]\s*.+$/.test(line.trim()))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
