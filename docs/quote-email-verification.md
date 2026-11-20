# Quote email verification

## Published unconfirmed test investigation — 2026-11-20

**Classification: genuinely uncertain on the available published evidence.**
Read-only production evidence retained four `quote-email-test` attempts in
`review`, without outer provider acceptance IDs. The latest was updated at
2026-11-20 22:31:48 UTC, matching the latest logged test-send request. The
30-day log investigation found four test-send and ten readiness responses, all
HTTP 200; HTTP 200 is not Gmail acceptance. The latest send request reference was
`528461ba-84fa-473d-942b-106a0a0ef9ec`. No matching internal test message or nested
Gmail operation was found in the read-only production join. Missing records are
**not** proof Gmail was never called. The exact owner attempt, recipient and
underlying exception cannot be identified from the historical logs. There was
no authenticated published owner session. Preview isolation does not explain
this published incident.

Demonstrated failure mechanisms repaired with isolated fixtures:

- Failure saving the outer test intent cannot reach Gmail. It now returns a
  blocked-before-dispatch explanation and support reference, not a generic
  unknown send. Mailbox authorization/identity failures before dispatch are
  likewise distinguished from actual provider rejection.
- The old storage-restriction translation also caught permission errors
  **after** a provider call. Only a proven pre-dispatch storage error now earns
  that explanation. Acceptance followed by failed local persistence stays
  uncertain and cannot be retried automatically.
- Status reads reconcile exact retained support-message evidence **and** the
  matching nested durable Gmail acceptance. If both are unavailable, the
  original unresolved intent and payload hash remain locked. Reads never resend.
- Safe structured failure events retain an opaque attempt reference, outcome
  and allowlisted database/provider classification, never recipient, content,
  PDF, raw exception or credentials. Lost HTTP responses display the reference
  issued with readiness.

### Owner verification after the normal merge and republish

No queries or mailbox reconnection are required.

1. On **https://u-storage-go.com.mx**, sign in with your permitted, verified
   administrator account. Open the affected quotation and the same prepared
   revision under **Enviar cotización**.
2. If the old attempt is pending or uncertain, use **Actualizar estado de
   prueba** only. Reloading or refreshing does not send another email. If it
   stays uncertain, copy its support reference and the approximate attempt
   time; do not create another quotation or change the mailbox to retry it.
3. Before any new live test, separately approve the published target above,
   the administrator email displayed under **Enviar prueba a**, and the action
   **send one quotation test email**. No such approval or live send occurred
   during this investigation.
4. Once approved and eligible, use **Revisar correo**, review the Spanish
   message and attached PDF, then click **Enviarme prueba** once. Do not click
   **Enviar correo**, which is the distinct customer-send action.
5. A blocked result means dispatch did not start on that attempt. Follow its
   Communication/session guidance or share the storage explanation and support
   reference; do not widen database permissions. A provider rejection is a
   definitive failure. A pending/uncertain result requires status refresh,
   not **Preparar otra prueba**. A resolved result permits a deliberate repeat
   only through a separate preparation and explicit send.
6. **Prueba aceptada por el proveedor** means provider acceptance only. Check
   your actual inbox (and spam folder) separately for `[PRUEBA]`, From and
   Reply-To **hola-go@u-storagelogistics.com**, and the exact reviewed Spanish
   PDF. Report inbox receipt separately. The customer's delivery state,
   quotation stage and payment state must remain unchanged.

These changes do not retroactively classify the four historical uncertain
attempts as failed or unsent, install permissions, reconnect/activate Gmail,
synchronize inboxes, replay queues or change frozen documents.

### Isolated validation result

`npm run check` passed. The bounded disposable-database/browser run returned
150 passing tests and five failing managed-payment checks:

| File | Passed | Failed |
| --- | ---: | ---: |
| `server/services/finalOffers.db.test.ts` | 78 | 5 |
| `server/services/supportInbox.db.test.ts` | 37 | 0 |
| `server/services/releaseReliability.db.test.ts` | 13 | 0 |
| `server/finalOfferDelivery.browser.test.ts` | 1 | 0 |
| `server/privateLogging.test.ts` | 21 | 0 |

The five remaining checks concern managed payment request/binding/recovery and
the payment-bound customer-send fixture; their repair is already tracked
separately as **Restore the five failing managed-payment checks**. Payment code,
readiness and expectations were not weakened for this email fix.

