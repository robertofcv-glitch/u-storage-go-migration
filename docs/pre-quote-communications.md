# Pre-quote confirmations

## Behavior

After a public guest or signed-in quote is successfully finalized, capture an
immutable bilingual receipt snapshot in the same transaction. Draft saves,
failed finalization, historical quotes and repeat submissions do not create new
messages. Quote ownership and email verification requirements are unchanged.

The email confirms receipt of the pre-quote only: it does not promise a final
price, a storage reservation, a confirmed move or payment. It includes the folio,
origin/destination and availability window. Replies use the dedicated U-Storage
Go support mailbox. The existing Gmail transport creates a quote-linked inbox
ticket and preserves the automated message and subsequent human replies.

Communications → Automated Communications shows the system-managed ES/EN
templates, actual email readiness, queue counts and WhatsApp draft. WhatsApp is
always `not_configured`: no provider calls or activation controls. A connected
provider and its required template approvals are separate work.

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
