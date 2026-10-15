# Future TOKU adapter contract — no implementation or activation

This extends `quote-lifecycle-payment-migration.md`, not the approved financial
policy. TOKU is not installed, configured or contacted by this work. Existing
Stripe/manual paths stay intact. Provider-specific endpoints, signature
algorithm/header names, settlement events, enabled Mexican payment methods and
refund capabilities must be confirmed from current merchant documentation and
approved sandbox evidence; do not invent them from this contract.

## Identities and authority

- Immutable local request identity:
  `(quoteId, offerRevisionId, policyVersion, requestPurpose, requestVersion)`.
  Pin integer minor-unit amount, exact currency, customer acknowledgment,
  expiry/timezone and merchant/environment. Never reuse an expired/superseded
  identity; a new offer/request receives a new identity.
- Persist request creation intent and stable outbound idempotency key before
  transport. Bind opaque TOKU request/transaction IDs uniquely to that identity.
  A timeout is an unknown result requiring lookup, not permission to create a
  second request. No charge or service creation from a browser redirect.
- Only verified authoritative webhook/reconciliation evidence can establish
  TOKU paid status. Checkout success, customer claims, receipt upload and API
  request creation are not payment authority. Domain confirmation uses the same
  full quoted-currency payment and acknowledgment gate as every other path.

## Signed event ingestion and reconciliation

1. Receive the raw request body with strict size/content limits. Verify the
   provider's documented signature, key identity and replay/timestamp rules
   before trusting parsed business fields. Support audited key rotation.
   Never log signatures, credentials or unnecessary payment/customer data.
2. Persist the authenticated envelope to a durable inbox, uniquely keyed by
   `(provider, merchant, environment, eventId)`. Retain payload digest.
   Same ID/same digest is a replay; same ID/different digest is quarantined.
   Return acknowledgment only after durable acceptance; processing retries
   must be safe after process failure.
3. Fetch authoritative transaction/request status where required by the
   documented contract. Match account/environment, local request identity,
   revision, amount, currency, settlement time and status. Conflicting,
   unallocated, partial, overpaid, late or reversed money goes to finance review.
4. Serialize allocation and confirmation on the quote lock. Atomically write
   verified receipt/allocation, processing result and domain handoff intent.
   Event ID and transaction/allocation uniqueness protect different event IDs
   describing the same transaction. Out-of-order events must not downgrade or
   repeat a settled milestone.
5. Reconcile interrupted/replayed/unknown events and request creation by original
   identity. Independently reconcile provider settlement reports with local
   receipts/refunds by currency, including external failures and webhook
   downtime. Exceptions have named owners, evidence and approved retry/escalation.
   Reconciliation never auto-refunds or reallocates to another opportunity.

## Expiration, refunds and environment boundary

- Server-side checkout eligibility denies at the exact deadline and after
  cancellation, loss, revision replacement or satisfaction, without depending on
  a worker tick. Request provider deactivation idempotently; persist
  requested/completed/error/unknown and reconcile actual provider state.
  Provider links may still accept money after application expiry: retain those
  receipts for review, never reactivate the sale or drop the payment.
- Refund requests need immutable cancellation/approved obligation, authorized
  approver, amount/currency, actual fee evidence and a stable refund key.
  Distinguish approved, processing, succeeded, failed and unknown. Partial
  refunds reduce the remaining obligation only on authoritative success.
  Enforce the settled-funds/approved-obligation cap under concurrency.
  Refunds never erase collected revenue or historical confirmation.
- Isolate sandbox/live keys, merchants, IDs, inboxes and requests. A sandbox event
  cannot settle a live request. No fallback between environments.
- Before authorized sandbox testing: approve credentials flow, supported methods,
  settlement definition, webhook verification fixtures, duplicate/reordered
  events, replay/key rotation, outage recovery, expiry/deactivation and partial
  refunds. Use synthetic customers; no live external delivery or provider calls
  in the normal isolated test suite.
- Before live activation: separate owner/finance approval of merchant/methods,
  customer disclosures, reconciliation balances, refund authority, observability,
  stop/recovery plan and sandbox results. A merged adapter or task acceptance
  is not permission for live sends, charges, refunds, production writes or
  publishing. CFDI work remains foundations-only; no fiscal issuance implied.
