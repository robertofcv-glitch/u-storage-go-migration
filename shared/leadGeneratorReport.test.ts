import test from "node:test";
import assert from "node:assert/strict";
import { leadCohort, leadReportFiltersSchema } from "./leadGeneratorReport";

test("shared month presets use labeled Mexico City dates, not viewer UTC dates", () => {
  const now = new Date("2026-11-01T04:00:00Z"); // still October in Mexico City
  assert.deepEqual(leadCohort({}, now), {
    from: "2026-10-01", to: "2026-10-31", timezone: "America/Mexico_City",
    start: "2026-10-01T06:00:00.000Z", endExclusive: "2026-11-01T06:00:00.000Z",
  });
  assert.equal(leadCohort({ period: "last_month" }, now).from, "2026-09-01");
  assert.equal(leadCohort({ period: "last_month" }, new Date("2026-01-02")).from, "2025-12-01");
  assert.equal(leadCohort({ period: "custom", from: "2024-02-29", to: "2024-02-29" }).endExclusive, "2024-03-01T06:00:00.000Z");
});

test("custom filters reject impossible, reversed, incomplete dates and unauthorized scope", () => {
  for (const filters of [
    { period: "custom" }, { period: "custom", from: "2026-02-30", to: "2026-03-02" },
    { period: "custom", from: "2026-10-02", to: "2026-10-01" },
    { period: "custom", from: "2026-10-01" }, { employeeId: "someone-else" }, { timezone: "UTC" },
  ]) assert.equal(leadReportFiltersSchema.safeParse(filters).success, false);
});
