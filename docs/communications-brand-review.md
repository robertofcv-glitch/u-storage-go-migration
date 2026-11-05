# Communications branding and Spanish delivery review

## Operational workspace and editorial revisions

The current workspace defaults to Plantillas and Disparadores. Campaigns,
aggregate statistics and technical logs are not fetched by this workspace.
Stored campaign, catalog and trigger rows are not deleted. The inbox remains a
separate, permission-scoped destination; technical readiness stays in Sistema.
The verified inventory distinguishes current delivery paths, provider-managed
authentication and secondary legacy paths. Catalog trigger writes are rejected:
no implemented dispatcher consumes these bindings, including rows whose saved
`isEnabled` value is true. No generic event builder or reminder cadence exists.

For the intake receipt, reviewed offer and paid confirmation, Spanish
introductions and closings can be edited as bounded plain text (1,200 characters
per field). English fields remain optional future previews, never a send switch.
No HTML, template variables or links are accepted in these editorial fragments;
amounts, currency, policy, lifecycle notices, payment instructions, links,
recipient selection and attachments remain workflow-controlled. Stored
editorial records are reserved content, excluded from manual catalog dispatch.
They reuse existing template storage; no new table or historical-data migration
is required.

Editorial content is read inside the existing composition transaction and
captured in the new receipt payload, prepared offer snapshot or paid-confirmation
payload. Dispatch never reloads current editorial settings. A prepared offer,
including an unsent offer, keeps the copy that was reviewed with that revision;
changing the workspace does not regenerate its PDF or resend it. Older payloads
without editorial fields retain their previous rendering. Held, suppressed,
accepted and ambiguous operations are not released, rewritten or replayed.

The editor shows previous versus proposed fragments, and synthetic full/minimal
previews call the actual production renderers with the unsaved proposal.
Changing fields, preview language or example detail retires the displayed
preview; late responses cannot present superseded proposals as current.
Catalog editing retains stable keys, provider/channel settings and custom
content; new entries are inactive manual-email drafts. Missing Spanish, unsafe
HTML, malformed/unsupported variables and removal of existing required
variables are rejected. The exact official inline PNG and inert document metadata
emitted by the platform remain valid and unchanged; arbitrary data URLs, modified
inline artwork and active metadata directives remain rejected. Actual catalog dispatch additionally refuses unresolved
values. Only `userName` and `userEmail` are supplied by the existing manual-send
path; other workflow placeholders do not invent data. Stored branding review is
still target-specific, read-only and separate from explicit saving.

### Controlled-rendering cases for the existing live-verification work

After separate owner approval, use newly composed, synthetic Spanish examples:
intake full/minimal with unchanged non-booking notice; reviewed offer with exact
amount/currency, expiry and the matching frozen PDF; paid confirmation with the
assignment caveat. Compare the rendered introduction/closing with its saved
revision, and check inline official logo, mobile width and plain text in the
approved recipient's real mail client. Repeat with a later editorial revision
to confirm only new compositions change. Do not send the English preview or
replay historical queues. Local Chromium and isolated-provider checks establish
composition and interaction behavior, not published authentication, external
delivery or real Gmail/Outlook rendering.

## Scope and evidence

Current reachability and production-evidence corrections are maintained in
[`email-delivery-inventory.md`](email-delivery-inventory.md). The metadata below is
the earlier development snapshot, not a current production diagnosis.

This review covers the complete built-in Plantillas catalog, its existing-platform
development metadata, manual catalog sending, and the three independent quote
renderers. No customer message bodies were queried. Metadata inspection found
eight stored email keys: welcome, password_reset, admin_approval,
quote_confirmation, quote_invitation, bid_received, bid_accepted and
quote_status_update. All were active/manual with Spanish subject/HTML present,
and none selected a sender. No stored records were changed. The three rating
defaults below were not present in that metadata snapshot. Production has not
been inspected or rolled out; its contents must not be inferred from development.

“Active” in a catalog record is not proof of an installed dispatcher. Template
event links describe intent, not proof that a real runtime reads the template.

## Catalog-to-runtime inventory

