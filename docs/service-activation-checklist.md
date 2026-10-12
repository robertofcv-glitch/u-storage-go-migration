# Current activation safeguards — 2026-10-12

The durable email/WhatsApp boundary, repeat-safe callback transactions,
payload-bound CRM release approvals and authenticated bounded invocation are
implemented and tested in isolation. They are **not activated**, and their
additive database diff is **unapplied**. Credential attachment does not release
queues. Unknown send acceptance requires provider reconciliation, not resend.
Collection expiry has a separate restored-booking approval gate.
Payment collection remains manual; Stripe account diagnostics are not checkout
or webhook proof. See
[`release-blockers-2026-10-12.md`](release-blockers-2026-10-12.md) for the current
provider matrix, scheduling proposal and operator activation checklist.

## Earlier checklist (historical limitations superseded above where noted)

# Safe service activation

Review: 2026-10-08. This is a preparation checklist, **not approval to activate**.
Keep `MIGRATION_MODE=true`, the existing authentication, customer records, original
site and `https://u-storage-go.com.mx/QR` unchanged. Do not publish or move domains
as part of these checks.

## Meaning of readiness

`GET /api/features` exposes only availability and safe reason codes. Admin
communications uses `GET /api/admin/service-readiness`, protected by admin
authentication and the communications permission.

- **Credentials:** present / missing / unknown. Connector metadata denotes an
  authorization attached, not a valid token, approved sender or successful delivery.
  Stored Stripe/Twilio presence is checked without returning secret values.
  Metadata failures stay unknown, never successful.
- **Live proof:** unverified for payment, email, WhatsApp, CRM and transcription.
  Synthetic fixtures never update live proof, saved connection checks or outboxes.
  Earlier Gmail checks only acquired a token and fabricated a sender list; that
  was not alias verification. The new routine Gmail/WhatsApp checks neither send
  messages nor update stored connection state.
- **Migration block:** independently marks email, WhatsApp, payments and CRM paused.
  Connection attachment cannot remove this block.
- **Feature enablement:** tracks WhatsApp active configuration, email category
  enablement and Clara activation. Disabled settings remain distinct from missing
  credentials.
- **Availability:** outbound providers stay unavailable pending explicit approval,
  even if credentials exist. Audio permits an attempt only with active Clara, an
  inventory-analysis provider and the complete managed OpenAI pair; that is not
  live transcription proof.

No one-click activation or automatic “verified” state was added. A later approved
release must implement evidence-backed availability before exposing live actions;
simply removing migration mode is not this checklist's activation procedure.

## Service inventory and safeguards

| Service | Credential source | Current safeguard / customer and admin behavior | Remaining evidence |
|---|---|---|---|
| Claude | Direct `ANTHROPIC_API_KEY`, or complete managed Anthropic pair with managed precedence | Existing working Sonnet 5.5 request adapter preserved, including omission of legacy custom temperature. Text/image/document/video inventory remains usable when Clara is active. Manual inventory and CSV/Excel do not depend on audio. | Published runtime proof belongs to release checks, not synthetic provider tests. |
| Audio / GPT fallback | Managed `AI_INTEGRATIONS_OPENAI_API_KEY` and `AI_INTEGRATIONS_OPENAI_BASE_URL` | Missing configuration gates microphone, file picker, drop handling and upload endpoint. No native provisioning workaround, personal OpenAI key request or local transcription added. | Native managed-provider availability/approval and real non-personal transcription sample. GPT success must never verify Claude; Claude success must never verify audio. |
| Gmail | Replit `google-mail` authorization; app sender remains `hola@rukumove.com` | Gmail transport blocks before acquiring a token during migration. Bulk sends and password-reset requests fail before recipients/tokens/audits are created; existing sign-in and reset-token verification are preserved. UI sends and reset requests are unavailable. Draft templates/config editing remain possible. | Authorized mailbox, real send-as listing and alias verification, OAuth scopes/token renewal in published runtime, approved test recipient and category-specific send checks. |
| WhatsApp | `twilio_account_sid` / `twilio_auth_token` in platform-secret store; configured sender number | Both message transports block before client creation. Reply and send routes reject before conversation changes. Inbound/status webhooks reject during migration rather than processing restored conversations. UI distinguishes sender configuration from proof. | Secure credential setup, sender approval, opt-in/consent and Meta business/template approvals, sandbox-vs-live choice, verified signed published callbacks. |
| Stripe | Active restored profile selected sandbox/live keys, with existing legacy compatibility; env fallback only when no active profile | All Stripe API routes remain blocked, including profile mutations and read-only account probes. Payment notices do not promise online checkout; operational manual payment records are not Stripe proof. | Owner-approved account and mode, sandbox key validity, provider contract for actual checkout/charges, signed webhook endpoint/secrets and event-id deduplication, separate live-charge approval. |
| Salesforce | Replit Salesforce connector, then existing OAuth client-credentials env alternative | Queue capture can still preserve new lead intent; no restored queue processing, retries or worker startup during migration. Readiness doesn't issue OAuth tokens or label a configured org “live.” | Owner-approved sandbox/org, permissions/object mapping, standard/custom field contract, approved test targets, unique external-ID strategy and backlog reconciliation before delivery. |

