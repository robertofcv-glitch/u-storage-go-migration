# Enviada: external settlement and reminders

Enviada displays the current revision, payment status, recent activity, and the payment and reminder actions. Ofertas y pagos remains the place to reconcile exceptions. A failed or incomplete finance read is not an unpaid status.

- **Sent offer.** A finance-authorized operator can record and verify external evidence in one operation, or verify a receipt that an authorized operator previously recorded. Exact, exception-free external settlement in this workflow records commercial acceptance against the sent revision. It does not create a customer decision, delivery event, or legal consent. Booking still requires an explicit, guarded command.
- **Advanced without sending.** The exception requires an audited administrative advance, a current immutable prepared revision with matching price, currency and agreed appointment, and a separate reference to evidence of the exact historical agreement. There must be no recorded send, payment window, or conflicting operational outcome. Settlement does not create a send, payment request, customer decision, service, or notification. It also keeps the advance in place while funds are present. Partial receipts still require reconciliation; duplicate, wrong-currency, excess and future-effective evidence cannot become verified money through that command.
- **Follow-up.** The send intent binds the selected purpose, exact text, recipient, channel and offer revision. Dispatch checks them again, along with payment and stage safeguards. A move follow-up has no payment link; for historical unsent quotes it is the only purpose available. Existing mailbox and outbound eligibility still apply. Opening WhatsApp prepares a manual share, not proof of contact or delivery.

## Deployment boundary

`migrations/0086_sent_quote_settlement.sql` updates the installed finance guards without backfilling historical records. It is exercised with guard-backed isolated PostgreSQL and is installed by the marker-verified local launch rehearsal. There is no production startup DDL. A separately approved database installation is required before using guided verification on another target. An older target still supports its existing record-only/legacy Finance paths; the new guided verification fails closed. Ordinary Publish does not install PostgreSQL functions.

## Missing payment setup: bounded recovery

### Available evidence and blocked commands

`finance` returns `adjustmentAvailability` independently of the original-offer
ledger. If either adjustment table or any declared column is absent, or its
read fails, `adjustments` and dependent `charges` are **null**, not empty arrays.
The original offer, original receipts, original-only totals and stored
cancellation/refund evidence remain readable. These are not a current
whole-agreement balance or a new refund entitlement.

Every dependent finance capability is false, the current refundable amount is
null, and the refund preview has no calculated entitlement. Manual financial
commands recheck adjustment storage under the quote lock, after authorization.
Booking eligibility also fails closed. Independent contact recording remains
available. Missing optional readiness alone is not a new global permission
gate: guided payment commands still authoritatively recheck the installed
settlement contract.

Missing settlement returns `QUOTE_PAYMENT_SETUP_REQUIRED` (503); incomplete
adjustment storage returns `QUOTE_ADJUSTMENTS_SETUP_REQUIRED` (503).
Spanish instructions explain that support must install reviewed setup and that
retrying cannot install it. A UUID support reference correlates the response to
`quote.read_failed`, its request ID, authored stage and the process-local
`databaseTargetReference` also logged at server startup. This reference is opaque
and contains no database URL, host, quote ID or customer information. Unexpected
read failures remain `technical`, not assumed missing setup.

The payment dialog retains the same idempotency key across setup recovery.
Following a setup rejection it offers **Verificar configuración**, rather than
inviting repeated payment submissions. A full payment never creates a booking;
existing audit, provider, duplicate, currency, amount and immutability guards
remain unchanged.

### Development preparation

`scripts/lib/quote-payment-preparation.mjs` builds one reviewed, bounded
transaction for the supported **development** database operation. It has no
connection-string CLI, startup invocation, Publish hook or production writer.
Do not use `scripts/run-migrations.ts`: it replays the full migration directory,
which is deliberately outside this repair.

Before an authorized development preparation:

1. Confirm the intended target with read-only catalogue metadata. The private
   loopback launch preview, managed workspace database and published database
   are distinct targets. Do not treat success in one as preparation of another.
2. Review installed receipt/full-payment guard definitions and their
   `md5(pg_get_functiondef(...))` hashes, enabled receipt trigger and the existing
   current-role authorization contract. No quote or payment rows are needed.
3. Only on the explicitly approved development target with these prerequisites,
   provide the reviewed hashes to `quotePaymentPreparation` and execute the
   resulting batch through the development database operation in one call.
   It installs only `0080_quote_price_adjustments.sql` and
   `0086_sent_quote_settlement.sql`; it never imports, updates or backfills
   customer/business rows.
4. The transaction rejects changed hashes, absent/changed authority contracts,
   a disabled or misbound receipt guard, or preexisting adjustment storage.
   The latter requires inspection, not blind overwriting of financial guards.
   A failure rolls back the whole batch. Re-running after success is deliberately
   refused rather than replacing existing guard definitions.
5. Before commit it checks the historical function, both settlement extensions
   and the two enabled adjustment guards. After commit, independently verify
   both adjustment tables/columns and the settlement capability. No receipt,
   payment verification, customer message or booking is a smoke test.

**Observed target distinction during this repair:** catalogue-only checks of
the workspace target found no historical settlement function, neither
settlement extension, neither adjustment table, and no
`platform_actor_has_permission(text,text)` helper; the base receipt trigger was
enabled. The published target also lacked both tables and all three settlement
capabilities, with its base receipt trigger enabled, but **did have** the
authority helper. These matching missing objects explain reproducible failure
paths; they do not identify the exact screenshot request. No screenshot
request/support reference was available for that attribution.

