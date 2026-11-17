import test from "node:test";
import assert from "node:assert/strict";
import { inferOriginCity, reviewDefaultCity, type SchedulingCity } from "./inferOriginCity";

const cities: SchedulingCity[] = [
  { id: "mx", name: "Ciudad de México", stateCode: "CDMX", countryCode: "MX", timezone: "America/Mexico_City" },
  { id: "tj", name: "Tijuana", state: "Baja California", countryCode: "MX", timezone: "America/Tijuana" },
  { id: "cn", name: "Cancún", countryCode: "MX", timezone: "America/Cancun" },
];
test("calendar infers exact origin city from formatted pickup/branch addresses", () => {
  assert.equal(inferOriginCity(cities, "Sucursal Centro, Centro, 06000 CDMX, México")?.id, "mx");
  assert.equal(inferOriginCity(cities, "Calle 1, Tijuana, Baja California, México")?.id, "tj");
  assert.equal(inferOriginCity(cities, "Sucursal, Cancun, México")?.id, "cn");
  assert.equal(inferOriginCity(cities, "Calle Tijuana 100, Centro, México"), undefined, "street names are not cities");
  assert.equal(inferOriginCity(cities, ""), undefined);
});
test("structured place evidence outranks address tokens and scopes duplicate city names", () => {
  const duplicates = [...cities, { id: "other", name: "Tijuana", countryCode: "US", timezone: "America/Chicago" }];
  assert.equal(inferOriginCity(duplicates, "Sucursal, Tijuana", { locality: "Tijuana", country_short: "MX", administrative_area_level_1: "Baja California" })?.id, "tj");
  assert.equal(inferOriginCity(duplicates, "Sucursal, Tijuana"), undefined);
  assert.equal(inferOriginCity(cities, "Sucursal, Tijuana", { locality: "Cancún", country_short: "MX" })?.id, "cn");
  assert.equal(inferOriginCity(cities, "Sucursal, Centro", { locality: "Cuauhtémoc", administrative_area_level_1: "Ciudad de México", country_short: "MX" })?.id, "mx");
});
test("unrecognized, conflicting and unconfigured origins never receive a guessed timezone", () => {
  assert.equal(inferOriginCity(cities, "Calle, Unknown"), undefined);
  assert.equal(inferOriginCity(cities, "Calle, Tijuana", { locality: "Tijuana", country_short: "MX", administrative_area_level_1: "Sonora" }), undefined);
  assert.equal(inferOriginCity([{ id: "none", name: "Cancún", timezone: null }], "Calle, Cancún")?.timezone, null);
  assert.equal(inferOriginCity(cities, "Sucursal, Tijuana, Cancún"), undefined);
});

test("staff review default requires a unique active Mexico City with a valid timezone", () => {
  assert.equal(reviewDefaultCity(cities)?.id, "mx");
  assert.equal(inferOriginCity(cities, "Unknown address"), undefined, "public/calendar inference is unchanged");
  assert.equal(reviewDefaultCity(cities.slice(1)), undefined);
  assert.equal(reviewDefaultCity([{ ...cities[0], isActive: false }]), undefined);
  assert.equal(reviewDefaultCity([{ ...cities[0], timezone: "Invalid/Zone" }]), undefined);
  assert.equal(reviewDefaultCity([{ ...cities[0], countryCode: "US" }]), undefined);
  assert.equal(reviewDefaultCity([...cities, { ...cities[0], id: "duplicate", isActive: false }]), undefined);
  assert.equal(reviewDefaultCity([{ ...cities[0], name: "Mexico City" }])?.id, "mx");
  assert.equal(reviewDefaultCity([{ ...cities[0], name: "CDMX" }])?.id, "mx");
});
