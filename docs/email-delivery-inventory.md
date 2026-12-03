# Email delivery inventory and V1 handoff

## Live outgoing update (2026-11-06)

Outgoing services are now live: `MIGRATION_MODE` was removed from shared and
production configuration (the original site is retired). Email sending is no
longer paused platform-wide, but every path below still needs the support
mailbox's own verification and release, plus its per-message authorization.
The readiness field formerly named `migrationBlocked` is now `outboundPaused`
(and the inbox reason `outbound_paused`); it is only true in preview/tests.

Queued email work created before **2026-11-06T04:30Z** is not sent after the
switch: pending pre-quote receipts and pending/failed paid confirmations are
marked `retired` with a reason (kept, not deleted); support email operations,
held, review and uncertain records stay protected by their existing scope,
generation and review rules. No catch-up sends are made. Owner check: republish,
open Communication settings, send one email to yourself from the Support inbox,
confirm it arrives (see `docs/service-connections.md`).

The audit sections below are retained as the historical record of the
pre-switch review; references to migration pauses describe that period.

## Audit boundary and observed evidence

This is a delivery-path audit, not an activation. The owner reports the platform
is live. Publishing metadata checked on **2026-11-04** confirms a public Autoscale
deployment at `https://u-storage-go.com.mx`, with a successful build. That does
**not** establish Gmail binding, inbox storage commits, intake, outbound release,
worker scheduling, provider acceptance, recipient receipt or HTML/PDF rendering.

The approved read-only production database metadata request could not run because
it requires an authenticated owner session. No alternative credential, direct
production connection or mailbox access was attempted. Published-runtime email
controls and production catalog contents are **unknown**. Preview pauses and
prelaunch documentation must not be used to declare production paused or healthy.
No new production endpoint was deployed by this task.

The audit did not call Gmail, read mailbox bodies, send externally, run a worker,
replay historical intents, activate a provider, switch a mailbox, change production
data or loosen migration/business-write protections. Regression fixtures use fresh
isolated databases with external transports denied.

## Stable contract for the hub

`GET /api/admin/email-delivery-inventory` is read-only, `Cache-Control: no-store`,
and requires administrator access plus `module:communications`. Version **1**:

- `paths`: curated actual runtime paths with immutable discovery IDs, purpose,
  audience, action/event, send identity rule, sender, content source, editability,
  implemented function, reachability, language policy, evidence stores and source
  references. A declared helper with `no-caller` or `guarded-legacy` is **not** an
  enabled automation. Sender labels reference the approved support mailbox,
  the separately approved invitation-only binding, or Clerk—not catalog sender IDs.
- `defaults`: built-in seed keys and presence in the current runtime's catalog.
  Missing seed defaults are definitions, not automatically installed records.
- `catalog`: includes every current stored/custom template, namespaced
  `catalog:{recordId}`, original `recordId`, declared send mode/channel/active flag,
  trigger linkage and Spanish-content completeness boolean. `catalog.manual` is
  the only implemented catalog email delivery path; other channels have none.
  Editing these fields does not change a system renderer.
- `triggers`, `events`, `campaigns`: saved metadata with no generic dispatcher.
  Even `isEnabled=true`, `sendMode=automated`, a delay or scheduled campaign
  does not install executable automation. Event names may resemble a system
  path but are not a binding to it.
- `readiness`: current-runtime, timestamped diagnostic gates; no aggregate “email
  healthy” boolean. `configured` means only the stated metadata was observed.
  `blocked` is a known gate, `unknown` is unavailable evidence. A failed storage
  read does not assert a missing identity or a denied approval.
- `evidencePolicy`: separates fixture success, durable provider acceptance,
  external receipt, and real-client visual evidence.

Sources of truth: `shared/emailDeliveryInventory.ts`,
`shared/emailDeliveryReadiness.ts`, and
`server/services/emailDeliveryInventory.ts`. Consumers should use stable IDs, not
translated titles, catalog keys, array positions or guesses from trigger names.
Version a breaking shape change. The response contains no template bodies,
recipient addresses, connection IDs, label IDs, tokens, mail contents or queue
payloads. Inventory reads select metadata directly, never default-creating
configuration getters. A catalog read failure returns 503 rather than an empty
healthy inventory.

## Actual reachable paths

