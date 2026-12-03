import { test } from "node:test";
import assert from "node:assert/strict";
import { scheduleStepsForDay } from "../src/app/lib/itinerarySchedule.ts";
import { fromApiBooking } from "../src/app/services/bookingAdapter.ts";
import type { BookingDto } from "../src/app/services/wf05Bookings.ts";

test("structured travel steps appear once beside meals and attractions", () => {
  const day = {
    id: "day-1", day: 1, title: "TP.HCM – Đà Lạt",
    description: "00:00 — Tập trung tại Bến xe Miền Đông mới.\n09:00 — Dạo trung tâm Đà Lạt\n12:00 — Ăn trưa tại nhà hàng đã chọn.",
    scheduleEvents: [{ id: "departure", time: "00:00", text: "Tập trung tại Bến xe Miền Đông mới." }],
    locations: [{ id: "lake", name: "Dạo trung tâm Đà Lạt", address: "", time: "09:00" }],
    meals: [{ id: "lunch", type: "lunch" as const, time: "12:00" }],
  };
  assert.deepEqual(scheduleStepsForDay(day), [{ time: "00:00", text: "Tập trung tại Bến xe Miền Đông mới." }]);
});

test("booking snapshots retain structured travel steps", () => {
  const dto = {
    id: 272, bookingCode: "BK261201172548986", customerId: "customer", customerName: "Customer",
    tourId: 114, tourName: "Tour", agencyId: "agency", agencyName: "Agency",
    startDate: "2026-12-02T00:00:00", endDate: "2026-12-03T00:00:00",
    totalGuests: 1, totalAmount: 100000, depositAmount: 100000, paidAmount: 100000,
    status: "InProgress", paymentStatus: "Paid", createdAt: "2026-12-01T10:00:00",
    participants: [], assignedGuides: [],
    snapshotDays: [{ id: 10, dayNumber: 1, title: "TP.HCM – Đà Lạt", locations: [], meals: [],
      scheduleEvents: [{ id: "departure", time: "00:30", text: "Khởi hành đi Đà Lạt." }] }],
  } satisfies BookingDto;
  assert.deepEqual(fromApiBooking(dto).tour.itinerary[0].scheduleEvents,
    [{ id: "departure", time: "00:30", text: "Khởi hành đi Đà Lạt." }]);
});

