import test from "node:test";
import assert from "node:assert/strict";
import { configuredAppointmentCity, resolveAppointmentInput } from "./cityAppointments";

test("server rejects unconfigured city ownership without inferring a zone", async () => {
  for (const city of [null, { id: "origin", name: "Origin", countryId: "country", timezone: null },
    { id: "origin", name: "Origin", countryId: "country", timezone: "Not/AZone" },
    { id: "origin", name: "Origin", countryId: "country", timezone: "America/Cancun", isActive: false }]) {
    const tx = { query: { cities: { findFirst: async () => city }, countries: { findFirst: async () => ({ isActive: true }) } } };
    await assert.rejects(configuredAppointmentCity(tx, "origin"), /Settings.*Cities/);
  }
});
test("server wall-clock contract rejects gaps/repeats and contradictory instants, preserving explicit evidence", () => {
  const timezone = "America/Tijuana";
  assert.throws(() => resolveAppointmentInput({ local: "2030-03-10T02:30", timezone }), /does not exist/);
  assert.throws(() => resolveAppointmentInput({ local: "2030-11-03T01:30", timezone }), /occurs twice/);
  const earlier = resolveAppointmentInput({ local: "2030-11-03T01:30", timezone, disambiguation: "earlier" });
  const later = resolveAppointmentInput({ local: "2030-11-03T01:30", timezone, disambiguation: "later" });
  assert.equal(+later - +earlier, 3600_000);
  assert.throws(() => resolveAppointmentInput({ local: "2030-11-03T01:30", instant: earlier.toISOString(), timezone, disambiguation: "later" }), /disagree/);
  assert.throws(() => resolveAppointmentInput({ instant: "2030-07-15T23:30", timezone }), /explicit/);
  const precise = "2030-07-16T06:30:22.123Z";
  assert.equal(resolveAppointmentInput({ instant: precise, timezone }).toISOString(), precise);
});