All application paths below use the approved support identity
`hola-go@u-storagelogistics.com` / **U-Storage Go** for From and Reply-To.
Clerk owns its own sender/content. Saved catalog sender selections cannot override
the actual support transport. Each send rechecks its existing authorization.

| Path ID | Entry/event and audience | Content / editability | Runtime and evidence |
| --- | --- | --- | --- |
| `quote.intake-receipt` | Successful public/assisted submission; customer/prospect | `preQuoteCommunications` snapshot; code, not catalog | `enqueuePreQuoteReceipts` → pending-only `processPreQuoteNotifications`; `pre-quote:{quoteId}:email`; outbox + support message + durable operation |
| `quote.final-offer` | Authorized prepare then explicit send; customer | Reviewed immutable revision + exact stored Spanish PDF; code, not catalog | `sendFinalOffer`; `final-offer:{revisionId}`; final-offer provider evidence + support/durable records |
| `service.paid-confirmation` | Verified full-payment commercial handoff; customer | Frozen paid service payload; code; no attachment | `queueServiceConfirmation` → collection worker's `processServiceConfirmations`; `service-confirmation:{rowId}`; confirmation/provider records |
| `quote.payment-followup` | Operator queues then dispatches; customer | Spanish direct composer; no scheduled cadence | `dispatchSentReminder`; `quote-reminder:{id}`; intent + finance events + support/durable records |
| `company.team-invitation` | Explicit client-company invitation with email requested; member | Spanish `companyInvitationDelivery`; code | `deliverCompanyInvitation`; `company-invitation:{membershipId}`; support/durable records, not acceptance of company membership |
| `mover.team-invitation` | Partner-team invite/resend with send requested; member | Same company invitation composer, not bidding | Same transport and membership identity; current team access rules retained |
| `admin.invitation` | Explicit superadmin send/resend; corporate staff | `platformInvitationMessage`; code | `sendPlatformInvitation`; `platform-invitation:{id}:{version}`; invitation/audit + support/durable records |
| `admin.invitation-only` | Independent production capability chosen by admin invitation delivery | Same composer, separately approved binding; not general support release | `sendInvitationOnlyEmail`; `platform-admin-invitation:production:{fingerprint(operation)}`; invitation + durable/support evidence |
| `sourcing.bid-invitation` | Explicit invitation for a current reviewed sourcing round; selected Mover | Spanish frozen bidding evidence; not catalog | `sendBidInvitation`; `bid-invitation:{invitationId}`; invitation delivery evidence + support/durable records |
| `quote.legacy-estimate-pdf` | Explicit non-dispatch `send-pdf`; customer | Spanish estimate PDF + `sendQuotePdfEmail`; code | Supplied key or quote/offer/review/proposal/recipient/language identity; support/durable evidence; never advances final-offer stage |
| `catalog.manual` | Explicit manual audience send; clients/admins/Movers | Stored Spanish catalog fields, operator-editable | `composeCatalogEmail` → `sendEmail`; supplied key per recipient or exact-content identity; legacy email log + durable/support evidence |
| `inbox.human` | Explicit new conversation, reply/reply-all; reviewed recipients | Human free text and supplied attachments, unchanged | `sendStaffEmail`; staff Idempotency-Key; current parent/recipient preview and human takeover; support/audit/durable evidence |
| `auth.clerk.verification`, `auth.clerk.sign-in-code`, `auth.clerk.password-recovery` | Clerk frontend/provider challenges for customers/admins/Movers | Provider-owned, not application template engine | Provider challenge identity and evidence; Gmail/application template logs do not prove provider copy or delivery |

### Legacy functions versus reachable callers

`sendWelcomeEmail` and `sendPasswordResetEmail` still have legacy calls in
`routes.ts`, but `setupAuth` registers Clerk's 410 handlers **first** for register
and forgot-password. They are not current customer authentication mail.

`sendQuoteInvitationEmail` and `sendBidAcceptedEmail` still have historical bidding
calls, but the earlier mutation middleware returns 409. Reviewed sourcing uses
`sendBidInvitation`, not these helpers.

`sendAdminApprovalEmail`, `sendAdminAccessDeniedEmail`,
`sendQuoteConfirmationEmail`, `sendBidReceivedEmail` and
`sendQuoteStatusUpdateEmail` have no current invocation (exports/imports are not
callers). Preserve the helpers and historical evidence; do not connect them merely
to make the inventory look complete.

