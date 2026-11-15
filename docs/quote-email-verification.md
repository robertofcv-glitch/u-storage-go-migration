# Quote email verification

## Visual quotation and manual WhatsApp changes

**Owner-approved initial mode:** the quotation is usable without a map while
the new provider account is activated, and also if the integration fails.
Geoapify integration is prepared but **disabled by default**. No account, API or
paid subscription has been activated. Google route results are not reused to
create a retained image: its temporary coordinate caching exception does not
establish permission to retain derived PNGs indefinitely in frozen emails.
Removing the basemap would not solve that restriction.

For a separately approved future activation, server configuration requires
`GEOAPIFY_ROUTE_IMAGES_ENABLED=true`, `GEOAPIFY_ROUTE_IMAGES_APPROVED=true` and
`GEOAPIFY_API_KEY` stored as a secret. These were **not set** during implementation.
Outbound-pause protection still takes precedence. Confirm commercial/overage
terms and the treatment of customer locations before enabling anything.

The adapter independently geocodes addresses, obtains a driving route and PNG
from Geoapify, and stores the image/hash with the new revision. Requests have
time/size limits, no redirects and no automatic retries. A shared rolling ledger
limits this app to five generation attempts per 24 hours and one per minute;
these are generation limits, not a guarantee about the provider's credit billing
or usage by other applications on the same account. Missing configuration, quota,
ambiguous geocoding, invalid geometry, timeout or provider failure leaves the
explicit text fallback. Address text is always present, even with a PNG.

An image or fallback is frozen once. Later activation/recovery never replaces a
prepared/sent revision or its PDF. A new authorized preparation is required.
Provider lookup runs outside the quote transaction; the review and contact are
checked again under the lock before freezing. The email transport embeds the
hash-verified PNG via CID and never fetches an image URL during message rendering.

Source reviewed 2026-11-13:
https://developers.google.com/maps/documentation/routes/policies

New communication version 5 freezes a Spanish public presentation alongside its
revision. Previous versions keep their renderers and original PDF bytes. Customer
and administrator-test HTML use that same presentation and the same stored PDF.
The customer view uses an allowlisted commercial snapshot, not calculation,
pricing-justification, review or staff-authorization data.

Customer recipient and internal test recipient are distinct, fully visible and
not shortened on mobile. The server compares frozen contact fields and the
confirmation's recipient binding before customer delivery. A contact change
requires the existing authorized contact/review flow, never a silent replacement.

Manual WhatsApp requires an accepted, current, unexpired final offer in Enviada.
The server normalizes only explicit valid international numbers, without guessing
a country or correcting obsolete prefixes. The preview binds the exact message,
recipient and URL to a hash; opening/copying checks it again. These reads never
create send, delivery, reading, acceptance, payment or booking evidence.
Messages contain a greeting, public folio and secure `/quote-access?reference=…`
link, not private quote IDs, contact query parameters, payment tokens or addresses.
The existing verified-email access path remains authoritative and restores the
owner's Personal/Empresa destination; company membership alone does not grant
another customer's quotation.

### Owner verification guide after integration

This is a manual acceptance guide for the owner after merging and republishing,
not an instruction for automated tests to publish or send live messages.

1. Use a dedicated test quotation whose customer email and international phone
   you control. Do not use a real customer's quotation for this check.
2. Prepare a **new** reviewed revision. Historical preparations are intentionally
   not restyled or rewritten.
3. Open **Revisar correo**. Check the full name/email in “Enviar cotización a”,
   folio, revision, total/currency, origin-local appointment/validity, route text,
   scope and PDF. With the current disabled configuration, expect the explicit fallback.
4. Check “Enviar prueba a” shows your own administrator name and verified email.
   Use **Enviarme prueba**, not **Enviar correo**. This does not contact the
   customer or advance the quotation.
5. Inspect the actual received test in Gmail, Outlook and iPhone Mail, including
   a narrow 320–430 px display, enlarged text and blocked images. Check the plain
   text alternative and exact attached PDF. Browser layout/MIME tests do **not**
   certify real email-client compatibility.
6. WhatsApp remains disabled until the dedicated final offer has genuinely been
   sent and is still current. Only the owner may authorize that separate customer
   send to their own test contact; do not send to a real customer for validation.
7. On that sent test offer, choose **Compartir WhatsApp**. Compare the complete
   name/international phone and preview message, then choose **Abrir WhatsApp**.
   Stop in the composer **without sending**. Try **Copiar mensaje** if the app
   does not open. Opening/copying must not alter the commercial stage.
