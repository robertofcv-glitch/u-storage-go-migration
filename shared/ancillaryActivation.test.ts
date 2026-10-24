import test from "node:test";
import assert from "node:assert/strict";
import { fallbackAncillaryServices, hasAncillaryPrice, needsAncillaryActivationPrice } from "./ancillaryServices";

test("activation requires positive fixed pricing or a valid percentage", () => {
  const service = fallbackAncillaryServices()[0];
  for (const fixedAmount of [null, "0", "0.00", "-1", "1.234", "invalid"])
    assert.equal(hasAncillaryPrice({ ...service, pricingMode: "fixed", fixedAmount }), false);
  assert.equal(hasAncillaryPrice({ ...service, pricingMode: "fixed", fixedAmount: "45.50" }), true);
  for (const percentageRate of [null, "0", "101", "-1", "1.12345", "invalid"])
    assert.equal(hasAncillaryPrice({ ...service, pricingMode: "percentage", percentageRate }), false);
  assert.equal(hasAncillaryPrice({ ...service, pricingMode: "percentage", percentageRate: "7.25" }), true);
  assert.equal(hasAncillaryPrice(service), false, "Pending is not a configured price");
});

test("item pricing requires at least one active item and prices for every active item", () => {
  const service = { ...fallbackAncillaryServices()[1], pricingMode: "catalog" as const };
  const item = { id: "small", name: "Small", nameEs: "Chica", active: true, unitPrice: "25.50" };
  assert.equal(hasAncillaryPrice({ ...service, items: [] }), false);
  assert.equal(hasAncillaryPrice({ ...service, items: [item] }), true);
  assert.equal(hasAncillaryPrice({ ...service, items: [item, { ...item, id: "large", unitPrice: null }] }), false);
  assert.equal(hasAncillaryPrice({ ...service, items: [item, { ...item, id: "large", active: false, unitPrice: null }] }), true);
});

test("activation always requires pricing, including old request-only configurations", () => {
  const legacy = fallbackAncillaryServices()[0];
  assert.equal(needsAncillaryActivationPrice(legacy), true, "New unpriced activation is rejected");
  assert.equal(needsAncillaryActivationPrice(legacy, { ...legacy, active: false }), true);
  assert.equal(needsAncillaryActivationPrice(legacy, legacy), true, "Old request-only configuration does not authorize activation");
  assert.equal(needsAncillaryActivationPrice(legacy, { ...legacy, pricingMode: "fixed", fixedAmount: "45.50" }), true);
  assert.equal(needsAncillaryActivationPrice({ ...legacy, active: false, customerVisible: false }), false);
  assert.equal(needsAncillaryActivationPrice({ ...legacy, pricingMode: "fixed", fixedAmount: "45.50" }), false);
});