The bounded installer initially stopped on the workspace's missing
authorization prerequisite instead of silently installing the wider current-role
guard chain. The owner subsequently approved that **development-only** scope
extension. Catalogue hashes matched the reviewed predecessor, including the
exact commercial guard required by `0075`. A separate atomic, hash-checked
development operation applied only `0075_assisted_initial_owner.sql`,
`0076_current_platform_role_authority.sql` and
`0077_current_platform_role_guards.sql`; its current-role contract verified
before commit. No role allocations, grants or business records were changed.

The bounded payment transaction then applied `0080` and `0086` against the newly
verified authority contract and reviewed receipt/full-payment hashes. An
independent post-install catalogue check on that workspace target verified:

- all ORM-declared adjustment/refund columns;
- the current-role authorization guard contract;
- the historical-terms function and both settlement extensions;
- the correctly bound, enabled base receipt trigger;
- both correctly bound, enabled adjustment/refund triggers.

Every check returned true. No real quote, receipt, payment command or customer
message was used to verify preparation. The isolated guard-backed regressions
also verify missing prerequisites, drift refusal, rollback, idempotent recovery,
authorization and separation from booking.

This proves preparation of the **task workspace development target**, not a
future main-development target or production. Verify main-development schema
parity after merge before relying on Publish to carry the adjustment tables.
The local launch preview remains a separate rehearsal target; its existing
authorization-installation warnings are not evidence of managed-development
or published readiness and were not repaired by widening this task further.

### Separate production handoff

No production DDL or financial write was performed for this repair. Do not
point the development preparation batch at production. Ordinary Publish can
carry reviewed adjustment **tables/columns/indexes** from a prepared managed
development database, but it never carries these functions and triggers.

After separately confirming and approving the published target, technical
support must review installation of the `0086` settlement contract and the
`0080` adjustment guard function/triggers against that target's installed
prerequisites. Adjustment triggers must be installed only after their tables
exist. Support must verify exact guards/capabilities afterwards and preserve all
financial records and current-role authority. Do not promise that merging this
code, restarting the app or ordinary Publish alone repairs payment confirmation.
The owner need not run queries or test with a real payment.

## Advisory section reads

Enviada now reads the saved quote/current offer as required identity, then isolates
finance, guided-verification readiness, contacts, reminders, delivery/acceptance,
provider evidence, Toku diagnostics, email readiness, revision history and booking
eligibility. GET `sent-followup?section=<authored-section>` retries just that section
plus quote identity. All reads retain authorization and no-store caching. A
quote/revision change discards dependent forms/previews rather than merging old
evidence into a new agreement.

Unavailable sections have a concise advisory note, deliberate retry, an opaque
support reference, authored stage (`sent-finance`, `sent-contacts`, etc.) and
`setup`/`technical` classification. SQL/customer data is never included. A setup
classification is a troubleshooting category, **not proof that a migration is
missing**. Missing SQL functions (`42883`) are classified alongside missing
tables/columns and database access/read-only failures.

The Enviada ledger deliberately excludes contact, refund/adjustment and
operational projections. Its failed reads return no balances, receipts or payment
authority, and display unknown/unverified instead of unpaid or verified. Legacy
offers without a frozen snapshot also remain unknown rather than treating their
legacy collections as an empty modern ledger. Booking eligibility and guided
verification readiness do not block ordinary viewing or independent contact work.
An unavailable readiness check disables guided verification, not ordinary
evidence capture for a genuinely sent offer.

Read-only reminder previews require readable finance and delivery evidence, not
reminder history. Sending additionally requires readable reminder history for
duplicate protection. Email sending also needs approved email availability; that does
not block authorized manual WhatsApp work. Commands retain their quote lock,
current authority, exact agreement, duplicate/reference, ambiguous delivery,
funds, expiry and provider guards. Retrying a section never sends or settles.
Administrative **Enviada · sin enviar** remains unsent; it does not create
delivery, acceptance, a payment window, verified funds or booking authority.

### Earlier Enviada-only evidence and release handoff

The established code fault was all-or-nothing projection composition. A read-only
investigation of production error logs for 2026-11-19T00:32:35Z through
2026-11-20T00:32:35Z found no entries for the queried authored
`service.operation_failed` or `quote.read_failed` terms. Without a request time or
support reference the underlying production exception remains **unconfirmed**.
Renamed tables/functions in synthetic isolated tests demonstrate failure
containment and older-capability handling, not the state of the live database.

After merge, an owner-approved republish installs the code-level isolation,
advisory notes, retries and safe support references. It does not repair absent
production functions/triggers or authorize historical verification. No production
schema repair was established or performed for this change. If a new reference
identifies a required schema fault, first review and approve the exact bounded
repair on the intended target; ordinary republishing is not a function installer.
Useful degraded operation remains available until that approval.

Owner retest, without SQL or customer messages:

1. After the approved merge/republish, reload the affected quote and open Enviada.
2. Check the saved offer amount/revision and prepared document remain visible.
   For an administrative quote, confirm **sin enviar** is still shown; the
   document must not be labeled sent merely because the stage is Enviada.
3. If a section is unavailable, use its **Reintentar sección** once. Copy its
   support reference, section, classification and approximate time for support.
4. If Pagos is unavailable, check that funds/balance remain unverified, payment
   capture/verification and reminders are unavailable, while documents and
   otherwise-authorized contact work remain accessible. Do not verify funds merely
   to test this fix.
5. Open **Ofertas y pagos** if reconciliation is needed. Do not send reminders,
   recover provider events, confirm a booking or create a charge as a smoke test.
   A successful read is not evidence of delivery or payment.
