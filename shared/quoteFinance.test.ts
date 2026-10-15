import assert from "node:assert/strict";
import test from "node:test";
import { paymentDeadline, refundCalculation } from "./quoteFinance";

test("deadline uses elapsed hours, explicit service instant and half-open urgent boundary", () => {
  const sent = new Date("2026-10-15T16:00:00Z");
  assert.equal(paymentDeadline(sent, new Date("2026-10-20T15:00:00Z")).toISOString(), "2026-10-17T16:00:00.000Z");
  assert.equal(paymentDeadline(sent, new Date("2026-10-16T22:00:00Z")).toISOString(), "2026-10-15T22:00:00.000Z");
  assert.equal(paymentDeadline(sent, new Date("2026-10-16T13:00:00-07:00")).toISOString(), "2026-10-15T20:00:00.000Z");
  assert.throws(() => paymentDeadline(sent, new Date("2026-10-16T16:00:00Z")), /Urgent/);
  assert.throws(() => paymentDeadline(sent, new Date("2026-10-16T00:00:00Z")), /Urgent/);
  assert.throws(() => paymentDeadline(sent, new Date("invalid")), /Urgent/);
  assert.equal(paymentDeadline(new Date("2026-10-31T12:00:00-07:00"), new Date("2026-11-03T12:00:00-08:00")).toISOString(), "2026-11-02T19:00:00.000Z");
});
const base = { paid: "10000.00", total: "10000.00", fee: "300.00", alreadyReturned: "0.00", taxes: "1379.31", currency: "MXN",
  fullyPaidAt: new Date("2040-01-01T12:00:00Z"), requestedAt: new Date("2040-01-01T13:00:00Z"), serviceStart: new Date("2040-01-10T12:00:00Z") };
test("refund grace, exact 24-hour boundary, fee order and remaining cap", () => {
  assert.equal(refundCalculation(base).eligible, "9700.00");
  assert.equal(refundCalculation({ ...base, requestedAt: new Date("2040-01-02T12:00:00Z") }).eligible, "4700.00");
  assert.equal(refundCalculation({ ...base, requestedAt: new Date("2040-01-02T12:00:00Z"), alreadyReturned: "2000.00" }).eligible, "2700.00");
  assert.equal(refundCalculation({ ...base, alreadyReturned: "9800.00" }).eligible, "0.00");
  assert.throws(() => refundCalculation({ ...base, fee: "10000.01" }), /evidence/);
});
test("48-hour proximity overrides grace at equality; tax is included, not deducted twice", () => {
  const atCutoff = refundCalculation({ ...base, serviceStart: new Date("2040-01-03T13:00:00Z") });
  assert.equal(atCutoff.eligible, "0.00");
  assert.equal(atCutoff.band, "within_48h");
  assert.equal(atCutoff.taxes, "1379.31");
  assert.equal(refundCalculation({ ...base, serviceStart: new Date("2040-01-03T13:00:00.001Z") }).eligible, "9700.00");
});