Historical connection flags, Stripe account names and copied timestamps are not
current authorization. No credential values, backed-up private payloads or OAuth
tokens belong in this checklist.

## Controlled checks and results

Run through the repository's isolated runner:

```
npm test -- server/services/serviceReadiness.test.ts server/services/providerTransports.test.ts server/services/crmReadiness.test.ts server/aiProvider.test.ts server/services/aiConnectionService.test.ts
```

43 tests passed across those five files. The runner strips workspace credentials,
creates a fresh local PostgreSQL cluster/database per test file, and never uses
the restored customer database. CRM queue fixtures are in-memory. There are no
real recipients, provider sends, charges, queue drains or metered AI calls.

| Fixture | Success / failure | Repeat / idempotency outcome |
|---|---|---|
| Gmail | Synthetic provider acceptance ID succeeds; rejection or absent ID fails. Actual sender uses this same transport boundary. | Repeated outbound transport requests make two calls: **no durable deduplication guarantee**. Delivery acceptance is not inbox delivery. Add/reconcile durable operation IDs before retries or restored replay. |
| WhatsApp | Queued synthetic acceptance succeeds; failed/undelivered/canceled and thrown provider failures fail explicitly. | Repeated outbound requests make two calls: **no durable deduplication guarantee**. Inbound handler also currently increments unread counts and inserts messages for retries; signature verification alone does not deduplicate. Leave callbacks disconnected/blocked until unique message-ID handling and monotonic status updates are verified. |
| Stripe | Synthetic read-only product access succeeds; unauthorized or malformed responses fail. Repeated probes are read-only and cannot charge. | All repeated Stripe routes are migration-blocked before provider work. **No actual charging/webhook implementation was certified**; this app's account-management probe cannot verify payment-event or charge idempotency. Those remain activation blockers, not successful fallback tests. |
| CRM | Synthetic HTTP accepted ID succeeds; mapping 400 is permanent, 429/network errors retry, malformed acceptance fails. Failed processor queues a backoff; missing credentials park a synthetic dry run only. | Same-process simultaneous and later runs do not redeliver a sent fixture. Repeated migration-blocked processing performs zero reads or updates. **Cross-process claims and provider-accepted/local-write-failed windows are not solved by this in-process lock.** Require external-ID upsert and durable claims before live replay. |
| AI separation | Existing adapter and connection tests preserve Sonnet 5.5 request compatibility and independent provider proof. | No fallback response can verify a different provider. Missing/incomplete OpenAI configuration cannot enable audio. |

The existing `server/services/serviceOperations.db.test.ts` also passed 23
isolated synthetic tests, including repeated manual collection verification,
payment failure/expiry and ownership checks. Those bookkeeping tests do not
contact Stripe or certify a payment provider.

These checks establish application behavior only. They do not establish live
credential validity, external approvals, callback reachability or published
worker reliability.

Preview smoke checks returned `/api/features` with all four outbound services
paused and audio not configured; `/api/clara/config` kept Clara ready with audio
unavailable. Admin readiness rejected unauthenticated access (401). Two requests
each to payment diagnostics, CRM processing/retry, email bulk send, WhatsApp
send/reply/callbacks and password-reset issuance returned 503/MIGRATION_PAUSED
before any business handler. The public mobile `/QR` page rendered without
browser errors. Signed-in admin/customer availability screens were checked by
code and compilation, not by authenticated browser interaction; their full
journeys remain downstream work.

## Required activation approvals and sequence

### 1. Agree scope and provider targets

- [ ] Owner approves exactly which functions may run: sandbox diagnostics, chosen
  synthetic targets, explicit test recipients, or live delivery. Connecting a
  provider is not approval to send/charge.
- [ ] Verify Gmail sender/alias and scopes; approve recipient, template and category.
- [ ] Approve Twilio sandbox or live sender, business/templates and customer consent.
- [ ] Approve Stripe account/mode and test checkout contract; never mix sandbox
  callbacks or idempotency keys with live credentials. Live charging needs a
  separate explicit approval.
