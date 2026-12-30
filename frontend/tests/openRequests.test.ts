import test from "node:test";
import assert from "node:assert/strict";
import { timeLeft, unseenOpenCount } from "../src/app/lib/openRequestTime.ts";

test("timeLeft counts down in days, then hours, then minutes", () => {
  const now = Date.parse("2026-12-14T00:00:00Z");
  assert.equal(timeLeft("2026-12-17T00:00:00Z", now), "Còn 3 ngày");
  assert.equal(timeLeft("2026-12-15T12:00:00Z", now), "Còn 2 ngày");
  assert.equal(timeLeft("2026-12-14T05:30:00Z", now), "Còn 5 giờ");
  assert.equal(timeLeft("2026-12-14T00:10:00Z", now), "Còn 10 phút");
  assert.equal(timeLeft("2026-12-13T23:00:00Z", now), "Hết hạn");
});

test("unseenOpenCount only counts requests the agency has not opened", () => {
  const row = (state: string) => ({ state });
  assert.equal(unseenOpenCount([row("new"), row("talking"), row("new"), row("lost")]), 2);
});
