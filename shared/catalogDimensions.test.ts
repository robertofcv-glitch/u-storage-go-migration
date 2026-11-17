import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  SUGGESTED_CATEGORY_DIMENSIONS, SUGGESTED_TRUCK_DIMENSIONS, normalizeCategoryDimensionPatch, normalizeTruckDimensionPatch,
  normalizeMeasuredItemPatch, parseDimensionInput, dimensionValue, formatDimensionTriple, describeDimensionIssues,
} from "./catalogDimensions";

const migration = readFileSync("migrations/0085_item_truck_dimensions.sql", "utf8");

test("the reviewed migration carries exactly the shared suggested values", () => {
  for (const [key, dims] of Object.entries(SUGGESTED_CATEGORY_DIMENSIONS)) {
    assert.ok(migration.includes(`('${key}', ${dims.lengthM}, ${dims.widthM}, ${dims.heightM}, ${dims.mustStayUpright})`), key);
  }
  for (const [name, dims] of Object.entries(SUGGESTED_TRUCK_DIMENSIONS)) {
    const door = (value: string | null) => value ?? "NULL::numeric";
    assert.ok(migration.includes(`('${name}', ${dims.cargoLengthM}, ${dims.cargoWidthM}, ${dims.cargoHeightM}, ${door(dims.doorWidthM)}, ${door(dims.doorHeightM)})`), name);
  }
  // Only never-prepared rows are filled; no quotes, offers or assignments are touched.
  assert.equal((migration.match(/[ct]\.dimensions_source IS NULL/g) ?? []).length, 2);
  assert.doesNotMatch(migration, /\b(quotes|quote_offer|dispatch_assignments|partner_vehicles|city_truck_pricing)\b/);
  assert.doesNotMatch(migration, /DROP|DELETE|TRUNCATE/i);
});

test("size-specific categories have suggestions; generic ones stay blank", () => {
  for (const key of ["sofas_large", "sofas_medium", "beds_large", "beds_medium", "beds_small", "appliances_large",
    "storage", "tv_grande", "tables", "exercise", "outdoor"]) assert.ok(SUGGESTED_CATEGORY_DIMENSIONS[key], key);
  for (const key of ["boxes", "chairs", "other"]) assert.equal(SUGGESTED_CATEGORY_DIMENSIONS[key], undefined, key);
  assert.deepEqual(Object.keys(SUGGESTED_TRUCK_DIMENSIONS), ["0.75 Ton", "1.5 Ton", "2.5 Ton", "3.5 Ton", "5 Ton", "10 Ton"]);
});

