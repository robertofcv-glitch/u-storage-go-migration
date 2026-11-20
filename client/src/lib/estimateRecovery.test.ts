import test from "node:test";
import assert from "node:assert/strict";
import { estimateFailure, estimateFailureMessage, verifiedEstimate } from "./estimateRecovery";
import { draftAddressReview, restoredAddressPlaceId } from "@shared/quoteAddressSelection";

test("draft selections remain bound to exact addresses and never infer legacy confirmation", () => {
  const input = { fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
    fromPlaceId: "selected-origin", toPlaceId: "selected-destination" };
  const quote = { ...input, finalReview: draftAddressReview(input) };
  assert.equal(restoredAddressPlaceId(quote, "from"), input.fromPlaceId);
  assert.equal(restoredAddressPlaceId(quote, "to"), input.toPlaceId);
  const edited = { ...quote, fromAddress: "Edited origin", finalReview: draftAddressReview({ fromAddress: "Edited origin" }, quote) };
  assert.equal(restoredAddressPlaceId(edited, "from"), undefined);
  assert.equal(restoredAddressPlaceId(edited, "to"), input.toPlaceId);
  const cleared = { ...quote, finalReview: draftAddressReview({ fromPlaceId: null }, quote) };
  assert.equal(restoredAddressPlaceId(cleared, "from"), undefined);
  assert.equal(restoredAddressPlaceId({ ...quote, fromAddress: "Changed without matching metadata" }, "from"), undefined);
  assert.equal(restoredAddressPlaceId({ fromAddress: input.fromAddress }, "from"), undefined);
  assert.equal(restoredAddressPlaceId({ finalReview: { endpointIdentities: { fromPlaceId: "unpaired" } } }, "from"), undefined);
  assert.equal(restoredAddressPlaceId({ ...quote, finalReview: { endpointIdentities: { fromPlaceId: input.fromPlaceId } } }, "from"), undefined);
  assert.equal(draftAddressReview({ fromPlaceId: "invalid id\nprivate" }, quote).endpointIdentities.fromPlaceId, null);
  assert.equal(draftAddressReview({}, { ...quote, finalReview: { ...quote.finalReview, otherEvidence: { retained: true } } }).otherEvidence.retained, true);
  assert.match(estimateFailureMessage(estimateFailure(400, { code: "ESTIMATE_ADDRESS_SELECTION_REQUIRED" }, new Headers()), true), /Detalles.*se conservan/);
});

test("estimate retry timing uses both Retry-After forms, then valid body metadata, without inventing a time", () => {
  const now = Date.parse("2026-10-26T16:00:00Z");
  for (const value of ["120", "Mon, 26 Oct 2026 16:02:00 GMT"]) {
    assert.equal(estimateFailure(429, { retryAt: "invalid" }, new Headers({ "Retry-After": value }), now).retryAt, "2026-10-26T16:02:00.000Z");
  }
  assert.equal(estimateFailure(429, { retryAt: "2026-10-26T16:02:00Z" }, new Headers({ "Retry-After": "bad" }), now).retryAt, "2026-10-26T16:02:00.000Z");
  assert.equal(estimateFailure(503, {}, new Headers(), now).retryAt, undefined);
  assert.equal(estimateFailure(503, {}, new Headers({ "Retry-After": "9".repeat(400) }), now).retryAt, undefined);
  assert.equal(estimateFailure(500, { supportReference: "contact@example.test" }, new Headers()).reference, undefined);
});

test("status and stable code distinguish protection, allowances, access, routing, input and unknown failures bilingually", () => {
  for (const [status, code, kind] of [[503, "QUOTE_BUDGET_UNAVAILABLE", "protection"], [429, "", "allowance"],
    [403, "REQUEST_DENIED", "access"], [401, "", "access"], [503, "NOT_CONFIGURED", "route"], [422, "NO_ROUTE", "route"],
    [413, "QUOTE_BUDGET_INPUT", "input"], [500, "", "unavailable"], [0, "", "unavailable"], [200, "", "unavailable"]] as const) {
    const failure = estimateFailure(status, { code }, new Headers());
    assert.equal(failure.kind, kind);
    for (const es of [false, true]) {
      const message = estimateFailureMessage(failure, es);
      assert.match(message, es ? /se conservan/ : /preserved/);
      if (kind === "unavailable") assert.match(message, es ? /no necesitas cambiar/ : /do not need to change/);
    }
  }
});

test("never accept stale/default/malformed route evidence or invalid prices as a successful estimate", () => {
  const good = { distanceSource: "google_maps", distanceKm: 0, durationMinutes: 0,
    trafficDepartureTime: "2026-10-27T14:00:00Z", trafficTimeZone: "America/Mexico_City",
    estimatedCost: { low: 1, high: 2, currency: "MXN" }, truckRecommendation: {} };
  assert.equal(verifiedEstimate(good), true);
  for (const bad of [null, {}, { ...good, distanceSource: "default" }, { ...good, distanceSource: "stored" },
    { ...good, distanceKm: -1 }, { ...good, durationMinutes: NaN }, { ...good, distanceKm: Infinity },
    { ...good, trafficDepartureTime: "invalid" }, { ...good, trafficTimeZone: "invalid" },
    { ...good, trafficDepartureTime: "2026-10-27T15:00:00Z" }, { ...good, trafficDepartureTime: "2026-10-31T14:00:00Z" },
    { ...good, estimatedCost: null }, { ...good, estimatedCost: { low: 3, high: 2 } }]) assert.equal(verifiedEstimate(bad), false);
});
