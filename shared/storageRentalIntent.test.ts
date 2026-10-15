import test from "node:test";
import assert from "node:assert/strict";
import { storageRentalIntentForQuote } from "./storageRentalIntent";
import { validQuoteSubmission } from "./quoteSubmission";

const draft = {
  fromAddress: "Synthetic origin",
  toAddress: "Synthetic storage branch",
  homeSize: "medium",
  contactEmail: "synthetic@example.test",
  moveAvailabilityStart: "2035-02-01",
  moveAvailabilityEnd: "2035-02-01",
  preferredMoveDates: ["2035-02-01"],
  blockedMoveDates: [],
  storageMoveType: "into_storage",
  storageContractStatus: "needs_unit",
};
const inventory = [{ quantity: 13 }];

test("continuing without a storage unit records a valid no-reservation choice", () => {
  for (const unit of [null, undefined, {}, { code: "" }]) {
    const intent = storageRentalIntentForQuote("needs_unit", unit);
    assert.equal(intent, "no_reservation");
    assert.equal(validQuoteSubmission({ ...draft, storageRentalIntent: intent }, inventory, true), true);
  }
});

test("selecting a storage unit preserves reservation intent, not reservation confirmation", () => {
  const intent = storageRentalIntentForQuote("needs_unit", { code: "synthetic-unit" });
  assert.equal(intent, "reserve");
  assert.equal(validQuoteSubmission({ ...draft, storageRentalIntent: intent }, inventory, true), true);
  assert.equal(storageRentalIntentForQuote("existing", { code: "synthetic-unit" }), "no_reservation");
  assert.equal(storageRentalIntentForQuote(null, null), "no_reservation");
});

test("submission still rejects missing decisions, dates, email and inventory", () => {
  assert.equal(validQuoteSubmission({ ...draft, storageRentalIntent: null }, inventory, true), false);
  const ready = { ...draft, storageRentalIntent: storageRentalIntentForQuote("needs_unit", null) };
  assert.equal(validQuoteSubmission({ ...ready, contactEmail: "" }, inventory, true), false);
  assert.equal(validQuoteSubmission({ ...ready, moveAvailabilityStart: null }, inventory, true), false);
  assert.equal(validQuoteSubmission(ready, [], true), false);
});