Built-in catalog defaults are welcome, password_reset, admin_approval,
quote_confirmation, quote_invitation, bid_received, bid_accepted,
quote_status_update, rating_request_client, rating_request_partner, rating_reminder.
Their database bodies are independent of similarly named helpers and system
renderers. Custom keys are preserved and discovered at read time.

## Readiness, eligibility and evidence

| Dimension | What inventory may establish | What remains separate |
| --- | --- | --- |
| Storage | Current binding/schema/privilege metadata | A production support write/commit; existing production inbox verification owns this |
| Mailbox identity | Stored current verification flag | Fresh provider profile and current connector binding; not probed here |
| Intake | Stored read enablement and scope gates | Actual sync/receipt and routing; no mailbox fetch performed |
| Sending | Stored send gates, outbound pause (preview/tests only) and provider-activation gates | Controlled recipient approval, current-generation scope, actual send |
| Transactional release | General release, no controlled recipient, allow policy | Per-message authority, frozen release/cutoff and current facts |
| Workers | An implemented path is documented | Actual published scheduler activity and per-intent eligibility are unknown here |
| Invitation-only | Presence of capability configuration | Valid trusted origin, matching binding and specific approved invitation; never infer it from general mailbox status |
| Provider acceptance | Named durable evidence stores | No production message evidence inspected in this audit |
| External delivery | Nothing inferred from `accepted` or legacy `sent` | Approved external recipient receipt/reply |
| Visual rendering | Synthetic composer/PDF tests | Approved real-client HTML, mobile and attachment rendering |

Pending-only receipts keep their expiry and held/review exclusions. Paid
confirmations keep frozen generation/cutoff/environment and current financial
checks. Final offers retain current revision/payment/coverage checks. Follow-up
rechecks payment, cancellation and expiry before sending. Conversational
automation retains human-takeover suppression; transactional email still needs
its explicit allow policy. No readiness response grants dispatch authority.

Recorded round-trip metadata is distinguished from freshly witnessed external
delivery. Unknown, sending/review or acceptance-with-local-write-failure states
are not safe retry permission. Existing held, expired, suppressed, cancelled,
review and uncertain records remain unchanged.

## Spanish composition and omissions repaired

- Real catalog sending ignores UI/recipient English and requires Spanish subject
  and HTML. English fields and synthetic English preview remain available.
- Actual intake rendering selects Spanish and now explicitly rejects missing
  Spanish system subject/body as well as missing Spanish service/item labels.
  Missing content creates review evidence rather than rolling back submission.
- Paid confirmation, company and administrator invitations, reviewed sourcing
  invitations and payment-follow-up already compose Spanish. Tests exercise
  the shared real composers/delivery paths; no language toggle is activated.
- Newly generated legacy estimate PDFs now normalize requested English to
  Spanish and validate original Spanish service/add-on/item sources **before**
  display helpers can hide omissions with English fallbacks. Original customer
  addresses, inventory names and notes are retained. Existing stored PDF bytes
  are not changed. No final-offer renderer changes are included here.
- Final-offer/PDF Spanish policy is covered by the existing composition and
  database regression checks; its separately owned renderer work remains separate.
- Human replies and uploaded human attachments are not machine-translated.
  Provider-owned Clerk authentication copy/language is **not verified** by an
  application Spanish policy test. Its production settings need separate
  authenticated provider evidence; do not claim Gmail catalog changes control it.

## Current versus missing coverage and smallest V1