8. Open the safe link with the authorized identity and again with a different
   identity. Verify private information is shown only after authorized access
   and that the correct Personal/Empresa space is selected.

No SQL queries are needed for these checks. Preview/test automated validation
uses disposable databases and simulated transports; outbound remains paused.

For the current complete catalog mapping, Spanish-only policy, presentation
changes and synthetic verification boundaries, see
[communications branding review](communications-brand-review.md).

## Administrator send-to-self tests

The final quotation delivery section and exact email preview offer **Enviarme
prueba / Send me test** independently of customer delivery. The destination is
the current authenticated administrator's verified account email, checked against
the active local account by the server. Neither recipient overrides nor CC/BCC
are accepted. Quote-management permission and same-origin JSON CSRF protections
are required.

`GET .../final-offers/:offerId/test-readiness` returns the verified destination,
mailbox/revision eligibility, exact payload hash, stable next intent and retained
test outcome. `POST .../test-send` accepts only `{ intent, payloadHash }`.
It revalidates the reviewed revision, deadline, source coverage and applicable
payment-link holds under the quote lock. Legitimate quotations without a link
remain eligible. It uses the same versioned Spanish HTML renderer and exact
stored outgoing Spanish PDF as customer preview, preserving real customer
details and authenticated customer links. Only the envelope recipient and
`[PRUEBA] ` subject prefix differ; opening a link grants no customer authority.

Tests use the shared mailbox's normal activation, outbound-pause, transactional
policy, controlled-recipient, MIME and durable transport safeguards. Readiness
uses the **administrator** address rather than the frozen customer's address.
The historical-source cutoff remains enforced, but the internal test ticket is
not linked to the quotation's customer activity.

The existing durable operation store retains a separate `quote-email-test`
record bound to actor, environment, revision, recipient and exact payload.
Concurrent clicks and repeated requests return the original outcome without
dispatching again. A resolved outcome requires a new explicit intent; ambiguous
or interrupted attempts cannot generate another test. Exact accepted shared-inbox
evidence can resolve uncertainty on status refresh, without a provider call.
The limit is five deliberate attempts per administrator per hour across quotes,
serialized under an actor lock. Pending, accepted, policy-blocked, definitive
failure and uncertain states are distinguished. **Provider acceptance is not
proof of inbox receipt or reading.**

No quote state, prepared revision, customer decision, payment window, payment-link
operation or booking is written by test sending. The customer's separate send
remains available and is still the only operation that establishes customer
send evidence and advances to Enviada.

Focused isolated verification:

```sh
npm run check
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs \
  server/services/finalOffers.db.test.ts \
  server/services/finalOfferRenderer.test.ts \
  server/services/supportInbox.db.test.ts \
  server/finalOfferDelivery.browser.test.ts
```

These tests use disposable databases, synthetic verified identities and injected
providers with external network denied. They do not authorize mailbox activation
or perform real test emails. The historical verification notes below describe
their original date, not current production readiness.

Verified 2026-10-29 in the task workspace. No real recipient sends, provider
lookups, mailbox reconnection/activation, production queries, production schema
changes or historical replay were performed.

## Configured email matrix

| Contract | Pre-cotización acknowledgment | Reviewed final-offer email |
| --- | --- | --- |
| Customer recipient | Validated saved `quote.contactEmail`, normalized by the existing contact schema; not an operator, account-email fallback, or submit-body override. A missing/invalid address is skipped. | `offer.snapshot.quote.contactEmail` frozen at preparation; no later profile lookup or staff recipient substitution. |
| From / Reply-To | U-Storage Go `<hola-go@u-storagelogistics.com>` for both, through the dedicated support mailbox. | Same dedicated mailbox and transport. |
| Trigger | Successful new eligible public guest or authenticated draft finalization through `/submit` or authenticated `/link-user`; one transaction with submission. | Explicit authorized send of a prepared/current reviewed offer revision; preparing or submitting intake is not sending. |
| Content | Folio; saved customer contact; route; requested availability/preferred dates marked unconfirmed; item names × quantities; requested services and catalog quantities; customer notes when present; team follow-up, reply/folio guidance and no-price/move/reservation/payment disclaimer. ES and EN. | Frozen folio/version, approved total/currency, pickup and expiry in origin-local time, approved terms/exclusions, full-payment policy, authorized instructions and usable bound payment link when applicable. Exact stored outgoing revision PDF in chosen ES/EN language. |
| Not included | Internal/review/inventory notes, staff pricing/estimates, catalog pricing/descriptions, private storage data, payment instructions or unapproved final price. | Partner compensation and internal review evidence are not customer pricing. Existing final-offer/PDF projection remains unchanged. |
| Retry identity | `pre-quote:<quoteId>:email`, conflict-ignore and submission row lock. Retries never add acknowledgments. | One revision send key; first dispatch language is pinned. Already accepted sends are idempotent. |
| Does not establish | Price approval, confirmed appointment, storage reservation, booking, payment or commercial Sent. | Delivery/read, operational dispatch or paid confirmation. Verified full funds in the quoted currency remain separately required. |