| Stable catalog key | Intended event / audience | Actual dispatch and lifecycle meaning |
| --- | --- | --- |
| welcome | user.registered / new user | Legacy registration caller is shadowed by Clerk's earlier 410 handler. Hardcoded helper and editable catalog body remain separate. |
| quote_confirmation | quote.created / customer | Legacy request-received acknowledgment, **not payment, reservation or service confirmation**. No current runtime caller to `sendQuoteConfirmationEmail`. Actual intake receipt uses `preQuoteNotifications`. |
| quote_invitation | quote.invitation_sent / Mover | Legacy helper callers are blocked by the earlier historical-bidding 409 guard. Reviewed sourcing uses its own composer, not the catalog body. |
| bid_received | bid.submitted / customer | Legacy bid notification default; no current runtime caller to `sendBidReceivedEmail`. Not a reviewed final quote. |
| bid_accepted | bid.accepted / Mover | Legacy helper callers are blocked by the historical-bidding 409 guard. Does not replace verified-payment confirmation. |
| quote_status_update | quote.status_changed / customer | Status-update default; no current runtime caller to `sendQuoteStatusUpdateEmail`. Catalog editing does not change stage authority. |
| password_reset | user.password_reset / user | Legacy caller is shadowed by Clerk's earlier 410 handler; current recovery mail is provider-owned, not this catalog body. |
| admin_approval | admin.access_approved / staff | Access-approval default; no current runtime caller to `sendAdminApprovalEmail`. Not a customer support line. |
| rating_request_client | rating.request_client / customer | Editable default, no generic automatic catalog dispatcher. Separate service feedback work must not be inferred to use this body. |
| rating_request_partner | rating.request_partner / Mover | Editable default, no generic automatic catalog dispatcher. |
| rating_reminder | rating.reminder / customer | Editable default, no generic automatic catalog dispatcher. |
| Custom keys | Operator-defined purpose | Preserved; manual email rendering is supported. An arbitrary key/trigger cannot install automation. |

All built-in defaults are email. Catalog fields allow email, WhatsApp and SMS,
but manual catalog dispatch now explicitly supports **email only**. SMS has no
catalog dispatch implementation. Provider-SID WhatsApp operations are separate
and cannot be treated as proof that a catalog translation is approved or active.
The pre-quote WhatsApp definition is descriptive/inert, not activated.

Campaign and trigger endpoints persist configuration; there is **no generic
campaign/trigger send worker** in this application. No new worker was added.
Future dispatch must reuse the delivery language guard rather than interpret
stored language metadata as permission to send English.

### Priority system-managed messages

| Discoverable Plantillas preview | Runtime / real trigger | Meaning and immutable evidence |
| --- | --- | --- |
| Pre-cotización recibida | `preQuoteNotifications`; successful finalization only | Snapshot retains inventory quantities, requested services/items, customer notes/contact, route, availability and team follow-up. Explicitly not a final price, payment, reservation or appointment. |
| Cotización final revisada | `finalOffers`, `finalOfferPdf`; authorized review/preparation and explicit send | Exact version, amount/currency, expiry, terms/exclusions, authorized payment instructions, acknowledgment instructions and the matching **stored** Spanish PDF. New commercial/coverage/payment gates remain unchanged. |
| Confirmación de servicio pagado | `paidServiceConfirmation`; verified-payment commercial handoff and approved outbound release | Verified amount/currency, revision/service, local agreed time and service details; pending operational coordination never promises an assigned vehicle/crew. |

The rendered previews do not fetch customer quotes. Bounded editorial authoring
is described above; the protected commercial sections remain read-only. Editing a similarly
named database template does not alter them. Final offer transport uses the same
subject and HTML renderer as its preview; paid and intake previews likewise share
outgoing rendering logic. Full/minimal and desktop/mobile controls use fixed
synthetic fixtures. English preview is future-only, not a send setting.

### Other direct transports checked

New sourcing-round bid invitations, company-team invitations and both ordinary
and invitation-only administrator delivery now use Spanish system copy and the
official shared presentation. Administrator paths share one composer. Existing
invitation authorization, trusted origins, token/version checks, provider-binding
checks and durable operation identities are unchanged. A versioned Spanish
composition marker in new bid evidence / administrator send-intent audit data
distinguishes new compositions from historical queued invitations. Missing
markers fail closed and require a fresh authorized invitation; no body, token,
snapshot or existing dispatch identity is rewritten to make it sendable.
Missing Spanish bid labels suppress only the new email intent, not opening the
commercial round.

Payment-reminder direct transport was also inspected: its existing subjects and
system body are Spanish already and its separate financial/expiry controls were
left unchanged. General support replies are human-authored messages, not
template-based language selection; they were not translated or rewritten.