test("suggested truck cargo boxes are consistent with the seeded volume capacities", () => {
  const seed = readFileSync("server/seed.ts", "utf8");
  const capacities = new Map([...seed.matchAll(/\{ name: '([\d.]+ Ton)', nameEs: '[^']+', capacityTons: '[\d.]+', capacityKg: \d+, capacityM3: '([\d.]+)'/g)]
    .map(match => [match[1], Number(match[2])]));
  assert.equal(capacities.size, 6);
  let previous = 0;
  for (const [name, dims] of Object.entries(SUGGESTED_TRUCK_DIMENSIONS)) {
    const volume = Number(dims.cargoLengthM) * Number(dims.cargoWidthM) * Number(dims.cargoHeightM);
    const capacity = capacities.get(name)!;
    assert.ok(volume <= capacity && volume >= capacity * 0.7, `${name}: ${volume} vs ${capacity}`);
    assert.ok(volume > previous, `${name} grows with capacity`);
    previous = volume;
  }
  assert.equal(SUGGESTED_TRUCK_DIMENSIONS["0.75 Ton"].cargoLengthM, "2.40");
});

test("dimension inputs must be positive metres within sensible maximums", () => {
  assert.deepEqual(parseDimensionInput("x", "", 10), { ok: true, value: null });
  assert.deepEqual(parseDimensionInput("x", null, 10), { ok: true, value: null });
  assert.deepEqual(parseDimensionInput("x", "2.4", 10), { ok: true, value: "2.40" });
  assert.deepEqual(parseDimensionInput("x", 1.234, 10), { ok: true, value: "1.23" });
  for (const bad of ["0", "-1", "abc", "1e3", "2,4", 0, -2, Number.NaN, true, {}]) {
    assert.equal(parseDimensionInput("x", bad, 10).ok, false, String(bad));
  }
  assert.equal(parseDimensionInput("x", "0.001", 10).ok, false);
  assert.equal(parseDimensionInput("x", "10.01", 10).ok, false);
  assert.equal(parseDimensionInput("x", "10", 10).ok, true);
});

test("category patches validate only provided keys and mark admin edits", () => {
  assert.deepEqual(normalizeCategoryDimensionPatch({ isActive: false }), { ok: true, patch: {}, touched: false });
  const patch = normalizeCategoryDimensionPatch({ estLengthM: "3", estWidthM: "", estHeightM: null, mustStayUpright: true });
  assert.deepEqual(patch, { ok: true, touched: true, patch: { estLengthM: "3.00", estWidthM: null, estHeightM: null, mustStayUpright: true, dimensionsSource: "admin" } });
  const bad = normalizeCategoryDimensionPatch({ estLengthM: "-1", mustStayUpright: "yes" });
  assert.equal(bad.ok, false);
  if (!bad.ok) {
    assert.deepEqual(bad.issues.map(issue => issue.field), ["estLengthM", "mustStayUpright"]);
    assert.match(describeDimensionIssues(bad.issues), /^estLengthM must be a positive number of metres; mustStayUpright/);
  }
});

test("truck patches keep doors within the cargo opening, including stored values", () => {
  assert.equal(normalizeTruckDimensionPatch({ cargoWidthM: "1.8", doorWidthM: "1.7" }).ok, true);
  const wide = normalizeTruckDimensionPatch({ doorWidthM: "2.0" }, { cargoWidthM: "1.80" });
  assert.equal(wide.ok, false);
  if (!wide.ok) assert.deepEqual(wide.issues.map(issue => issue.field), ["doorWidthM"]);
  const tall = normalizeTruckDimensionPatch({ cargoHeightM: "1.5" }, { doorHeightM: "1.70" });
  assert.equal(tall.ok, false);
  assert.equal(normalizeTruckDimensionPatch({ cargoWidthM: "5" }).ok, false);
  assert.equal(normalizeTruckDimensionPatch({ cargoLengthM: "16" }).ok, false);
  const ok = normalizeTruckDimensionPatch({ cargoLengthM: "3", doorWidthM: "" });
  assert.deepEqual(ok, { ok: true, touched: true, patch: { cargoLengthM: "3.00", doorWidthM: null, dimensionsSource: "admin" } });
});

test("measured item patches never set a source marker", () => {
  assert.deepEqual(normalizeMeasuredItemPatch({ quantity: 2 }), { ok: true, patch: {}, touched: false });
  assert.deepEqual(normalizeMeasuredItemPatch({ measuredLengthM: "2.1" }), { ok: true, touched: true, patch: { measuredLengthM: "2.10" } });
  assert.equal(normalizeMeasuredItemPatch({ measuredHeightM: "11" }).ok, false);
});

test("stored values are read null-safely and formatted for summaries", () => {
  assert.equal(dimensionValue(null), null);
  assert.equal(dimensionValue(""), null);
  assert.equal(dimensionValue("0"), null);
  assert.equal(dimensionValue("2.40"), 2.4);
  assert.equal(formatDimensionTriple(["3.00", "1.80", "1.90"], "es"), "3.0 × 1.8 × 1.9 m");
  assert.equal(formatDimensionTriple(["2.40", null, "1.50"], "en"), "2.4 × — × 1.5 m");
  assert.equal(formatDimensionTriple([null, undefined, ""], "es"), null);
});