| Event / potential duplicate | Current state | Smallest recommendation (not activation) |
| --- | --- | --- |
| Submitted request acknowledgement | Implemented durable receipt; catalog `quote_confirmation` is a separate legacy body | V1: expose actual receipt path; do not dispatch both |
| Reviewed final price and PDF | Implemented revision-specific delivery | V1: preserve one authorized final offer with exact attachment; existing renderer review owns layout |
| Verified paid-service confirmation | Implemented gated queue/dispatcher | V1: verify new eligible intent after separate release; never revive suppressed history |
| Access invitations and authentication | Application invitations implemented; Clerk challenges independent | V1: show separate ownership and approvals; keep invitation-only capability distinct |
| Customer payment follow-up | Implemented explicit manual queue/dispatch | Optional V1 operator action only; no recurring schedule implied by stored `payment.reminder` |
| Mover sourcing invitation | Implemented reviewed-round action | V1 for bidding users only; no legacy route revival or duplicate catalog trigger |
| Human replies | Implemented scoped inbox send/threading | V1 controlled round-trip verification remains prerequisite; no audit sends |
| Welcome / old password-reset templates | Legacy application callers shadowed by Clerk | Do not restore application password email; welcome is optional new business behavior requiring review |
| Bid received/accepted and generic status changes | Old helpers absent or blocked; no generic catalog dispatcher | Do not promise customer notices at every state; explicit copy/event review first |
| Cancellation, completion, bid rejection, Mover profile review | Declared event types, not email automation | Missing automatic notices; recommend owner review only if business promises them |
| Rating requests/reminders | Catalog defaults, no automatic dispatcher | Exclude from minimum V1; requires separately reviewed timing, recipients and promises |
| Payment failure/expiry and additional operational notices | No dedicated generic transactional email path in this audit | Review need/copy/financial meaning separately; do not infer from finance events |
| Campaigns/custom automated triggers | Configuration only, no send worker | Show as definitions, not live automation; new engine out of scope |

The minimum V1 is discovery and verification of **existing acknowledgement,
reviewed offer/PDF, paid confirmation, access invitations and human replies**.
Preserve the already implemented explicit follow-up and sourcing actions without
adding cadence. This inventory does not approve a new customer promise, notice,
reminder, business trigger or provider activation.

## Handoff to existing verification work

Continue the existing **Verify the production-only inbox after release** work:

1. Obtain authenticated, read-only production control/schema metadata; identify
   observed runtime and deployed revision. Compare gates with preview without
   applying preview configuration to production.
2. Verify production support schema/binding and a separately authorized narrow
   support commit; do not broaden business writer access.
3. Record stored identity, scope/cutoff/generation, intake state, send state,
   transactional policy, controlled-only versus general release, and any independent
   administrator-invitation capability. Inspect no mail bodies for this metadata step.
4. Keep published scheduler evidence separate from row eligibility. Do not drain
   pending or historical queues as a readiness test.

Continue the existing **Verify controlled inbox replies before enabling sending**
work with explicit target/payload approval:

1. Use a fresh approved recipient and new intent, never a restored/held record.
2. Correlate the exact operation/message identity and durable acceptance.
3. Record external receipt, the customer's reply, threading and approved human
   reply separately. App-stored round-trip records alone do not prove visual quality.
4. Record real-client HTML and Spanish PDF rendering under the existing branding
   approval/real-client verification work. Retain original immutable evidence.
5. Confirm failure/uncertainty remains review, not a new identity or blind retry.

No owner-run SQL is required by this handoff; unavailable privileged evidence stays
unknown until the existing authenticated verification work can collect it.

## Contest test diagnosis — 2026-12-03

### Published evidence and limits

- The production contest test requests ending at 19:41:34.413Z and
  19:42:47.806Z both returned HTTP 200 **with retained `failed` test results**.
  They used the same saved photo, preview and content revision. The retained
  explanation combined pre-dispatch blocks and definitive provider rejections;
  the original stage/code was not recorded. Neither request can independently
  be identified as the screenshot attempt.
- The read-only managed-production evidence contained no corresponding
  `contest.status.test` support message or Gmail delivery operation. This is not
  sufficient to identify a failed boundary: the deployed process's selected
  support target and process-local state were not independently attested.
  Preview contained no matching incident records and cannot explain a
  production failure.
- Retained invitation evidence showed historical provider acceptance and, more
  importantly, the independently initiated production resend at
  **19:51:44Z (13:51:44 Mexico City)** had `provider_accepted` audit evidence, an
  accepted support message and an accepted Gmail operation with one attempt.
  The investigation did not initiate that resend. Provider acceptance is not
  proof of inbox receipt.
- Invitations use their dedicated approved capability and persistence path.
  Contest mail uses the shared conversational sender, with additional storage,
  mailbox and recipient-level human-takeover gates. Working invitations do not
  establish contest readiness. An absent support identity marker or an inactive
  canonical content mailbox is not itself a defect in production-only mode:
  the separately verified platform-sender fallback can supply sending readiness.