- [ ] Approve Salesforce org/sandbox, Lead fields, API permissions and uniqueness
  key. Resolve unmapped custom storage fields with the partner.
- [ ] Resolve managed OpenAI through native approval/configuration if available.
  Missing platform access is an acknowledged blocker; do not request a personal
  OpenAI key or borrow source-project managed credentials.

### 2. Reconcile restored queues before any worker or credential activation

- [ ] Coordinate the original site's write pause and final synchronization. Do not
  overwrite production/customer data or re-seed restored settings.
- [ ] Export/read-only inventory of CRM rows by status, event, quote, external ID,
  attempts and source-cutover time. Treat `pending`, `dry_run`, `failed` and
  `sent` independently; reconcile against the original site's Salesforce records.
- [ ] Account for newly captured local intent versus copied backlog. Explicitly
  approve an allowlist of rows to release; attaching CRM credentials currently
  makes old `dry_run` entries eligible, so never treat attachment as harmless
  activation.
- [ ] Identify accepted-but-not-recorded operations and prior email/campaign/
  WhatsApp sends. Do not replay ambiguous rows blindly. Determine suppress/retry/
  investigate decisions with the owner and preserve an audit trail.
- [ ] Establish durable provider operation IDs, database uniqueness and worker
  claims; test crash-after-provider-acceptance and concurrent instances against
  synthetic fixtures. Sent-row skipping is not global exactly-once delivery.
- [ ] Confirm expiry processing won't unexpectedly change restored payment
  deadlines/assignments. Collection expiry is also a background worker.
- [ ] Retain recoverable backups; no restored backlog was delivered by this task.

### 3. Published URLs, webhooks and domain coordination

- [ ] Obtain the actual published URL from deployment metadata, not a development
  domain or inferred hostname. Configure a trusted `APP_URL`, sender links and
  OAuth redirects without changing the original domain prematurely.
- [ ] Register Twilio inbound and status callbacks at the approved HTTPS published
  URL. Verify exact externally signed URL, reverse-proxy forwarding and invalid
  signatures. Enable only after durable MessageSid deduplication and callback
  failure/retry behavior are verified; current inbound processing can duplicate
  messages and status updates can regress.
- [ ] Register/signature-test Stripe events only after the payment event handler
  contract exists and duplicate/out-of-order events are isolated-tested.
- [ ] Verify email sender-domain DNS/alias approval and partner embedding origins.
  No domain transfer or DNS change is authorized here.

### 4. Worker scheduling on the current deployment target

The checked-in target is **Autoscale**, not an always-running worker service.
Official Replit documentation says Autoscale scales to zero when idle and scales
capacity with traffic; Reserved VM runs continuously, and Scheduled deployments
run periodic tasks on a cron schedule.

- [ ] Do not rely on `setInterval`/startup timers for reliable delivery while
  Autoscale is idle. More than one app instance can also invalidate an in-memory
  `workerRunning` mutex. The CRM startup timer can drain a backlog after restart.
- [ ] Decide and explicitly approve scheduling: a durable scheduled job with
  bounded batches, or an appropriate always-on worker. This task does not enable
  workers, create deployments or change deployment target.
- [ ] Prove durable claims, overlap handling, retry/backoff, missed schedule
  recovery, shutdown/crash behavior, read/write production database selection
  and observability without exposing private payloads.
- [ ] Separately assess collection-expiry scheduling, which is not a message
  transport but can change restored booking state.

### 5. Controlled cutover

- [ ] Complete downstream role-specific journey and staging publication checks.
- [ ] Capture provider-specific proof (target/mode, time, safe result identifiers,
  approved scopes), never full credentials or customer message bodies.
- [ ] Implement reviewed evidence-backed readiness/availability and row-level
  release controls; no fixture marks a service verified.
- [ ] Obtain coordinated final approval before disabling migration mode,
  activating workers, releasing selected queues or switching the live domain.
  Ensure only one site's delivery ownership is active.
- [ ] Monitor safe delivery/failure counters and have an owner-approved pause/
  reconciliation plan. Pausing workers does not revoke an already accepted
  charge/message; investigate ambiguous provider results before retrying.

## Official platform references

Consulted during this task:

- https://docs.replit.com/features/publishing/deployment-types
- https://docs.replit.com/learn/projects-and-artifacts/replit-deployments

Worker suitability here is a consequence of documented runtime lifecycle, not
proof that the current deployment has a working production scheduler.
