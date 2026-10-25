import test from "node:test";
import assert from "node:assert/strict";
import { personnelIntervals, resolveRoster, personnelProfileSchema, type Allocation } from "./personnel";
import { coversInterval } from "./vehicleAvailability";

const from = new Date("2040-06-04T14:00Z"), to = new Date("2040-06-04T18:00Z");
const base = { from, to, timezone: "America/Mexico_City", active: true, windows: [], closures: [], reservations: [] };
test("unknown availability is not free; local weekly hours, adjacent windows and negative evidence resolve consistently", () => {
  assert.deepEqual(personnelIntervals(base), []);
  const day = new Date("2040-06-04T12:00Z").getUTCDay();
  assert.ok(coversInterval(personnelIntervals({ ...base, weeklyHours: [{ day, start: "08:00", end: "12:00" }] }), from, to));
  assert.ok(coversInterval(personnelIntervals({ ...base, windows: [
    { startsAt: from, endsAt: new Date("2040-06-04T16:00Z"), isAvailable: true },
    { startsAt: new Date("2040-06-04T16:00Z"), endsAt: to, isAvailable: true },
  ] }), from, to));
  for (const negative of ["closures", "reservations", "windows"] as const) {
    const result = personnelIntervals({ ...base, windows: [{ startsAt: from, endsAt: to, isAvailable: true }],
      [negative]: negative === "windows" ? [{ startsAt: from, endsAt: to, isAvailable: true }, { startsAt: from, endsAt: to, isAvailable: false }] : [{ startsAt: from, endsAt: to }] });
    assert.deepEqual(result, []);
  }
  assert.deepEqual(personnelIntervals({ ...base, active: false, windows: [{ startsAt: from, endsAt: to, isAvailable: true }] }), []);
  assert.equal(personnelProfileSchema.safeParse({ name: "Person", role: "driver", identityKind: "individual", memberUserId: "staff" }).success, false);
});
test("temporary cover replaces regular allocation and restores it; partial coverage and duplicates require explicit resolution", () => {
  const regular: Allocation = { id: "r", crewId: "a", vehicleId: "truck", kind: "regular", startsAt: new Date("2040-01-01"), endsAt: null, replacesCrewId: null, removedAt: null };
  const cover: Allocation = { ...regular, id: "c", crewId: "b", kind: "temporary", startsAt: from, endsAt: to, replacesCrewId: "a" };
  assert.deepEqual(resolveRoster([regular, cover], ["truck"], from, to).map(r => r.crewId), ["b"]);
  assert.deepEqual(resolveRoster([regular, cover], ["truck"], to, new Date(+to + 3600000)).map(r => r.crewId), ["a"]);
  assert.deepEqual(resolveRoster([regular, cover], ["truck"], from, to, ["c"]), [{ crewId: "c", vehicleId: null, source: "manual" }]);
  assert.throws(() => resolveRoster([regular, { ...cover, startsAt: new Date(+from + 60000) }], ["truck"], from, to), /Partial/);
  assert.throws(() => resolveRoster([regular, { ...regular, id: "other", vehicleId: "van" }], ["truck", "van"], from, to), /Duplicate/);
  assert.throws(() => resolveRoster([], ["truck"], from, to, ["a", "a"]), /Duplicate/);
});
test("overnight and date-line timezone intervals use the actual occupied interval, not a UTC day", () => {
  const start = new Date("2040-06-05T05:30Z"), end = new Date("2040-06-05T07:30Z");
  const intervals = personnelIntervals({ ...base, from: start, to: end, windows: [{ startsAt: start, endsAt: end, isAvailable: true }] });
  assert.deepEqual(intervals, [{ startsAt: start, endsAt: end }]);
  const timezone = "Pacific/Auckland";
  const day = new Date("2040-06-05T12:00Z").getUTCDay();
  assert.ok(personnelIntervals({ ...base, timezone, from: new Date("2040-06-04T20:00Z"), to: new Date("2040-06-05T00:00Z"),
    weeklyHours: [{ day, start: "08:00", end: "12:00" }] }).length);
});