**The exact historical error was not retained.** There is no evidence that the
destination was rejected, human takeover caused these attempts, or Gmail needs
reconnection. No production data, mailbox approvals, sender identity, outbound
policy or provider configuration were changed for this investigation.

### Authenticated contest dispatch blocker found and fixed

A second, production-shaped reproduction included the authenticated request's
permission context, the installed `platform_lock_authority(text,text,text[])`
helper, production-only support mode, the existing invitation content row,
and no runtime mailbox row or support-store marker. Unlike the earlier
transport tests, it exercised **the entire permission lease plus sender-reuse
path**.

Before the repair, a contest request with multiple required permissions
generated `($3, $4)::text[]` instead of a PostgreSQL array. PostgreSQL rejected
this as SQLSTATE **42846**, before mailbox setup, email intent persistence or
provider dispatch. A single required permission was not encoded correctly
either. Invitation-only sending does not take this shared mailbox permission
lease, explaining why its successful delivery did not exercise this defect.

The lease now constructs a parameterized `ARRAY[...]::text[]` and still invokes
the same authority helper with the same actor, selected role and exact
permissions. No permission check was removed or widened. The same isolated
end-to-end reproduction now reaches provider acceptance for an owner-only
test and explicitly confirmed team message through a controlled provider,
retains durable evidence, and does not resend accepted tests. Single-permission
access also works; ungranted permissions and revoked roles still block before
the protected action.

This is a **demonstrated current implementation blocker**, not just a new error
message. Its boundary matches the historical absence of support intents.
Because the old attempts discarded the error and their deployed source SHA is
unavailable, the reproduction is not a recovered trace of those exact requests.
Live post-release acceptance/receipt remains separately approval-gated.

### Repair and synthetic evidence

Controlled providers against disposable storage reproduce takeover, changed or
wrong mailbox binding, profile permission denial, support-intent storage denial,
durable-ledger storage denial, definitive provider rejection, transport
uncertainty and acceptance followed by failed local persistence.

This exposed a concrete shared-sender defect: translating a proven
pre-dispatch durable-storage restriction into `EMAIL_DELIVERY_STORAGE_RESTRICTED`
discarded the boundary proof. The translated error now retains that proof.
This is a synthetic reproduction, **not** an attribution of the historical
incident. No real email was sent by development or verification.

Contest failures now persist authored Spanish reasons, boundary stage, safe
code/status and a UUID support reference. Structured logs correlate that
reference with the request without addresses, content or raw provider errors.
Uncertain and provider-accepted/local-write-failed outcomes remain under review.
Repeated request keys, new random keys and reopening identical previews retain
existing test evidence rather than automatically sending another copy. An
uncertain result cannot be bypassed by choosing another test address for the
same revision. A failed latest test or any pending/uncertain test prevents team
approval even when another test of that revision was previously accepted.
Only a new explicit test request may retry a proven failure; accepted recipients
are reused, not resent. There is no automatic retry or uncertainty reset.

The settings identity card now distinguishes **sending availability** from
**Gmail reading approval**. `outgoing_sender_ready` is no longer labeled simply
“Pendiente / pausado” or described as an unconfirmed active binding.

### Owner verification without queries

1. After merge, republish through the ordinary owner flow. No schema changes,
   reconnection, queue replay or permission changes are part of this repair.
2. Open **Configuración de comunicaciones**. Read sending and reading
   independently. Preview can remain inactive; it is not a production test.
3. Open contest configuration, select the intended saved photo and generate a
   preview. Inspect content and recipients without clicking send.
4. Before any live self-test, explicitly approve the **published target**, the
   **exact self-test To address**, and **one “Enviar prueba” action** for the
   reviewed content. Test messages have no team CC/BCC. Approval for this
   one self-test is not approval for team delivery.
5. Existing accepted or uncertain tests are not replayed by another click or
   new request key. A retained uncertain result needs evidence review, not a
   new preview or random identity. A proven failed test can be retried only as
   the separately approved explicit action; retain its original evidence.
6. Record the displayed support reference if blocked/rejected/uncertain. Do not
   reconnect Gmail, remove takeover, broaden database permissions or resend
   automatically. A takeover block requires a separate policy decision.
7. “Aceptado por Gmail” means provider acceptance only. Check the self-test
   inbox separately. Do not click **Enviar al equipo** as part of verification.
