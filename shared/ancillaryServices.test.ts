import test from "node:test";
import assert from "node:assert/strict";
import { ancillaryBreakdown, ancillaryConfigInput, fallbackAncillaryServices, selectedAncillaryIds } from "./ancillaryServices";
import { insertQuoteSchema } from "./schema";

test("legacy meanings, explicit mapping, and duplicate flag/catalog selections", () => {
  const catalog = fallbackAncillaryServices();
  assert.deepEqual(catalog.map(s => s.legacyFlag), ["needsInsurance", "needsBox", "needsPacking", "needsUnpacking"]);
  catalog[0].legacyAliases = ["old-insurance"];
  assert.deepEqual(selectedAncillaryIds({ needsInsurance: true, finalReview: { ancillarySelections: [catalog[0]] } },
    catalog, ["old-insurance", catalog[0].id]), [catalog[0].id]);
  assert.ok(catalog.every(s => s.fixedAmount === null && s.pricingMode === "review"));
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
