import test from "node:test";
import assert from "node:assert/strict";
import { ancillaryBreakdown, ancillaryConfigInput, fallbackAncillaryServices, selectedAncillaryIds, restoreAncillaryIds, canonicalAncillaryIds, ancillarySummarySelections } from "./ancillaryServices";
import { insertQuoteSchema } from "./schema";

test("legacy meanings, explicit mapping, and duplicate flag/catalog selections", () => {
  const catalog = fallbackAncillaryServices();
  assert.deepEqual(catalog.map(s => s.legacyFlag), ["needsInsurance", "needsBox", null, null]);
  assert.deepEqual(catalog.map(s => s.nameEs), ["Seguro adicional", "Cajas", "Servicio de desarmado y empaque", "Servicio de Acomodo"]);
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
test("minor-unit fixed pricing, pending configuration, currency and malformed money", () => {
  const [a, b] = fallbackAncillaryServices();
  const fixed = { ...b, pricingMode: "fixed" as const, fixedAmount: "0.10" };
  const configured = { ...a, pricingMode: "fixed" as const, fixedAmount: "0.20" };
  const result = ancillaryBreakdown([configured, fixed], "MXN", "10.01", {});
  assert.equal(result.subtotal, "10.31");
  assert.equal(result.addOnTotal, "0.30");
  assert.ok(result.lines.every(s => s.quantity === 1));
  assert.throws(() => ancillaryBreakdown([a], "MXN", "100", { [a.id]: "0" }), /configuration/);
  assert.throws(() => ancillaryBreakdown([a], "MXN", "10", {}), /Explicit price/);
  assert.throws(() => ancillaryBreakdown([fixed], "USD", "10", {}), /currency/);
  for (const amount of ["1.001", "-1", "1e2", "", "NaN", "Infinity", "100000000"])
    assert.throws(() => ancillaryBreakdown([a], "MXN", "10", { [a.id]: amount }));
  assert.throws(() => ancillaryBreakdown([fixed, fixed], "MXN", "10", {}), /Duplicate/);
  assert.throws(() => ancillaryBreakdown([fixed], "MXN", "10", { unknown: "1" }), /Unexpected/);
});
test("percentage has a non-compounding pre-tax base and rounds half up in minor units", () => {
  const [s] = fallbackAncillaryServices();
  const a = { ...s, pricingMode: "percentage" as const, percentageRate: "12.3456" };
  const b = { ...a, id: "another", percentageRate: "5" };
  const result = ancillaryBreakdown([a, b], "MXN", "100.01");
  assert.equal(result.lines[0].amount, "12.35");
  assert.equal(result.lines[1].amount, "5.00");
  assert.equal(result.subtotal, "117.36");
  assert.equal(result.lines[0].percentageBase, "100.01");
  assert.equal(ancillaryBreakdown([b], "MXN", "0.10").lines[0].amount, "0.01");
  assert.equal(ancillaryBreakdown([b], "MXN", "200").lines[0].amount, "10.00");
});
test("catalog uses current member prices, strict integer quantities, and freezes exact item arithmetic", () => {
  const service = { ...fallbackAncillaryServices()[1], pricingMode: "catalog" as const,
    items: [{ id: "small", name: "Small", nameEs: "Chica", unitPrice: "0.10", active: true },
      { id: "large", name: "Large", nameEs: "Grande", unitPrice: "12.34", active: true }],
    itemQuantities: { small: 3, large: 2 } };
  const result = ancillaryBreakdown([service], "MXN", "100");
  assert.equal(result.addOnTotal, "24.98");
  assert.equal(result.lines[0].itemLines?.[0].amount, "0.30");
  assert.deepEqual(result.lines[0].itemQuantities, { small: 3, large: 2 });
  for (const quantity of [-1, 0, 1.5, 10000, NaN, Infinity, "2"])
    assert.throws(() => ancillaryBreakdown([{ ...service, itemQuantities: { small: quantity } as any }], "MXN", "100"));
  for (const patch of [{ itemQuantities: {} }, { itemQuantities: { unknown: 1 } },
    { items: service.items.map(i => ({ ...i, active: false })) },
    { items: service.items.map(i => ({ ...i, unitPrice: null })) }])
    assert.throws(() => ancillaryBreakdown([{ ...service, ...patch }], "MXN", "100"));
  assert.throws(() => ancillaryBreakdown([service], "USD", "100"), /currency/);
  assert.throws(() => ancillaryBreakdown([service], "MXN", "100", {}, { unknown: {} }), /Unexpected/);
});
test("pricing schema validates rate bounds, item identity and approved nonzero unit prices", () => {
  const { id, version, ...s } = fallbackAncillaryServices()[0];
  for (const percentageRate of [null, "0", "100.0001", "-1", "1e2", "1.23456"])
    assert.equal(ancillaryConfigInput.safeParse({ ...s, pricingMode: "percentage", percentageRate }).success, false);
  assert.ok(ancillaryConfigInput.safeParse({ ...s, pricingMode: "percentage", percentageRate: "2.5" }).success);
  const item = { id: "a", name: "A", nameEs: "A", active: true, unitPrice: null };
  assert.ok(ancillaryConfigInput.safeParse({ ...s, pricingMode: "catalog", items: [item] }).success);
  assert.equal(ancillaryConfigInput.safeParse({ ...s, pricingMode: "catalog", items: [item, item] }).success, false);
  assert.equal(ancillaryConfigInput.safeParse({ ...s, pricingMode: "catalog", items: [{ ...item, unitPrice: "0" }] }).success, false);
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
