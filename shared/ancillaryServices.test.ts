import test from "node:test";
import assert from "node:assert/strict";
import { ancillaryBreakdown, ancillaryConfigInput, fallbackAncillaryServices, selectedAncillaryIds, restoreAncillaryIds, canonicalAncillaryIds, ancillarySummarySelections } from "./ancillaryServices";
import { insertQuoteSchema } from "./schema";

test("legacy meanings, explicit mapping, and duplicate flag/catalog selections", () => {
  const catalog = fallbackAncillaryServices();
  assert.deepEqual(catalog.map(s => s.legacyFlag), ["needsInsurance", "needsBox", "needsPacking", "needsUnpacking"]);
  catalog[0].legacyAliases = ["old-insurance"];
  assert.deepEqual(selectedAncillaryIds({ needsInsurance: true, finalReview: { ancillarySelections: [catalog[0]] } },
    catalog, ["old-insurance", catalog[0].id]), [catalog[0].id]);
  assert.ok(catalog.every(s => s.fixedAmount === null && s.pricingMode === "review"));
});
test("explicit draft selections and removals override stale flags and frozen labels", () => {
  const catalog = fallbackAncillaryServices();
  catalog[0].legacyAliases = ["reviewed-old-id"];
  const old = { needsInsurance: true, finalReview: { ancillarySelections: [catalog[0]] } };
  assert.deepEqual(restoreAncillaryIds({ ...old, addOnIds: [] }, catalog), []);
  assert.deepEqual(restoreAncillaryIds({ ...old, addOnIds: [catalog[1].id] }, catalog), [catalog[1].id]);
  assert.deepEqual(restoreAncillaryIds(old, catalog), [catalog[0].id]);
  assert.deepEqual(canonicalAncillaryIds(["reviewed-old-id", catalog[0].id, "unknown"], catalog), [catalog[0].id, "unknown"]);
});
test("summaries count exact saved aliases and flags once, preserving reviewed labels and separating storage", () => {
  const insurance = { ...fallbackAncillaryServices()[0], name: "Reviewed protection", legacyAliases: ["old-id"] };
  const result = ancillarySummarySelections({ needsInsurance: true, storageOption: "need",
    quoteAddOns: [{ addOn: { id: "old-id", nameEn: "Old label" } }],
    finalReview: { ancillarySelections: [insurance, insurance] } });
  assert.equal(result.length, 1);
  assert.equal(result[0].name, "Reviewed protection");
  assert.equal(result[0].pricingMode, "review");
  assert.equal(result[0].fixedAmount, null);
});
test("minor-unit pricing, explicit zero, unknown items, currency and malformed money", () => {
  const [a, b] = fallbackAncillaryServices();
  const fixed = { ...b, pricingMode: "fixed" as const, fixedAmount: "0.10" };
  const result = ancillaryBreakdown([a, fixed], "MXN", "10.01", { [a.id]: "0.20" });
  assert.equal(result.subtotal, "10.31");
  assert.equal(result.addOnTotal, "0.30");
  assert.ok(result.lines.every(s => s.quantity === 1));
  assert.equal(ancillaryBreakdown([a], "USD", "100", { [a.id]: "0" }).lines[0].currency, "USD");
  assert.throws(() => ancillaryBreakdown([a], "MXN", "10", {}), /Explicit price/);
  assert.throws(() => ancillaryBreakdown([fixed], "USD", "10", {}), /currency/);
  for (const amount of ["1.001", "-1", "1e2", "", "NaN", "Infinity", "100000000"])
    assert.throws(() => ancillaryBreakdown([a], "MXN", "10", { [a.id]: amount }));
  assert.throws(() => ancillaryBreakdown([fixed, fixed], "MXN", "10", {}), /Duplicate/);
  assert.throws(() => ancillaryBreakdown([fixed], "MXN", "10", { unknown: "1" }), /Unexpected/);
});
test("fixed pricing cannot promote absent, zero or sample values without explicit valid configuration", () => {
  const [service] = fallbackAncillaryServices();
  const { id, version, ...config } = service;
  assert.ok(ancillaryConfigInput.safeParse(config).success);
  for (const fixedAmount of [null, "0", "-1", "12.345", "Infinity"])
    assert.equal(ancillaryConfigInput.safeParse({ ...config, pricingMode: "fixed", fixedAmount }).success, false);
  assert.equal(ancillaryConfigInput.safeParse({ ...config, fixedAmount: "50" }).success, false);
});
test("customer quote inserts cannot inject reviewed ancillary scope or review versions", () => {
  const parsed = insertQuoteSchema.parse({
    fromAddress: "Origin", toAddress: "Destination", homeSize: "medium",
    finalReview: { ancillarySelections: [{ id: "staff-only" }] }, quoteReviewVersion: 100,
  }) as any;
  assert.equal(parsed.finalReview, undefined);
  assert.equal(parsed.quoteReviewVersion, undefined);
});
