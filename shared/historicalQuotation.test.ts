import test from "node:test";
import assert from "node:assert/strict";
import { pastServiceDate, historicalQuotationWarning, historicalCatchup, elapsedDateBlocks } from "./historicalQuotation";

test("past service detection uses the actual instant without interpreting missing dates as historical", () => {
  const now = Date.parse("2026-11-15T20:00:00Z");
  assert.equal(pastServiceDate("2026-11-15T13:59:00-06:00", now), true);
  assert.equal(pastServiceDate(new Date(now), now), true);
  assert.equal(pastServiceDate("2026-11-15T14:01:00-06:00", now), false);
  for (const value of [null, undefined, "", "invalid", 0])
    assert.equal(pastServiceDate(value, now), false);
});

test("historical warnings explicitly deny payment and completion evidence", () => {
  assert.match(historicalQuotationWarning.es, /no acredita servicio realizado, pago ni aceptación/);
  assert.match(historicalQuotationWarning.en, /does not establish service completion, payment or customer acceptance/);
});

test("the temporary switch allows elapsed dates and restores strict time checks when disabled", () => {
  const previous = historicalCatchup.enabled;
  const now = new Date("2026-11-15T20:00:00Z");
  try {
    historicalCatchup.enabled = true;
    assert.equal(elapsedDateBlocks("2020-01-01T00:00:00Z", now), false);
    historicalCatchup.enabled = false;
    assert.equal(elapsedDateBlocks("2020-01-01T00:00:00Z", now), true);
    assert.equal(elapsedDateBlocks(now, now), true);
    assert.equal(elapsedDateBlocks("2030-01-01T00:00:00Z", now), false);
  } finally { historicalCatchup.enabled = previous; }
});