The restarted preview served its public landing page. Its existing role-guard
and manual-loss prerequisite warnings remain outside this task. The real
signed-in workspace was not visually verified; quotation interactions were
verified through the isolated Chromium harness at mobile and desktop sizes.
None of these results proves live Gmail acceptance or inbox receipt.

## Final quotation handoff verification — 2026-11-17

**Evidence boundary:** the checks below use disposable data, synthetic identities
and simulated outbound. They do not establish published mailbox readiness,
provider acceptance of a real message, inbox receipt or customer receipt.
The published target was identified read-only as https://u-storage-go.com.mx;
no authenticated published session, approved quote/recipient or live-send
approval was supplied. No production records or provider settings were changed.
Read-only published requests returned **200** for the landing page and **401**
for `/api/admin/email-inbox/status` without a session. That confirms the public
target responds and mailbox status is protected, not that sending is ready.
The development landing page also rendered. Its startup reported a role-guard
installation warning; no role/guard repair was attempted in this verification
task, and the signed-in preview workspace was not verified through that session.

The focused verification covers:

- The real parent review screen: saved Customer, Addresses, Inventory/scope and
  Estimate confirmations, accepted sourcing, city-local price/date agreement,
  reload, preparation, email preview, test-to-self, explicit customer confirmation,
  reload and deliberate progression into the existing Sent payment-follow-up
  screen. Browser HTTP responses are simulated, not live-service evidence.
- Authoritative services and disposable PostgreSQL: approved manual assignment,
  blank optional access/scope/call notes, no custom contract approval and no
  payment link; exact email HTML and PDF bytes; one test-to-self with duplicate
  replay and unchanged customer state; separate customer send and manual queue
  progression preserving the offer, send identity and unpaid follow-up evidence.
- Existing regressions: historical unsent revisions require explicit reprepare
  without rewriting their documents; valid links remain in the exact outgoing
  artifacts; held links cannot silently become no-link sends; stale data,
  missing material evidence, permission/provider blocks and uncertain delivery
  remain distinct; concurrent clicks and lost acknowledgments reconcile the
  original send rather than creating a second customer email.

No production implementation change is warranted unless these checks reveal a
reproducible application blocker. This verification adds coverage, not a new
commercial path or an outbound bypass.

**Result:** PASS for isolated verification: **98 tests across 8 focused files**,
plus `npm run check` (TypeScript and dropdown audit). The parent-screen fixture
was corrected to use canonical API-shaped appointment instants, explicit stale
agreement authority, settled accordion hydration and the complete commercial
status projection needed by the Sent screen. No application blocker was
reproduced and no production behavior was changed. Each affected file's final
run passed; unchanged passing files were not rerun after fixture-only corrections.
Published sending, actual inbox/PDF receipt and real customer delivery remain
**UNVERIFIED**, not failed or inferred from the simulated results.

The completion check additionally launched the full configured platform suite,
outside the owner-approved bounded scope. That run was stopped rather than
expanding this verification into unrelated repairs. It reported failures in
`ancillary-services` (city/truck-pricing fixture readiness),
`lead-generator-metrics` (Sales page edge alignment) and
`communications-branding` (an editorial-content assertion). Those suites are
**not certified as passing** by this report. The focused final-offer service file
also passed within that broader run. Completion review identified automatically
changed preview port metadata; the original port mappings were restored,
including external port 80 to the application on local port 5000.

Task-scoped repeatable checks (not the full platform suite):

```sh
npm run check
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs \
  server/services/finalOffers.db.test.ts \
  server/independentReviewParent.browser.test.ts \
  server/finalOfferDelivery.browser.test.ts \
  client/src/components/quote/FinalQuoteReview.browser.test.ts \
  shared/reviewCompletion.test.ts shared/quoteSalesWorkspace.test.ts \
  shared/reviewPreparation.test.ts shared/finalOfferDelivery.test.ts
```

### Query-free published-site walkthrough

These are **unexecuted owner steps**, not completed live-delivery evidence.
Do not use the development preview for this acceptance check.

1. On the published target, sign in with the approved quote-management account.
   Open the specifically approved quotation in **En revisión**. If you cannot
   access it, stop: do not substitute another account, quote or customer.
2. Inspect the saved section confirmations, assignment, total/currency and
   pickup-city-local appointment. Blank optional notes, no custom contract and
   no payment link are legitimate. Missing contact, inventory/scope, assignment,
   price/date, current revision or permissions must be resolved normally.
   Respect any existing-link hold; do not remove a link to evade it.
