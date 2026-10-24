import test from "node:test";
import assert from "node:assert/strict";
import { blockStarts, boundedRange, coversInterval, dailyBlocks, localBoundary, mergeIntervals, nextDate, resolveVehicleIntervals, schedulePatternSchema, subtractIntervals, type VehiclePattern } from "./vehicleAvailability";

const timezone = "America/Mexico_City";
const day = "2040-01-02"; // Monday
const at = (time: string, date = day) => localBoundary(date, time, timezone);
const interval = (start: string, end: string) => ({ startsAt: at(start), endsAt: at(end) });
const pattern: VehiclePattern = { baseline: "available", weekdays: [1, 2, 3, 4, 5], blockCount: 3, closingTime: "17:00", effectiveFrom: day };
const resolve = (change = {}) => resolveVehicleIntervals({ active: true, pattern, timezone, from: at("00:00"), to: at("00:00", nextDate(day)), windows: [], reservations: [], closures: [], ...change });

test("all block patterns have explicit contiguous ordered boundaries and validated close", () => {
  for (const count of [1, 2, 3] as const) {
    const blocks = dailyBlocks(day, { ...pattern, blockCount: count }, timezone);
    assert.equal(blocks.length, count);
    assert.equal(+blocks[0].startsAt, +at("08:00"));
    assert.equal(+blocks.at(-1)!.endsAt, +at("17:00"));
    blocks.slice(1).forEach((x, i) => assert.equal(+x.startsAt, +blocks[i].endsAt));
    assert.equal(blockStarts(count).length, count);
  }
  assert.throws(() => schedulePatternSchema.parse({ ...pattern, closingTime: "15:00" }));
  assert.throws(() => schedulePatternSchema.parse({ ...pattern, closingTime: "25:00" }));
  assert.throws(() => schedulePatternSchema.parse({ ...pattern, effectiveFrom: "2040-02-31" }));
  assert.throws(() => schedulePatternSchema.parse({ ...pattern, weekdays: [1, 1] }));
});
test("unconfigured and normally unavailable never grant implicit openings; weekdays and effective date apply", () => {
  assert.deepEqual(resolve({ pattern: null }), []);
  assert.deepEqual(resolve({ pattern: { ...pattern, baseline: "unavailable" } }), []);
  assert.deepEqual(resolve({ pattern: { ...pattern, weekdays: [0] } }), []);
  assert.deepEqual(resolve({ pattern: { ...pattern, effectiveFrom: nextDate(day) } }), []);
  assert.ok(coversInterval(resolve(), at("08:00"), at("17:00")));
  assert.deepEqual(resolve({ active: false, windows: [{ ...interval("00:00", "23:59"), isAvailable: true }] }), []);
});
test("negative legacy intervals, company closure and reservations always beat positives", () => {
  const rows = resolve({ windows: [{ ...interval("08:00", "19:00"), isAvailable: true }, { ...interval("10:00", "11:00"), isAvailable: false }],
    closures: [interval("12:00", "13:00")], reservations: [interval("15:00", "16:00")] });
  for (const [s, e] of [["10:00", "11:00"], ["12:00", "13:00"], ["15:00", "16:00"], ["08:00", "19:00"]]) assert.equal(coversInterval(rows, at(s), at(e)), false);
  assert.ok(coversInterval(rows, at("08:00"), at("10:00")));
  assert.ok(coversInterval(rows, at("16:00"), at("19:00")));
});
test("partial gaps cannot be bridged but touching half-open boundaries can", () => {
  const rows = [interval("08:00", "11:30"), interval("11:30", "13:00"), interval("13:01", "17:00")];
  assert.equal(mergeIntervals(rows).length, 2);
  assert.ok(coversInterval(rows, at("08:00"), at("13:00")));
  assert.equal(coversInterval(rows, at("08:00"), at("17:00")), false);
  assert.equal(coversInterval(rows, at("08:00"), at("08:00")), false);
  assert.deepEqual(subtractIntervals([interval("08:00", "13:00")], [interval("13:00", "15:00")]), [interval("08:00", "13:00")]);
});
test("overnight and multi-day windows require uninterrupted actual coverage", () => {
  const from = at("16:00"), to = at("09:00", nextDate(day));
  const rows = resolveVehicleIntervals({ active: true, pattern, timezone, from, to, windows: [], closures: [], reservations: [] });
  assert.equal(coversInterval(rows, from, to), false);
  const legacy = resolveVehicleIntervals({ active: true, pattern: null, timezone, from, to, windows: [{ startsAt: from, endsAt: to, isAvailable: true }], closures: [], reservations: [] });
  assert.ok(coversInterval(legacy, from, to));
});
test("local calendar date stepping handles DST and invalid boundaries explicitly", () => {
  const zone = "America/New_York";
  assert.equal(+localBoundary("2040-03-12", "00:00", zone) - +localBoundary("2040-03-11", "00:00", zone), 23 * 3600000);
  assert.throws(() => localBoundary("2040-03-11", "02:30", zone), /does not exist/);
  const blocks = dailyBlocks("2040-11-04", pattern, zone);
  assert.equal(+blocks.at(-1)!.endsAt - +blocks[0].startsAt, 9 * 3600000);
  assert.equal(nextDate("2040-02-28"), "2040-02-29");
  assert.throws(() => boundedRange(new Date("bad"), new Date()));
  assert.throws(() => boundedRange(at("00:00"), at("00:00", nextDate(day, 63))));
});
