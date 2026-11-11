# Manual estimate confirmation

## Behavior

In **En revisión → Estimación**, an eligible saved range is not an approved
estimate. **Estimación confirmada / Estimate confirmed** explicitly approves the
exact saved calculation and saved address/inventory inputs. The approval records
the reviewer and time and can be withdrawn without deleting the calculation.

A successful recalculation always needs a fresh approval, including when the
amounts stay the same. A failed requested refresh blocks approval until a new
successful calculation. Changing estimate-driving inputs withdraws approval;
restoring those inputs does not restore it.

Price/date confirmation and new offer preparation/sending require both an
eligible range and manual approval. Sent/paid commitments keep their existing
immutable contract.

Metric chips beneath the range describe its saved estimate, not reserved trucks
or crew. Original metrics use the same historical projection as the customer
estimate; missing historical values are omitted. Current unsaved inventory and
today's fleet configuration never fill historical gaps.

## After merge and an owner-managed republish

Use a disposable unsent review quote. No SQL is required. Do not send a customer
message or complete a payment as part of this check.

1. Open **En revisión → Estimación**. Confirm the saved range and available
   truck, cargadores, hours, item, kg and m³ chips appear together. A historical
   quote may omit unknown chips rather than show zero.
2. Keep an eligible saved range without recalculating. Check **Estimación
   confirmada**, reload, and confirm the step shows the reviewer and saved time.
3. Uncheck it, navigate away and back, then check it again. The range and request
   data must stay unchanged. Price/date confirmation must be blocked while unchecked.
4. Deliberately recalculate. Confirm the range/chips update together and the
   estimate section remains open and pending until checked again, even if the
   range is identical.
5. Change and save inventory or an address. Confirm approval is invalidated.
   Restoring the earlier inputs must not silently restore approval.
6. At phone width, verify chips wrap without horizontal scrolling. Switch the
   interface language to check both checkbox labels.
7. Open an existing sent/paid offer read-only. Its original amount, document and
   commitment must be unchanged; do not resend it.

## Automated verification

Run only affected tests with the existing browser lock and isolated,
outbound-paused fixtures, plus `npm run check`:

```sh
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs \
  shared/estimateEvidence.test.ts shared/reviewPreparation.test.ts \
  server/services/finalOffers.db.test.ts server/services/serviceOperations.db.test.ts \
  server/reviewJourney.integration.test.ts server/reviewJourney.browser.test.ts \
  client/src/components/quote/GuidedReviewFlow.browser.test.ts
```

The browser checks use synthetic API evidence and the real review components.
They do not sign in with a real staff account or send real customer messages.