3. Prepare only if a current prepared revision is absent. Open **Revisar correo**
   and its PDF; compare folio/version, complete customer name/email, route,
   appointment, total/currency and payment-link/no-link presentation.
   An old unsent custom-contract revision needs deliberate new preparation;
   its original document must stay unchanged.
4. Verify **Enviar prueba a** shows your own approved administrator account.
   Check the existing communication-settings status for this published target
   and the quotation's readiness messages. If blocked, stop and report the
   displayed reason; do not activate/reconnect providers or change policy.
   With explicit approval for this test action and recipient, choose
   **Enviarme prueba** once. This must not send to the customer or move the queue.
5. Inspect your actual inbox (including spam) and open the received PDF. Compare
   it with the reviewed revision. Record the folio/version and actual receipt
   separately from “accepted by provider.” If uncertain, refresh status and
   inspect the inbox; do not prepare another revision or resend blindly.
6. **Separate approval required:** confirm the exact customer name/email,
   quotation revision and authorization to contact that customer. Only then
   choose **Enviar correo**, review the confirmation and explicitly confirm.
   Provider acceptance is not inbox receipt, reading, customer acceptance,
   payment or service confirmation. The work queue must still await manual
   progression.
7. Review the retained send result, then use **Confirmar y avanzar** and
   **Confirmar avance**. Confirm the quotation appears in **Enviada**, reload,
   and check the same sent revision/PDF and payment follow-up remain available.
   No second email, paid status, customer acceptance or booking should appear.
8. If separately checking WhatsApp, inspect **Compartir WhatsApp**, the resolved
   phone and message, then stop in the composer without sending. Opening it is
   only a manual handoff, not application email/delivery evidence or queue advance.

Keep five separate observations: **test provider acceptance**, **actual test
inbox/PDF receipt**, **customer provider acceptance/actual customer receipt**,
**WhatsApp composer handoff**, and **manual queue progression**. None substitutes
for another. No SQL or owner-run queries are needed.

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

Manual WhatsApp permits a prepared or provider-accepted current final offer,
subject to revision/validity and existing payment-link safeguards. Local ten-digit
numbers default to Mexico (+52); explicit international numbers retain their
country. The preview binds the exact message,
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
6. A prepared current final offer may be shared manually before email sending;
   it does not establish customer access or email delivery. Any actual message
   needs separate explicit approval for the exact recipient.
7. On that prepared or sent test offer, choose **Compartir WhatsApp**. Compare the complete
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
email-send evidence. The work queue moves to Enviada only after separate manual
progression; an administrative move without sending never fabricates email evidence.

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
| Content | Folio; saved customer contact; route; requested availability/preferred dates marked unconfirmed; item names × quantities; requested services and catalog quantities; customer notes when present; team follow-up, reply/folio guidance and no-price/move/reservation/payment disclaimer. ES and EN. | Frozen folio/version, approved total/currency, pickup and expiry in origin-local time, common policy, authorized instructions and usable bound payment link when applicable, otherwise explicit separate-link notice. Exact stored outgoing Spanish PDF; English rendering remains historical/preview-only. |
| Not included | Internal/review/inventory notes, staff pricing/estimates, catalog pricing/descriptions, private storage data, payment instructions or unapproved final price. | Partner compensation and internal review evidence are not customer pricing. Existing final-offer/PDF projection remains unchanged. |
| Retry identity | `pre-quote:<quoteId>:email`, conflict-ignore and submission row lock. Retries never add acknowledgments. | One revision send key; first dispatch language is pinned. Already accepted sends are idempotent. |
| Does not establish | Price approval, confirmed appointment, storage reservation, booking, payment or commercial Sent. | Delivery/read, operational dispatch or paid confirmation. Verified full funds in the quoted currency remain separately required. |

The sender identity comes from `shared/emailInbox.ts`, mailbox controls and MIME
construction, not from the legacy editable sender list. Both routes use
`sendAutomatedSupportEmail`, quote-linked shared inbox records and durable Gmail
intent handling. Source configuration is **not delivery evidence**.

## Historical readiness observations and evidence limits

The startup, pause and counts in this section describe the earlier verification,
not current production configuration. Production outbound is live under its
existing service-specific controls; the global pause remains preview/test-only.
This task did not inspect or alter authenticated published mailbox settings.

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
  current revision/PDF and valid quotation expiry (subject to the existing
  historical catch-up policy). Payment instructions and a link are optional;
  supplied instructions require authorization and held existing links remain
  blocked. The pre-quote general-release gate is stricter;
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
