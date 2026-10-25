import test from "node:test";
import assert from "node:assert/strict";
import { cityTimeContext, calendarDate, localInput, resolveLocalTime, localTimeCandidates, dayInZone, formatAppointment, formatCalendarDate } from "./cityTime";
import { formatDateOnly } from "./timezone";
import { requestedDayLabel } from "./quoteDateDisplay";

test("configured cities are required without Mexico City inference", () => {
  for (const city of [null, { id: "x", name: "City" }, { id: "x", name: "City", timezone: "Invalid/Zone" }])
    assert.throws(() => cityTimeContext(city), /Settings/);
  assert.deepEqual(cityTimeContext({ id: "c", name: "Cancún", timezone: "America/Cancun" }),
    { cityId: "c", city: "Cancún", timezone: "America/Cancun" });
});
test("Mexican zones and seasonal rules resolve the city wall clock, not the process zone", () => {
  for (const [zone, winter, summer] of [
    ["America/Mexico_City", 14, 14], ["America/Cancun", 13, 13],
    ["America/Hermosillo", 15, 15], ["America/Mazatlan", 15, 15],
    ["America/Tijuana", 16, 15], ["America/Matamoros", 14, 13],
  ] as const) {
    for (const [date, utcHour] of [["2030-01-15", winter], ["2030-07-15", summer]] as const) {
      const instant = resolveLocalTime(`${date}T08:00`, zone);
      assert.equal(instant.getUTCHours(), utcHour, zone);
      assert.equal(localInput(instant, zone), `${date}T08:00`);
    }
  }
});
test("gaps reject; repeated hours require explicit disambiguation", () => {
  assert.equal(localTimeCandidates("2030-03-10T02:30", "America/Tijuana").length, 0);
  assert.throws(() => resolveLocalTime("2030-03-10T02:30", "America/Tijuana"), /does not exist/);
  assert.equal(localTimeCandidates("2030-11-03T01:30", "America/Tijuana").length, 2);
  assert.throws(() => resolveLocalTime("2030-11-03T01:30", "America/Tijuana"), /occurs twice/);
  const earlier = resolveLocalTime("2030-11-03T01:30", "America/Tijuana", "earlier");
  const later = resolveLocalTime("2030-11-03T01:30", "America/Tijuana", "later");
  assert.equal(later.getTime() - earlier.getTime(), 3600_000);
  assert.equal(localInput(earlier, "America/Tijuana"), localInput(later, "America/Tijuana"));
});
test("midnight, cross-zone and multi-day intervals retain actual elapsed duration", () => {
  const pickup = resolveLocalTime("2030-07-15T23:30", "America/Tijuana");
  const arrival = new Date(pickup.getTime() + 30 * 3600_000);
  assert.equal(localInput(pickup, "America/Tijuana"), "2030-07-15T23:30");
  assert.equal(localInput(arrival, "America/Cancun"), "2030-07-17T07:30");
  assert.equal(dayInZone("2030-07-16T01:00Z", "America/Tijuana"), "2030-07-15");
});
test("date-only values and ES/EN appointment labels do not depend on viewer timezone", () => {
  const original = process.env.TZ;
  try {
    for (const viewer of ["UTC", "Asia/Tokyo", "America/Los_Angeles"]) {
      process.env.TZ = viewer;
      assert.equal(formatDateOnly("2030-07-15", { timezone: "America/Tijuana" }), "2030-07-15");
      assert.equal(requestedDayLabel({ moveDate: "2030-07-15T00:00:00.000Z" }, "en"), formatCalendarDate("2030-07-15", "en"));
      for (const lang of ["es", "en"] as const) {
        assert.match(formatAppointment("2030-07-15T23:30", { timezone: "America/Tijuana" }, lang), lang === "es" ? /revisión/ : /review/);
        const label = formatAppointment("2030-07-16T06:30Z", { city: "Tijuana", timezone: "America/Tijuana" }, lang);
        assert.match(label, /Tijuana.*15.*23:30.*America\/Tijuana/);
        assert.match(requestedDayLabel({ moveAvailabilityStart: "2030-07-15" }, lang), /15/);
      }
    }
  } finally { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; }
  for (const value of ["2030-02-30", "2030-1-01", "2030-07-15Z"]) assert.throws(() => calendarDate(value));
});
