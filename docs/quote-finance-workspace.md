# Offers, payments and adjustments

## Supported financial paths

- Final offers retain the existing immutable revision, payment window and explicit
  send workflow. Provider email acceptance is shown as acceptance, not delivery
  or reading. No timestamp is inferred from preparation.
- Original payment verification uses the existing receipt ledger and separate
  finance permission. Additional-charge funds never satisfy the original offer
  or change service confirmation.
- Refunds retain cancellation, snapshotted policy, actual fees, super-admin
  approval and reserved-balance calculations. Authorization does not execute a
  transfer. Manual execution outcomes require a bank reference and evidence;
  processing must precede success. Failed reservations release the budget.
- Toku refunds continue through its existing authorized payments workspace and
  authenticated provider events. A manual status change cannot settle a Toku
  refund. Stripe/Toku are not configured, activated, or replaced by this feature.

## Additional charges

An authorized quote operator can prepare a positive, reasoned charge referencing
the current sent offer, quote customer and original currency. Its immutable
terms include a distinct ID, amount, concept, instructions and expiry. Preparation
does not debit a saved method, create a link or send a message.

The supported collection path is an evidence-backed manual bank transfer.
Explicit request generation creates an opaque read-only payment-instructions
URL; customer identity, internal evidence and receipt references are not exposed.
Opening the URL never reports collection or performs a charge. Optional external
manual links require authorization and evidence. Managed provider checkout hosts
must use their existing integration instead; this workflow does not project
Stripe/Toku settlement into additional charges.

Manual sending is recorded only after it occurred, with reference and evidence.
Receipts remain unverified until an authorized finance reviewer explicitly
verifies settlement. Partial allocations are supported within the charge's own
balance. Late, future, closed, excess and mismatched payments cannot be verified
here. Recorded evidence is retained for individual review.

Operations serialize on the same quote lock as the original ledger, persist
idempotency results and recheck current ownership, currency, closure and balances.
Bank receipt references cannot allocate the same transfer to both ledgers.
Additional money has no approved automatic refund formula. Cancellation involving
additional receipts therefore requires individual finance review rather than
applying the original-offer policy to new funds.
Late incoming receipts are retained after a cancellation request or closure.
The same quote lock rechecks those obligations before cancellation approval,
each manual or Toku refund authorization, and the final refund dispatch intent.
Any additional receipt blocks new approval/intent; evidence of a transfer already
in processing can still be recorded rather than hidden.

## Release and verification boundary

The additive migration `0023_quote_additional_charges.sql` contains the tables and
immutable evidence guards. Include it in the approved development/publish review;
ORM schema creation alone does not install trigger bodies. The launcher applies
it only to the marker-verified loopback rehearsal database. No restored source
or production migration, historical backfill, outbound activation or new provider
credentials are authorized by this work.

Isolated tests cover database guards, concurrency, ownership, currency, expiry,
independent original balances and refund reservations. Browser fixtures exercise
the real components with synthetic responses, not real signed-in customer or
provider-production sessions. Those require the separately approved rollout.
