# Enviada: external settlement and reminders

Enviada displays the current revision, payment status, recent activity, and the payment and reminder actions. Ofertas y pagos remains the place to reconcile exceptions. A failed or incomplete finance read is not an unpaid status.

- **Sent offer.** A finance-authorized operator can record and verify external evidence in one operation, or verify a receipt that an authorized operator previously recorded. Exact, exception-free external settlement in this workflow records commercial acceptance against the sent revision. It does not create a customer decision, delivery event, or legal consent. Booking still requires an explicit, guarded command.
- **Advanced without sending.** The exception requires an audited administrative advance, a current immutable prepared revision with matching price, currency and agreed appointment, and a separate reference to evidence of the exact historical agreement. There must be no recorded send, payment window, or conflicting operational outcome. Settlement does not create a send, payment request, customer decision, service, or notification. It also keeps the advance in place while funds are present. Partial receipts still require reconciliation; duplicate, wrong-currency, excess and future-effective evidence cannot become verified money through that command.
- **Follow-up.** The send intent binds the selected purpose, exact text, recipient, channel and offer revision. Dispatch checks them again, along with payment and stage safeguards. A move follow-up has no payment link; for historical unsent quotes it is the only purpose available. Existing mailbox and outbound eligibility still apply. Opening WhatsApp prepares a manual share, not proof of contact or delivery.

## Deployment boundary

### Historical manual-payment dates

The separately approved development repair adds
`migrations/0090_manual_payment_dates.sql` after `0086`. With historical
catch-up enabled, the explicit **Marcar como pagada** command accepts past
payment timestamps, including timestamps before quote creation or sending and
timestamps outside an expired offer window. It records the entered `effectiveAt`
separately from the current `recordedAt` and verification time. Supporting
documents remain optional. An existing receipt keeps its immutable original date.

The database independently requires an exact, same-actor manual attestation for
that receipt, current offer, full amount, currency and payment timestamp. It does
not relax ordinary receipt verification or Toku/provider evidence. Future dates,
permissions, cancellations, superseded offers, duplicate references and excess
funds remain protected. Turning historical catch-up off stops creating the
historical-date acknowledgement needed for this timing exception.

Missing settlement/date functions produce a setup-specific error with no payment
write; retrying does not install anything. This repair is tested and prepared
only in isolated/local development. There is no production startup installer,
payment backfill or provider activation. Production function installation needs
separate approval; normal Publish does not transfer these functions or triggers.

`migrations/0086_sent_quote_settlement.sql` updates the installed finance guards without backfilling historical records. It is exercised with guard-backed isolated PostgreSQL and is installed by the marker-verified local launch rehearsal. There is no production startup DDL. A separately approved database installation is required before using guided verification on another target. An older target still supports its existing record-only/legacy Finance paths; the new guided verification fails closed. Ordinary Publish does not install PostgreSQL functions.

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

### Production evidence and release handoff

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
