# Release preparation and approval gates

Review date: **2026-10-12 UTC**. This is the current decision matrix; the October 8
reports remain historical evidence. Nothing here authorizes publication, copying,
repairs, deletion, provider registration, queue release, scheduling or cutover.

## Separate verdicts

**Protected staging: implementation prepared, publication blocked.** The compiled
application can be verified on isolated synthetic data. The restored database
still lacks four new durability tables and two SID uniqueness indexes. Their
reviewable additive diff has **not** been applied. Current source contents,
reconciliation decisions, access protection and initial-copy approval are required.

**Customer launch: blocked.** No published-origin, actual OAuth/session,
live recipient, provider callback, payment or final synchronization proof exists.
`MIGRATION_MODE=true` remains effective, including production-scope inheritance.
The original site/domain/authentication and restored records were not changed.

## Environment and evidence boundary

Final checks: **291 isolated tests / 41 files**, **34 compiled staging checks**,
**18 missing-policy fixture checks**, **13 verifier/deployment-safety checks**;
strict type check and build passed. See
[`../reports/release-blockers/verification.json`](../reports/release-blockers/verification.json).
The running development workflow restarted cleanly. An isolated compiled login
page was visually checked; signed-in role journeys were verified separately on
synthetic desktop/mobile fixtures, not on restored customer data.

- Fresh strict main-workspace type check initially passed; final checks and
  synthetic journey results are recorded in the launch matrix.
- Official Publishing metadata reported success, **not deployed**, no URL and
  no production database for this workspace. The approved production read-only
  table-count attempt confirmed that no production database exists here. This is
  **not** proof of the original site's status or settings in another workspace.
- `.replit` retains Autoscale, `npm run build`, `npm run start`; recovery command
  is `npm run start:safety-gate`. No configuration or deployment target changed.
- Secure production presence check found shared `MIGRATION_MODE=true`, and
  presence of session, Anthropic and Google secrets; no values were returned.
  Worker invocation authorization is absent. Do not attach source credentials.
- Fresh aggregate report:
  [`../reports/release-blockers/migration.json`](../reports/release-blockers/migration.json).
  Repeatable-read, read-only, rolled back; 99 modeled tables, 13 count
  differences, **six genuine additive schema blockers**. It is intentionally not
  green. New tables have no historical baseline.
- Historical database archive and supporting-file archive both passed the
  existing authenticated-decryption/SHA-256 verification against their private
  local originals. No plaintext was emitted or restored. This proves local
  historical archive integrity, **not current source ownership/freshness**.
- Archived schema was inspected privately. Safe metadata confirms both sets
  of three partial membership indexes, non-null quote service mode, timezone-aware
  service activity timestamps and historical company bookkeeping.
- Read-only assigned-role repair preview reports no proposed changes and no
  assigned-policy repair findings. This does not establish whole-catalog source
  parity. All custom and differing policies remain untouched.

## Original structural findings: justified dispositions

| Finding | Source/application evidence | Disposition and safe proof |
|---|---|---|
| Customer membership uniqueness | Authenticated archive and current catalog use three `IS NOT NULL` partial indexes | Model exact predicates. Verifier checks keys **and** predicates; arbitrary partial indexes cannot satisfy full uniqueness. Synthetic inserts reject duplicate user/email/token and allow null identities. |
| Partner membership uniqueness | Same three archived predicates | Same correction and tests; no index drop or constraint weakening. |
| Quote `service_mode` nullability | Archive and migration `0005_quote_service_eligibility.sql` require a classified non-null mode; creation derives it | Correct model to non-null; require derived mode before insertion. Null insertion fails in isolation. Do not loosen restored constraints or backfill customers. |
| Service activity timestamp | Archive records `timestamptz` | Match timezone-aware model; no timezone conversion or historical timestamp rewrite. |
| Extra company migration marker | Archive and migration `0003_generalized_companies.sql` define key/completion bookkeeping | Model and retain it. Its +1 count remains a reconciliation item, not disposable telemetry or a reason to re-run backfill. |

The next schema review is [`release-schema-review.sql`](release-schema-review.sql):
four additive tables, two partial SID indexes, aggregate duplicate preflights,
short lock/statement limits and preservation-first rollback. Nothing is wired into
startup, post-merge setup or production migrations. Drizzle exported schema is
used **only** in newly created test databases.

## Every current count difference

These are verified counts against the **October 6 historical** baseline, not
current-source differences. Unlisted tables have aggregate count parity only;
same-count edits, content, credentials and media references are not thereby equal.

