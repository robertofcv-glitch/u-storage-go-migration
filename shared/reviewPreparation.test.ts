import test from "node:test";
import assert from "node:assert/strict";
import { preparationDraftSchema, reviewEstimateHistory, serviceDayProblem, reconcileInclusiveTotal, requestedAgreementSchedule, priceDateDraft, archivedContractDraft } from "./reviewPreparation";
import { ancillaryBreakdown, fallbackAncillaryServices } from "./ancillaryServices";

test("preparation drafts allow incomplete work but reject injected evidence and identities", () => {
  assert.deepEqual(preparationDraftSchema.parse({ subtotal: "", termsConfirmed: false, pricingReason: "Call pending" }),
    { subtotal: "", termsConfirmed: false, pricingReason: "Call pending" });
  for (const key of ["checks", "acceptedAt", "customerAcknowledgedAt", "quoteReviewVersion", "actorId"])
    assert.equal(preparationDraftSchema.safeParse({ [key]: "forged" }).success, false);
});
test("price/date payloads exclude archived contracts and all collection configuration without fabricating approval", () => {
  const draft = { amount: "1000.00", agreedServiceStart: "2035-07-16T09:00", terms: "Historical terms",
    exclusions: "Historical exception", termsConfirmed: false, policyVersion: "old",
    paymentInstructions: "Old account", paymentAuthorization: "", paymentProvider: "existing",
    hostedUrl: "", linkVerification: "" };
  assert.deepEqual(priceDateDraft(draft), { amount: "1000.00", agreedServiceStart: "2035-07-16T09:00" });
  assert.deepEqual(archivedContractDraft(draft), { terms: draft.terms, exclusions: draft.exclusions,
    policyVersion: "old", termsConfirmed: false });
  assert.deepEqual(archivedContractDraft({}), {});
});
test("original, previous and current estimates remain separate while pricing is stale", () => {
  const old = { low: "100", high: "200", currency: "MXN" };
  const previous = { low: "150", high: "250", currency: "MXN" };
  assert.deepEqual(reviewEstimateHistory({ estimatedCost: null, estimatedCostHigh: null,
    finalReview: { estimateHistory: { original: old, previous, staleChanges: ["inventory"] } } }),
  { original: old, previous, current: { low: null, high: null, currency: "MXN" }, staleChanges: ["inventory"] });
});
test("agreed service day uses service timezone rather than UTC or the browser timezone", () => {
  const q = { moveAvailabilityStart: "2030-10-01", moveAvailabilityEnd: "2030-10-03", blockedMoveDates: ["2030-10-02"] };
  assert.equal(serviceDayProblem(q, new Date("2030-10-02T02:00:00Z"), "America/Mexico_City"), null);
  assert.match(serviceDayProblem(q, new Date("2030-10-02T15:00:00Z"), "America/Mexico_City")!, /blocked/);
  assert.match(serviceDayProblem(q, new Date("2030-10-04T15:00:00Z"), "America/Mexico_City")!, /outside/);
  assert.match(serviceDayProblem(q, new Date("2030-10-03T15:00:00Z"), "Invalid/Timezone")!, /timezone/);
});

test("explicit inclusive totals reconcile using existing additions, never charging twice", () => {
  const fixed = { ...fallbackAncillaryServices()[0], pricingMode: "fixed" as const, fixedAmount: "200.00", currency: "MXN" as const };
  const percent = { ...fixed, id: "percentage", pricingMode: "percentage" as const, percentageRate: "16" };
  const result = reconcileInclusiveTotal("1360.00", "MXN", [fixed, percent]);
  assert.equal(result.serviceAmount, "1000.00");
  assert.equal(result.addOnTotal, "360.00");
  assert.equal(result.subtotal, "1360.00");
  assert.deepEqual(ancillaryBreakdown([fixed, percent], "MXN", result.serviceAmount), {
    baseSubtotal: result.baseSubtotal, currency: result.currency,
    lines: result.lines, addOnTotal: result.addOnTotal, subtotal: result.subtotal,
  });
  assert.equal(reconcileInclusiveTotal("1250.01", "MXN", []).serviceAmount, "1250.01");
  for (const amount of ["", "0", "abc", "-1", "100"])
    assert.throws(() => reconcileInclusiveTotal(amount, "MXN", [fixed]));
  assert.throws(() => reconcileInclusiveTotal("1200", "USD", [fixed]), /currency/);
  assert.throws(() => reconcileInclusiveTotal("1200", "MXN", [fixed, fixed]), /Duplicate/);
  // 100% rounded catalog additions permit only even cent totals; do not invent a penny.
  assert.throws(() => reconcileInclusiveTotal("1.01", "MXN", [{ ...percent, percentageRate: "100" }]), /reconcile/);
  const catalog = { ...fixed, id: "catalog", pricingMode: "catalog" as const,
    items: [{ id: "box", name: "Box", nameEs: "Caja", unitPrice: "35.25", active: true }],
    itemQuantities: { box: 2 } };
  const catalogTotal = reconcileInclusiveTotal("1270.50", "MXN", [fixed, catalog]);
  assert.equal(catalogTotal.serviceAmount, "1000.00");
  assert.equal(catalogTotal.lines[1].itemLines[0].quantity, 2);
});

test("requested days, windows and exact clocks never manufacture an appointment", () => {
  const q = { moveDate: new Date("2030-07-16T00:00:00Z"), preferredMoveDates: ["2030-07-16"],
    finalReview: { details: { agreedHours: "" } } };
  const zone = "America/Mexico_City";
  assert.equal(requestedAgreementSchedule(q, zone).requestedDate, "2030-07-16");
  assert.equal(requestedAgreementSchedule(q, zone).proposedLocal, null);
  assert.equal(requestedAgreementSchedule({ ...q, finalReview: { details: { agreedHours: "09:00" } } }, zone).proposedLocal, "2030-07-16T09:00");
  assert.equal(requestedAgreementSchedule({ ...q, finalReview: { details: { agreedHours: "09:00–13:00" } } }, zone).proposedLocal, null);
  assert.equal(requestedAgreementSchedule({ ...q, moveDate: null, moveAvailabilityStart: "2030-07-16",
    moveAvailabilityEnd: "2030-07-20" }, zone).proposedLocal, null);
  assert.equal(requestedAgreementSchedule({ ...q, moveDate: new Date("2030-07-16T20:00:00Z") }, zone).requestedDate, null);
  assert.equal(requestedAgreementSchedule(q, "").timezone, null);
  const repeated = { moveDate: "2030-11-03", finalReview: { details: { agreedHours: "01:30" } } };
  assert.equal(requestedAgreementSchedule(repeated, "America/Los_Angeles").proposedLocal, null);
  assert.equal(requestedAgreementSchedule({ ...repeated, moveDate: "2030-03-10",
    finalReview: { details: { agreedHours: "02:30" } } }, "America/Los_Angeles").proposedLocal, null);
});