The sender identity comes from `shared/emailInbox.ts`, mailbox controls and MIME
construction, not from the legacy editable sender list. Both routes use
`sendAutomatedSupportEmail`, quote-linked shared inbox records and durable Gmail
intent handling. Source configuration is **not delivery evidence**.

## Readiness and evidence limits

- **Preview startup observed:** application workflow restarted successfully on
  port 5000. `quote.notification_schema` reported `ready` in the loopback rehearsal
  application. This does not establish production schema readiness.
- **Outbound remains paused:** migration safeguards are unchanged. Isolated
  readiness assertions returned `paused`; the default notification worker made
  no external calls. Existing launch documentation records historical read-only
  Gmail connectivity only; that is not a current send authorization or delivery.
- **Required before real acknowledgments:** approved target outbox/schema;
  shared inbox store and environment binding; approved dedicated mailbox and
  generation/cutoff scope; verified identity; enabled provider/sending;
  migration release through a separate approval; transactional policy `allow`;
  approved round trip/general release with no controlled-recipient restriction.
  New receipts are held while paused; later activation never replays held ones.
  An unavailable outbox schema blocks notification capture, not quote saving;
  there is no catch-up scan.
- **Required before real final offers:** shared mailbox/send/transactional gates,
  quote-management authority, complete/current customer review and calculation,
  current revision/PDF, future validity, approved payment instructions or ready
  exact bound payment link. The pre-quote general-release gate is stricter;
  final offers still pass through the transport's controlled-recipient and
  activation restrictions. No gate was relaxed.
- **Unknown in production:** installed guard/schema versions, mailbox binding,
  verification/release policy and any message-specific acceptance or delivery.
  No production investigation or provider access was authorized for this work.
- **Provider acceptance:** tested only with injected synthetic transports.
  Real Gmail acceptance requires retained provider message/thread identifiers;
  final-offer records also bind recipient/revision/language/PDF evidence.
  An `accepted` flag is not proof of arrival, spam placement or reading.
- **Actual delivery:** none established here. Requires separately authorized,
  controlled recipient inbox evidence for the exact message. No response-time
  promise is made.
- **Ambiguity:** timeout, stale sending claim, or accepted-provider/local-write
  gap remains review-required, never a blind resend. Pending receipts expire
  after 24 hours. WhatsApp remains inert; assisted intake eligibility unchanged.
- **UI:** unauthenticated screenshot confirmed the application loads but
  redirected to the public landing page. The signed-in communications UI was
  not visually verified; shared preview output is covered by deterministic tests.

## Reproducible checks

Run without workspace credentials or external provider calls:

```sh
npm run check
node scripts/run-isolated-tests.mjs \
  server/services/preQuoteNotifications.integration.test.ts \
  server/quoteSubmission.integration.test.ts \
  server/services/finalOffers.db.test.ts \
  server/services/ancillaryServices.db.test.ts
```

The isolated runner creates disposable PostgreSQL databases, strips workspace
credentials, keeps migration isolation and uses synthetic identities/transports.
Checks cover full/minimal ES/EN rendering, HTML/header safety, single-pass
placeholders, omission of private fields, saved-versus-unsaved submission values,
catalog names/quantities, later quote/inventory/catalog edits, concurrent/repeated
submissions, failed submission/transaction rollback, held/expired/uncertain
receipts, inert WhatsApp and assisted exclusion. Final-offer regression checks
cover frozen PDFs and recipients, exact terms/payment instructions, concurrent
sends, ambiguous recovery, revision/payment binding and unchanged confirmation.

Results: typecheck and dropdown audit passed; all four isolated files passed.
Node test counts (including parent tests): receipt service **11**, public
submission **20**, reviewed final offers **25**, ancillary services **11**;
**67 passed, zero failures**. Unchanged final-offer/ancillary checks passed in
the initial batch; only modified test files were rerun afterward.