| Table | Historical → staged | Proposed disposition / owner decision |
|---|---:|---|
| companies | 13 → 32 | Preserve +19; privately reconcile company provenance/dependencies against fresh source. |
| company_memberships | 13 → 32 | Preserve +19; review ownership, invitation and user linkage with companies. |
| partner_company_memberships | 2 → 9 | Preserve +7; review grants and invitation lifecycle; no inferred test cleanup. |
| user_roles | 37 → 41 | Preserve +4; confirm authorized assignments and effective permissions. |
| platform_roles | 4 → 10 | Preserve +6, including custom policies; assigned-role repair preview is not catalog parity. |
| platform_role_modules | 35 → 86 | Preserve +51; private module-level policy diff, no wholesale reseed. |
| admin_workspace_sections | 0 → 18 | Retain pending owner review of layout configuration. |
| quotes | 13 → 14 | Preserve +1 and all dependent inventory, services and audit history. Counts cannot identify a disposable quote. |
| sessions | 1 → 4 | Owner must choose retain/invalidate after final sync; reset tokens reviewed separately. No session changes made. |
| activity_logs | 114 → 117 | Preserve +3; classify as telemetry review, not automatically exclude. |
| quote_activity_log | 27 → 28 | Preserve +1; retain commercial/audit provenance. |
| marketing_page_views | 1594 → 1681 | Preserve +87; explicit exclusion only after owner approval and reference review. |
| company_migration_markers | 0 → 1 | Preserve bookkeeping; establish when/where backfill ran before accepting reconciliation. |

Additional fixed checks: four historical CRM entries remain unreleased; archived
media manifest contains **489 entries**. Backlog counts and archive integrity do
not certify per-record delivery history or runtime file completeness. A fresh
private file/reference comparison and published downloads are still needed.

Fresh approved read-only SID preflights report **0 duplicate unified SID groups**
and **0 duplicate legacy SID groups**; the current CRM backlog aggregate is **4**.
Repeat these preflights immediately before any approved index application; these
counts authorize neither schema application nor backlog release. The exact SQL
proposal and its empty-table reversal were executed only in a new synthetic
fixture; all six existing membership partial indexes survived.

## Implementation and unresolved gates

| Area | Implemented/local proof | Blocker and precise next action |
|---|---|---|
| Email / WhatsApp outbound | Durable persisted identity, payload conflict detection, atomic claims, accepted result replay, SDK retry suppression and timeouts. Unknown network/5xx, stale send claim, missing acceptance, or accepted/local-write failure park for review. Manual browser intents survive errors/reloads. | Approve additive schema. Review sender identity, consent and recipients. Review ambiguous rows against provider evidence before any resend. No exactly-once promise or blind recovery. |
| WhatsApp inbound/status | Atomic SID/message/unread transaction, sender serialization, unique SID indexes, signed URL checks retained, status receipt survives callback-before-local-write, monotonic status updates, storage failures return 503 for provider retry. Legacy reply now requires real provider acceptance instead of fabricating `sent`. | Approve index preflights, canonical published URL, consent/template/provider registration and protected callback access. Real callbacks remain migration-blocked. |
| CRM | Cross-instance PostgreSQL worker lock plus durable per-operation claim/lease; stable quote external-ID PATCH upsert for all events; bounded two-row batches, provider deadlines, backoff, payload compare-before-completion. Credential presence cannot release rows. | Owner approves target Salesforce org and a **unique External ID** Lead field, standard-field/Description mapping, source reconciliation and exact latest payloads per quote. Explicit per-row release table remains empty. |
| Worker invocation | `POST /api/internal/workers/run`, separate application bearer header, constant-time token check, migration and CRM approvals, overlap response, persisted completed/failed/interrupted runs, database-disconnect recovery. | Review scheduling proposal below; do not create a scheduler or tokens as part of preparation. Missing runs remain pending; next approved invocation resumes due rows, not a web startup timer. |
| Collection expiry | Disabled unless separately approved; batch limit 100; eligibility/deadline rechecked under existing quote lock to prevent a stale expiry from overriding verified collection. Existing isolated collection/ownership tests remain in the full suite. | Review all restored pending collections, deadlines/timezones, tentative reservations and exemptions. Do not authorize expiry through CRM approval or treat copied bookings as tests. |
| Payments | Existing manual collection verification/waiver/defer/rejection/expiry/refund-record flows tested in isolation. Stripe probe only tests account access shape. | Decide whether **manual collection only** satisfies launch. There is no certified checkout, charge/refund API or signed Stripe payment webhook. If online checkout is required, approve its business contract before implementation. |
| Source sync/recovery | Synthetic SQL rehearsal separates source changes from destination-only data, keeps unknown records and custom policy, rehearses session decision and checkpoint recovery. | Obtain current consistent authenticated source export, source owner approval, timed write pause, media manifest and destination decisions. Historical backup and synthetic rehearsal cannot substitute. |
| Protected staging | Existing built app/safety gate/Autoscale retained; synthetic compiled checks and role journeys. | Review data/schema and initial-copy diff; choose privacy; approve publication separately. Stop if a production target already has records. |
| Published/live validation | Test and owner evidence checklists below | Pending publication and separate provider/metered-test approvals. No actual URL is fabricated. |

