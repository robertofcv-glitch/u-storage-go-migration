# Pre-quote confirmations

## Behavior

After a public guest or signed-in quote is successfully finalized, capture an
immutable Spanish receipt snapshot in the same transaction. English rendering
is retained only for synthetic future-language previews; see the
[branding and delivery review](communications-brand-review.md). Draft saves,
failed finalization, historical quotes and repeat submissions do not create new
messages. Quote ownership and email verification requirements are unchanged.

The email confirms receipt of the pre-quote only: it does not promise a final
price, a storage reservation, a confirmed move or payment. It includes the folio,
customer name/email/phone when saved, origin/destination, requested availability
and ranked preferred dates, inventory item names and quantities, requested
service/add-on names (including catalog item quantities), and customer notes.
Optional empty sections are omitted. Dates are explicitly **not confirmed**;
there is no invented response deadline. The Spanish introduction is:
“Recibimos tu pre-cotización. Nuestro equipo revisará los detalles y se pondrá en contacto contigo.”
English conveys the same commitment. Replies use the dedicated U-Storage
Go support mailbox. The existing Gmail transport creates a quote-linked inbox
ticket and preserves the automated message and subsequent human replies.

Communications → Automated Communications shows the system-managed ES/EN
templates, actual email readiness, queue counts and WhatsApp draft. WhatsApp is
always `not_configured`: no provider calls or activation controls. A connected
provider and its required template approvals are separate work.

## Snapshot and privacy contract

The successful public `/api/quotes/:id/submit` transaction (also used by the
authenticated `/api/quotes/:id/link-user` alias) reads the saved quote, inventory,
service links and validated ancillary selections. It projects only names and
quantities, then renders and inserts the receipt before committing. Submission
body overrides are not an alternate data source. Draft saving and legacy
one-step quote creation do not gain notification eligibility.

The outbox continues storing `to`, `language`, `subject`, `text`, and `html`;
no new column, raw private snapshot or payload migration is needed. The worker
sends the stored HTML, never re-reads edited quote/catalog values or re-renders
old payloads. Existing payloads retain their original content. Conflict-ignore
and quote-row locking preserve one receipt identity per quote/channel, including
concurrent retries. Held historical payloads are not enriched or replayed.

Excluded: inventory notes (their authorship may be internal), staff/admin notes,
review/contact-outcome evidence, prices/estimates, storage unit/contract/payment
metadata, catalog descriptions, prices and internal IDs. Customer `clientNotes`
are included verbatim as escaped text. Single-pass interpolation prevents
customer-provided `{{placeholders}}` from being interpreted; all body HTML is
escaped and subject CR/LF is removed.

The Automated Communications preview uses the same ES/EN templates and explains
the optional section placeholders. It is a template illustration, not evidence
that any customer message was dispatched.

## Schema preparation and next owner publish

The only production addition is `pre_quote_notifications`, its primary/unique
identity and pending index. `pre-quote-notifications.sql` is atomic and additive;
no historical backfill, quote updates or service activation.

`PRE_QUOTE_SCHEMA_APPROVAL` must equal the reviewed SQL SHA-256:

`ee4af49f4466b8cca930090cefcf7b802835559607028f981457aff449dd4c56`

Startup may create the absent table only in production, existing-platform mode,
with fresh-launch mode off and this exact approval/digest. Partial table drift
fails closed; an existing complete table needs no DDL. The next owner-initiated
publish applies it, and logs `quote.notification_schema` with `ready`.

The local preview launcher adds the same table only to its explicitly loopback,
marker-verified rehearsal database. It never applies it to the restored source.
The SQL is included in the server build. Removing the approval prevents automatic
DDL, not delivery: delivery remains controlled by existing mailbox/launch gates.

If schema preparation is unavailable, preserve quote capture, explicitly log the
blocked notification and show schema-not-ready in the communications panel.
No historical catch-up is attempted.

## Delivery controls

Keep MIGRATION_MODE, provider/store activation, dedicated mailbox verification,
transactional policy, controlled-recipient and general-release approvals intact.
This feature does not reconnect Gmail or approve outbound activation.

- If email is not approved at submission, its receipt is `held`. Enabling Gmail
  later does **not** replay held receipts.
- Approved new receipts enter `pending` and expire after 24 hours.
- A post-response wakeup and 30-second worker process eligible email only.
  Multiple instances claim separate rows with `FOR UPDATE SKIP LOCKED`.
- For Autoscale recovery while no user requests arrive, the approved scheduler
  can POST `/api/internal/workers/pre-quote-notifications` with the existing
  worker token in `x-worker-authorization`. Never place the token in a URL.
- Sending uses the existing durable Gmail transport with a stable quote/channel
  operation identity. Accepted means provider acceptance, not delivered/read.
- Uncertain provider outcomes or stale claims become `review`, never blind
  retries. Expired receipts and WhatsApp drafts are never dispatched.
- The general business pool remains read-only. The narrowly used outbox worker
  writer cannot grant other routes write scope.

## Verification limits

Isolated tests cover capture on successful finalization, retry/concurrency
deduplication, atomic rollback, paused and expired states, ambiguous acceptance,
schema approval/drift, safe bilingual rendering and inert WhatsApp. Fake provider
acceptance is not evidence of actual Gmail acceptance or customer delivery.

Production receipt creation and real Gmail round-trip require the owner publish
and separately approved mailbox activation. No real customer send is performed
as part of development verification.

See [the quote-email verification report](quote-email-verification.md) for the
recipient/sender matrix, tested boundaries and readiness evidence.