## Sender and presentation

Actual outbound identity remains the shared U-Storage Go support mailbox
`hola-go@u-storagelogistics.com`. Saved sender selections are preserved but do not
override the shared-mailbox transport. The catalog explains this limitation;
no provider identities or sender activations were changed.

The official color SVG has an email-compatible PNG derivative, not a fabricated
wordmark. Shared table-based presentation uses purple #4E2069, orange #FF6C00,
ink #24152E, Montserrat with Segoe UI/Arial/sans-serif fallbacks, consistent
spacing, logo alt text and 800 966 0000. Orange actions have ink text.
No remote font/logo download is required. Preview/snapshot HTML embeds the
official image; MIME construction converts only that known image to an inline
CID PNG attachment. The separately attached PDF remains byte-identical.
`MailComposer` requires explicit inline attachments; a high-level mailer option
alone does not perform data-URL conversion.

Legacy defaults/renderers are wrapped and known legacy colors/fonts/buttons
normalized at composition. Arbitrary customized source is not rewritten in the
database. Source HTML can intentionally override presentation: an operator must
inspect the proposed revision and approve any source change.

## Spanish delivery policy and immutable messages

New automated/helper and catalog compositions use Spanish regardless of admin
UI language, recipient preference, or an explicit English parameter. Generic
quote PDF/email endpoints also select Spanish. Subjects, HTML/plain text,
system labels, buttons and newly sent attachments follow that policy.
Spanish catalog subject/HTML and platform-managed service/item names are
required; absent content returns an actionable error, not English fallback.
For intake, a translation gap records a review-only communication intent with
its source details and error; it never rolls back the saved customer request.
Plain text is taken from Spanish text or derived from the Spanish HTML.
Names, addresses, inventory descriptions, notes and approved commercial free
text remain exactly user-entered; no language detection or automatic translation
of that content is performed.

English fields and PDF/rendering capacity remain for a separately approved
future release. Only explicit **synthetic preview** rendering can choose English.
Preview endpoints ignore caller-supplied recipient/sample values, are protected
by admin/communications permission checks, and send nothing.

No sent offer, stored PDF or receipt payload is rewritten. Frozen English
intake receipts are parked for review without provider calls. Previously
attempted final offers with English delivery or an older renderer contract
require a fresh authorized revision; an already accepted send remains an
idempotent historical result, not a resend. Historical queued paid confirmations
without the current Spanish rendering contract likewise move to review while
retaining their payload. Reconciliation does not authorize historical replay.

## Explicit review instead of seed overwrites

Seed/import preserves existing keys, customized content, activation, sender and
trigger links. Absent defaults receive the new brand presentation; seed-time
legacy-brand rewriting of existing templates was removed. No records are
deleted, reactivated or automatically updated.

“Revisar actualización de marca” proposes branded source in the editor without
saving. Unsaved content edits block that proposal rather than being discarded;
other current draft selections are retained. An inspectable field-by-field
Anterior/Propuesto review precedes the ordinary Save action. Rendered previews
use authorized server composition, synthetic placeholders and sandboxed iframes;
they cannot run template scripts or turn English delivery on. Saving remains an
explicit operator action, separate from sending or production rollout.

## Verification and remaining approval boundaries

Isolated checks cover full/minimal Spanish rendering, future English previews,
English delivery attempts, missing-Spanish failures, customer input escaping,
single-pass placeholders, known-logo inline MIME and unchanged PDF bytes,
existing final-offer/payment regressions, verified-payment caveats, frozen
English receipt/paid-confirmation handling, and seed preservation.
The browser fixture mounts the actual Plantillas page with synthetic staff/API
fixtures, checking Spanish preview defaults under English UI, bounded editorial
save/reload and unsaved previews, protected system sections, legacy labels, safe rendered previews, source review, and narrow
viewport email overflow. It is not a real authenticated-provider session.
The running application started cleanly; an unauthenticated screenshot of the
protected communications URL redirected to the public landing page. The actual
signed-in workspace was not visually verified against a real account.

These tests establish local behavior, **not provider acceptance, inbox delivery,
read receipts or real Outlook/Gmail/mobile rendering**. Real customer sends,
provider reconnection, mailbox/WhatsApp activation, historical replacement or
replay, stored-template approvals and production database rollout remain
separate, explicitly approval-gated work.