### Durable-operation review rules

`delivery_operations` stores hashed payloads and provider identity/results, not
MIME bodies or recipient addresses. `pending → sending → accepted` is atomic at
claim and completion. Expired messaging sends become `review`, never automatically
`pending`; a reliable provider lookup is not assumed. Definitive 4xx rejections
can retry the same identity, bounded to eight claims. A transport timeout or a
provider returning no confirmed identity is **not** definitive rejection.

When evidence proves acceptance, a reviewed compare-and-set diff can record the
provider identity without another provider send. When evidence proves rejection,
owner approval can return an exact reviewed row to pending. If acceptance cannot
be established, keep parked and contact the operator; do not silently call it failed.
Do not export record-level details, tokens or provider payloads in reports/logs.

For internal email callers without explicit event identity, normalized content
fingerprint conservatively suppresses identical content. Deliberate repeated
manual actions use a new acknowledged browser intent. If a user abandons a send
or loses its browser session, operators must reconcile before starting a fresh
intent. This is intentionally stricter than blind resend, not proof of delivery.

PDF email uses the request intent or a stable quote/offer/review-version identity,
not a newly generated PDF filename. Regenerating a different attachment under the
same identity is a payload conflict and must be reconciled, not another send.
Provider acceptance and final offer/history persistence remain distinct steps;
an accepted email with missing offer history needs an operator-reviewed local
completion, never a fresh provider operation.

CRM release eligibility is an explicit row in `crm_release_approvals`, including
owner, evidence reference and exact `approved_payload`, with `revoked=false`.
Changed payloads lose eligibility. Review copied **and new** entries; no date/count
heuristic distinguishes them. An authorized later operator must review a private
diff before inserting approvals, not run a broad `INSERT ... SELECT` over backlog.
Set `CRM_WORKER_APPROVED`, `CRM_MAPPING_APPROVED` and the reviewed
`SALESFORCE_EXTERNAL_ID_FIELD` only after activation approval; these are not set
here. Configure provider External ID as **unique**, not merely indexed.

## Owner-reviewable Autoscale scheduling proposal

**Recommended:** retain Autoscale for web traffic; after explicit approval, use an
external managed scheduler to invoke the published HTTPS worker endpoint once per
minute. A separate Scheduled deployment/project is an alternative requiring its
own review; do not change the current web deployment to Scheduled or Reserved VM.
No scheduler was created or enabled.

Use `X-Worker-Authorization: Bearer <application-worker-secret>` obtained through
secure configuration, not chat. For a private deployment, the scheduler also
needs a **production** external access token in Publishing → Adjust settings →
Security, sent separately as `Authorization: Bearer <publishing-token>`. The app
header avoids conflicting with platform access protection. Rotate both separately;
check whether republishing invalidates the Publishing token. Password-protected
URLs are not assumed to support unattended scheduling.

Batch size is two CRM entries per invocation; provider calls have 10-second
deadlines, credential acquisition 4-second deadlines, database connections
10-second deadlines and statements 15-second limits. Overlaps return without
starting a second run; caller timeout is **not** authorization to forcibly release
claims while a provider request remains unresolved. Alert on persistent failures,
interrupted runs, old due approvals and messaging `review` counts using aggregate
metrics. No private payloads in logs.

Database session disconnect releases worker exclusion; operation claims/leases
and accepted records remain durable. Graceful shutdown stops new worker claims and
waits up to 30 seconds for in-flight operations; a hard crash leaves claims to
reconcile. The isolated shutdown test proves timeout does not release an executing
lock. Never use
`Promise.race` to drop a lock while an uncancelled provider operation continues.
Missed runs are recovered by the next explicitly authorized invocation.

**Collection expiry is a separate approval:** keep its timer disabled, review
restored deadlines and exceptions, and select a separately supervised scheduling
path. CRM worker invocation does not expire collections. Do not enable either
timer just because credentials appear.

## Operator synchronization, staging and cutover checklist

Each numbered gate needs a separate named approval and private evidence reference.

1. **Source ownership/recovery:** confirm original source owner, delivery owner,
   current database/media backup identity and authentication; privately verify
   checksums and all file references. Approve a separate recovery target and
   rehearse the approved backup there, not over staged/original/customer data.
   October 6 local archive authentication is available; current source evidence
   remains missing.
2. **Timed write pause:** approve maintenance window and maximum duration. Include
   quotes/accounts, staff/mover edits, callbacks, source queues and jobs. Record
   last accepted write and callback catch-up plan. No source pause was performed.
3. **Final export and private diff:** take consistent current source export after
   pause; record snapshot, UTC completion, schema, counts and media manifest. In
   isolation, compare content and dependencies, not counts alone. Decide every
   destination-only difference, role policy, telemetry exclusion and session/reset
   token policy. Reject any proposal inferred solely from historical counts.
4. **Reviewed staged preparation:** approve exact data and schema diffs and
   before/after checkpoints. Preserve custom roles and unknown records. Apply
   only in the explicitly approved target; run read-only verifier again.
   Resolve all six additive blockers, duplicates and missing baselines before
   calling staging database ready. No automatic schema pushes/startup DDL.
5. **Initial publication/copy:** inspect main-project Publishing settings and
   official destination identity. Stop if production exists with records; never
   copy development into an occupied target. Approve protected publication and
   initial copy **separately**, review schema/rename diff. Keep migration true,
   original domain/site untouched, workers and all delivery disabled.
6. **Protected published verification:** authenticate actual customer/mover/staff
   using original flows; confirm restricted-admin denials, HTTPS sessions, secure
   cookies, CSRF, proxy redirects, QR/embed, media sizes/timeouts/downloads and
   read-only production counts/content against frozen approved baseline. Retain
   private data protection. OAuth redirects and provider callbacks must each be
   compatible with the access policy; Twilio/Stripe may not supply custom access
   headers, so use an approved callback relay/protected-routing design or keep
   provider validation blocked. Do not make customer data public to test callbacks.
7. **Payment launch decision:** manual-only launch needs explicit commercial
   sign-off. If checkout is required, approve merchant/profile selection,
   collection ownership, amounts/currency, deposit/settlement policy, expiry,
   refunds/cancellations and event-authoritative behavior. Then implement and
   test signature/raw-body verification, duplicates/order, ownership, sandbox
   checkout, webhook replay and refunds. A products-list probe is not payment proof.
8. **Provider validation approval:** approve exact target, recipients, consent,
   templates, sandbox/test organization and budget. Gmail: sender alias and inbox
   receipt. Twilio: approved sender/templates, opt-in, window rules, signed inbound
   and status URLs. Salesforce: target org, unique External ID, field mapping and
   stable upsert/restart test against approved fixture leads. Stripe: only after
   contract exists, sandbox session/charge/webhook ownership tests. No live
   messages, registration changes, historical queue releases or charges here.
9. **Activation and single-site delivery:** approve final source parity and
   session policy; source delivery/jobs must be paused before destination becomes
   delivery owner. Reconcile historical provider acceptances privately. Release
   only exact approved queue allowlists. Activate providers individually, workers
   separately, expiry separately; approve disabling migration mode only as part
   of coordinated activation. Begin with owner-approved new operations, not backlog.
10. **Domain cutover:** separate approval after protected-origin evidence and
    monitoring. Preserve `https://u-storage-go.com.mx/QR`. Record traffic owner,
    DNS/domain recovery and source resume decisions. No domain/DNS change here.
11. **Rollback:** on any mismatch, pause destination delivery and preserve evidence.
    Before customer writes, original site remains authoritative; use the independent
    safety gate if app startup is unsafe. After destination writes, freeze/capture
    them and reconcile reverse changes/callbacks before resuming source. Roll back
    compatible code/traffic, not durable ledgers/schema or live data. A restore
    requires a separately approved target and authenticated recovery checkpoint.

Official platform references consulted:
[deployment types](https://docs.replit.com/features/publishing/deployment-types),
[external access tokens](https://docs.replit.com/features/deployment-customization/external-access-tokens),
[development/production databases](https://docs.replit.com/features/data-and-storage/development-and-production).
