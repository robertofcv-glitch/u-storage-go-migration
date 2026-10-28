## Current handoff: optional acquisition compatibility (2026-10-28)

**Status: source/build compatibility and disposable authenticated regressions;
published recovery is not claimed. No managed database mutation, backfill,
publication or production restart was performed.**

### Incident and target evidence

The supplied incident at 17:46:44 UTC correlates quote/draft HTTP 503 with
PostgreSQL 42703 and the authored identifier `quotes.acquisition`. Available
published logs corroborate the same `quote-base` failure on assisted drafts at
17:49:00 / 17:49:06 UTC, and `quote-schema-not-ready` on assisted start at
17:49:21 UTC. The serving build still expects this optional column in its base
shape. Existing local uncommitted corrections were preserved and completed;
their presence in the workspace is **not** deployment evidence.

Read-only deployment metadata reports a successful public Autoscale deployment
at `https://u-storage-go.com.mx`; it does not establish that this patch is live.
Production catalog inspection was attempted but rejected because the session
lacks authenticated production-database access. No production schema inventory
or signed-in production recovery is asserted.

The fork initially had no running application process. The existing
`Start application` launcher was started and reported `server.started`, port
5000, at 17:53:45 UTC. Its selected target is a marker-verified loopback
rehearsal on port 55439, dataset fingerprint `4cd868e2692dd9c2`, **not** the
managed development target or production. Read-only catalog inspection of that
actual target found `utm_source` and `commercial_stage` present, with both
`acquisition` and its guard absent. No acquisition migration was applied there.
The existing launcher was not modified or given new schema authority.

Read-only source storage calls against that actual rehearsal loaded four
retained quotes, their unavailable-history markers, a retained detail, and the
metrics source collection (five assisted records). These are actual target
reads, not synthetic HTTP authentication or a claim of a real signed-in UI
session. Requests through the development proxy to quote list, assisted drafts
and assisted metrics returned 401 without a session. The screenshot of
`/admin/dashboard/quotes` reached the public landing page; the protected preview
UI was **not visually verified with real authentication**. No bypass was added.

### Compatibility and evidence boundary

* Base quote ORM queries/default inserts/readiness no longer require acquisition.
  List/detail/draft reads recover optional installed evidence explicitly, with
  `acquisitionAvailable` distinguishing missing schema from installed-null data.
* Basic public and assisted capture/resume and public submission keep working
  without the optional rollout. First-capture flat attribution is retained;
  subsequent saves never manufacture detailed history or rewrite that legacy
  evidence while the rollout is unavailable.
* Complete installation requires the JSONB column plus the exact reviewed,
  enabled row BEFORE UPDATE guard and function body, not matching names alone.
  Partial installation remains readable but never authorizes protected writes.
  Explicit unavailable metadata writes fail atomically; unexpected DB failures
  remain failures.
* Submission reads saved optional evidence under the row lock, preserves first
  arrival, persists a newer latest referral and its coherent flat projection,
  then freezes submission in the same transaction. This closes the dropped
  Promise/ORM-excluded-property paths in the initial local correction.
* A base-list failure is never described as an available base list. Both failures
  show both retry controls and unknown totals, not a successful empty state.
  Either usable collection remains reachable in list and Kanban when the other
  fails. Required-schema/authority failures remain errors.
* Permissions, staff credit, draft privacy/discard, audit, frozen offers,
  payments, dispatch, bidding and outbound safety are unchanged.

### Verification packet

Disposable marker-verified databases use only synthetic records and synthetic
provider sessions. Coverage includes absent, column-only, complete and damaged
guard installations; nonempty authorized list/detail/draft/metrics; ordinary
capture/resume/submission; installed evidence fidelity; submission-only referral
updates; first/latest immutability; atomic rejected writes; missing required
schema/retry; unexpected error propagation; and denied anonymous/client access.
Browser coverage uses controlled fixture responses, not the rehearsal database:
Spanish/English list/Kanban, both failures, either partial failure, both retry
controls, retained rows, no false empty state, and opening retained details.

**Result:** after synchronizing the overlapping main-branch correction, all 13
files listed below passed together in one disposable run, including routed
detail/unavailable-history checks and the retained one-step authenticated
creation/freeze regression. The merged result preserves atomic origin
initialization before finalizing a new one-step quote, without making optional
history mandatory for ordinary capture. Typecheck/dropdown audit and the normal
production build passed again against this same integrated source. The preview
workflow restarted cleanly at 18:26:02 UTC.
Earlier failed fixture runs are not counted as passing evidence; required-schema
failures still occur at their original authority/read boundaries.

Completion validation also passed typecheck, ancillary services, direct
allocation, sourcing/bidding, organization management and code review. The first
`mover-setup` run timed out after 15 seconds waiting for the browser `load` event
on its fleet page; the other five files in that packet passed. The exact complete
six-file command then passed in isolation without source changes or relaxed
product/test rules. This unrelated navigation timeout is disclosed rather than
treated as an acquisition compatibility failure.

```sh
node scripts/run-isolated-tests.mjs \
  server/previewQuoteLoading.integration.test.ts \
  server/quoteSubmission.integration.test.ts \
  server/services/quoteAttribution.test.ts \
  server/assistedSalesAccess.integration.test.ts \
  server/assistedSalesAccess.browser.test.ts \
  server/previewQuoteLoading.browser.test.ts \
  server/quoteAttribution.browser.test.ts \
  server/assistedQuoteStart.integration.test.ts \
  server/adminQuoteVisibility.integration.test.ts \
  server/services/finalOffers.db.test.ts \
  server/services/quoteFinance.db.test.ts \
  shared/quoteAttribution.test.ts client/src/lib/attribution.test.ts
npm run check
npm run build
```

The normal build was run without installing optional schema or adding build
hooks. Existing bundle-size/import.meta warnings are not proof of runtime
failure or a compiled-release functional test; broad compiled-release
validation remains its separate existing work item.

Early runs exposed fixture/assertion issues, not reasons to relax the product:
synthetic rows must include the required canonical service mode; guest capture
must still return only an ID; required-schema failures can occur in the viewing
authority guard before the detail handler. The browser harness also now routes
list-to-detail navigation reactively and checks the actual details tab rather
than accepting a changed URL while still rendering the list.

### Separately authorized release checklist

1. Approve a bounded current-code release and identify its source/build and actual
   database target. **Do not apply acquisition migration merely to fix viewing.**
   Review any publishing schema diff and reject destructive removal of already
   installed optional evidence; a code compatibility release is not approval of
   broad schema push, backfill or guard/feature activation.
2. Refresh read-only catalog metadata on the actual published target when access
   is authorized. Preserve all existing optional values and guards. A complete
   origin rollout is a separate decision with target-specific approval.
3. With real authorized Ventas/Commercial/superadmin sessions, read saved quotes,
   started drafts, detail and assisted metrics; switch list/Kanban and retry.
   Check safe request diagnostics for absence of the old acquisition failures.
   Verify forbidden roles still receive 401/403 and unavailable history is
   labeled accurately. Do not create live records, submit, deliver or charge as
   part of this read-only recovery check.
4. Only report published recovery after those real signed-in reads succeed.
   Local source tests, a successful build, a task merge, startup logs or the
   public landing screenshot alone do not establish that outcome.

---

## Historical handoff: retained bidding schema (2026-10-26)

**Status: code compatibility is tested in disposable fixtures; published recovery
is pending a separately approved release and real authorized list/detail reads.**
No managed database was mutated, no feature was activated, and no production
publication or restart was performed for this repair. Earlier rehearsal results
below are historical observations, not evidence about today's published target.

### Incident boundary and current destination

The supplied published incident is `/api/admin/quotes` 503 / PostgreSQL 42703 at
2026-10-26 03:08 UTC, request
`99179961-1011-4055-aea4-673669ab63af`. Its authored metadata diagnostics name
`quote_bids.round_id`, `quote_bids.bid_terms`, `quote_invitations.round_id`,
and `quote_invitations.delivery_evidence`. The storage list/detail used complete
bid/invitation ORM rows, even with bidding independently disabled.

Read-only deployment metadata during this repair showed a successful public
Autoscale release created at 02:59:01 UTC, successful at 03:02:11 UTC
(build `19b2f67b-afe1-4269-b9d1-d5dfcde82dae`). This establishes a published build
before the incident, **not** a source SHA or proof of today's signed-in result.
Production catalog inspection was attempted but unavailable because this
session lacks authenticated production database access. The incident's
production catalog inventory therefore remains unrefreshed, not assumed fixed.

The workspace's `Start application` workflow was **not started** at inspection.
There was no running workflow backend whose old process could explain a current
preview API failure. Its configured launcher selects a marker-verified local
rehearsal, not the managed workspace database. Do not confuse either target with
production, and do not apply a migration to compensate for an old process.

The latest merged destination remains `shared/schema.ts`,
`shared/sourcingSchema.ts`, and the reviewed `0064_direct_sourcing.sql` /
`0065_sourcing_bidding.sql` definitions and database guards. History inspection
confirmed the newer direct-sourcing and bidding changes are present. Sourcing
exports, quote/invitation/bid relationships, preference fields, review metadata,
modern UI and versioned workflows are retained; no verified accidental schema
export or relationship removal was found to restore.

Read-only **managed development** catalog inspection found:

| Dependency | Current observation (not a production claim) |
| --- | --- |
| Bids / invitations | Exactly the four independently staged columns above absent; other ORM bid/invitation columns, including client preference fields, present |
| Sourcing destination | `sourcing_launch`, `sourcing_commitments`, `sourcing_commands`, `sourcing_rounds` absent |
| Keys / indexes / guards | Bid/invitation primary-key indexes present; no sourcing indexes or sourcing triggers installed |
| Discard closures | Table absent; existing explicit absence handling permits reads, not discards |
| Commercial evidence | Optional gaps: `quote_offer_revisions.snapshot`, `.payment_request`, `.prepared_at`; `quote_customer_decisions.delivery_key`; `service_collections.offer_revision_id`; `quote_final_offer_states` and `quote_payment_receipts` absent |
| Other authored base/related quote reads | No additional missing identifiers found in the current quote-read dependency inventory |

Existing commercial-read capability checks continue marking unavailable evidence
explicitly. No evidence was reconstructed. This source database inspection does
not replace the target-specific readiness work or certify every optional
financial/execution table. Preview-preflight, compiled-release testing and
multi-target release gates remain their existing separate work items.

### Minimal additive reconciliation proposal — not executed

**For the observed four-column quote-read gap only**, the exact forward additions
already specified in reviewed migration 0065 are:

```sql
ALTER TABLE quote_invitations ADD COLUMN IF NOT EXISTS round_id varchar;
ALTER TABLE quote_invitations ADD COLUMN IF NOT EXISTS delivery_evidence jsonb;
ALTER TABLE quote_bids ADD COLUMN IF NOT EXISTS round_id varchar;
ALTER TABLE quote_bids ADD COLUMN IF NOT EXISTS bid_terms jsonb;
```

These are an approval/review inventory, not a new production migration runner.
They are **not necessary for compatibility viewing**, and applying just these
four columns is **not full sourcing reconciliation**. They must remain nullable,
without data copies, inferred delivery, rewritten historical IDs, invented round
packets, defaults that manufacture evidence, or launch updates.

For the separately approved complete destination, reconcile the actual target
against reviewed 0064 and 0065, preserving any already-installed additions:

* 0064: `quotes.sourcing_required` (false default), `.sourcing_version` (0 default),
  `dispatch_assignments.sourcing_commitment_id`; complete sourcing launch,
  commitments and command tables; primary keys on their `id` columns.
* 0065: the four columns above; `sourcing_launch.bidding_enabled` (false default);
  `sourcing_commitments.round_id` / `.bid_id`; complete sourcing rounds table
  with its `id` primary key and immutable packet/winner evidence.
* Unique indexes: `sourcing_one_current(quote_id) WHERE current`,
  `sourcing_quote_version(quote_id,version)`,
  `sourcing_command_key(quote_id,key)`,
  `sourcing_round_current(quote_id) WHERE current`,
  `sourcing_round_invitee(round_id,mover_profile_id) WHERE round_id IS NOT NULL`,
  `sourcing_round_bid(round_id,mover_profile_id) WHERE round_id IS NOT NULL`;
  preserve `sourcing_partner(mover_profile_id,current)` and
  `sourcing_one_active_assignment(quote_id)` with the reviewed active-assignment
  predicate. Preserve original quote/invitation/bid ownership foreign keys.
  The reviewed sourcing tables deliberately use soft IDs; do not invent a
  different FK contract as an incident workaround.
* Reviewed enabled triggers and functions:
  `sourcing_packet_guard` → `guard_sourcing_packet`,
  `sourcing_command_guard` → `guard_sourcing_command`,
  `sourcing_quote_guard` → `guard_sourcing_quote` (0064);
  `sourcing_round_guard` → `guard_sourcing_round`,
  `sourcing_bid_guard` → `guard_round_bid` (0065).
  ORM export installs neither their reviewed bodies nor their protections.

Before target-specific approval, inspect `information_schema.columns`,
`pg_constraint`, `pg_index` / `pg_indexes`, and `pg_trigger` with
`pg_get_triggerdef` / `pg_get_functiondef`. Validate types, nullability, defaults,
key columns, uniqueness, partial predicates, validity, enabled trigger events
and reviewed function bodies, not names/counts alone. Unexpected types, orphaned
references or duplicate candidate keys require explicit review, never deleting
business rows to make an index install. No schema reconciliation is authorized
by the compatibility patch.

For managed targets, use the platform's separately approved schema/publishing
flow; do not add an application migration runner, build hook, request DDL or
startup repair. Review the exact additive target diff, reject unrelated
destructive changes, preserve optional installed columns, and explicitly account
for reviewed SQL guards that an ORM diff alone does not supply. Do not install
the entire sourcing/finance set just to restore quote visibility.

### Compatibility contract and strict commands

Historical bid/invitation helpers now directly select every required historical
column while extracting only the four staged fields from PostgreSQL whole-row
JSON. Installed modern values (including partial upgrades and JSON payloads)
remain intact; absence never creates a successful empty bid/invitation array.
Each row reports `biddingMetadataAvailability` by field, distinguishing absent
schema from installed-null evidence. List/detail report
`biddingMetadataUnavailable` when a returned historical row has unavailable
metadata; this is a read marker, **not a global bidding capability or approval**.
Empty historical collections remain genuinely empty. Both current sales views
and retained admin views show the bilingual notice for affected records.

Only these four optional fields have compatibility treatment. Missing base or
required historical columns still fail with the existing authored stage,
allowlisted identifiers, HTTP 503 and retry. Unexpected errors and authorization
failures are not swallowed. Discarded drafts, customer/mover scope, quote
permissions, sent-offer immutability, payment and dispatch remain authoritative.

Modern bidding commands additionally require complete destination columns,
primary keys, usable unique indexes, enabled reviewed guard functions and the
independent reviewed bidding launch record. Missing schema/guards returns 503;
absent rollout approval remains 409. A same-named no-op guard is rejected.
Commercial selected-bid validation fails closed if this schema is unavailable.
The historical client-preference direct UPDATE adapter is read-only too: safer
historical reads must not reopen a write path on a database without bid guards.

### Verification and approval boundary

Disposable tests exercise nonempty historical invitations/bids with the exact
four-column gap, authorized HTTP list/detail/filter and retry, received/sent
cards and Kanban, partial metadata fidelity, forward 0064/0065 installation and
reapplication, complete modern field reads, denied commands/transport, disabled
or replaced guards, missing indexes, required-column diagnostics, retained draft
closures, and unchanged historical data across reads/rejected commands.

The runnable regression packet is:

```sh
node scripts/run-isolated-tests.mjs \
  server/quoteBiddingCompatibility.integration.test.ts \
  server/previewQuoteLoading.integration.test.ts \
  server/previewQuoteLoading.browser.test.ts \
  server/adminQuoteVisibility.integration.test.ts \
  server/sourcingCompatibility.integration.test.ts \
  server/sourcingBidding.integration.test.ts \
  server/sourcing.integration.test.ts \
  server/services/finalOffers.db.test.ts \
  server/services/quoteFinance.db.test.ts
npm run check
```

After a separately approved minimal current-code release:

1. Record the actual deployed build/source identity and target label. Confirm it
   contains this compatibility code; do not use a hot-reloaded client as proof
   the backend restarted. Refresh target catalog metadata without customer data.
2. With a **real authorized session**, request `/api/admin/quotes`, exercise
   received/sent filtering and Kanban, open a retained historical quote, and
   verify nonempty original invitations/bids, ownership and available metadata.
3. Confirm unavailable evidence is explicit and unsupported actions remain
   denied. Verify unauthorized reads remain 401/403 and discarded drafts remain
   inaccessible. Do not perform live test writes, deliveries or payments.
4. Correlate real response status/time with safe authored diagnostics. If the
   read still fails, use its exact allowlisted stage and missing identifiers;
   never suppress required-schema errors or claim success from an empty list.

**Outstanding:** authenticated production catalog inspection, separate release
approval/publication, and real authorized published list/detail verification.
An isolated browser fixture or public sign-in screenshot is not that evidence.

The local rehearsal workflow was subsequently started with the existing
configured launcher and came up cleanly (`server.started`, port 5000). A
signed-out screenshot of `/admin/dashboard/quotes` reached the public landing
page, not the admin UI; no authentication bypass was added. Signed-in UI behavior
was verified only with controlled synthetic browser sessions. Typecheck, retained
schema/HTTP tests, bilingual quote/Kanban browser tests, existing bidding
integration/browser tests, historical sourcing compatibility, direct sourcing,
final-offer and quote-finance regression files passed across disposable runs.

---

# Quote-loading compatibility release handoff

## Preview investigation — October 23, 2026

### Current evidence (not a claim of confirmed historical root cause)

The assigned fork initially had `Start application` **not started**. Starting its
configured `npm run dev:launch` runs `scripts/launch-preview.mjs`, then
`node --import tsx server/index.ts` (Node v20.20.0, source runtime, not
`dist/index.cjs`). It selects the already-existing, marker-verified loopback
rehearsal database `launch_4cd868e2692dd9c2` on port 55439. There is only one
`launch_*` database in that local cluster. No new database, copied data, schema
reset, broad push, new migration, or production action was used for this repair.
The startup script retains its pre-existing reviewed local migrations; its
marker check now precedes **all** of those migrations, rather than only the
later ones. No migration was added or authorized.

Read-only metadata and direct storage verification against that existing target:

| Dependency | Observed result |
| --- | --- |
| Base quote/user selections | All authored columns present |
| Inventory, service assignments/catalog, add-ons, invitations, bids, mover/user reads | All authored columns present |
| Commercial evidence tables | All authored columns present in **this local rehearsal only** |
| `assisted_draft_closures` | Table absent; exact absent ORM identifiers are `quote_id`, `discarded_at`, `discarded_by`; existing absence check skips the query safely; discard remains unavailable |
| Existing-bodega measurement columns | Separately unavailable; detail reports `storageExistingMeasurementsAvailable: false` |
| List / every detail / repeated list | 3 / 3 / 3 successful records |
| Retention | 3 quotes, 16 inventory rows, 1 user; internal before/after row fingerprints compare equal; no customer values or fingerprints printed |

The old loopback PostgreSQL log contains two October 15 errors naming
`commercial_stage`. Those are **not** evidence of the later reported preview
failure. No fresh `42703` was reproduced after starting the configured workflow.
The exact missing identifier, failing stage, and process/database identity of
that **historical** incident therefore remain unconfirmed. Do not relabel the
old optional-measurement hypothesis, the October 15 errors, or the absent but
properly gated closure table as a confirmed root cause.

### Diagnostic changes and repeatable checks

Run `node --import tsx scripts/check-preview-quotes.ts`. It has no remote-target
argument, ignores the inherited database URL, verifies the rehearsal proof and
target marker, forces its storage pool read-only, checks list/all details/retry,
compares retained records internally, and prints only safe identity metadata,
authored missing schema identifiers and aggregate counts. It does not create or
migrate a database or invoke authentication/provider/outbound services.

`quote.read_failed` now identifies authored stages: base, closures, evidence,
inventory, services, add-ons, invitations, bids, people, mover and optional storage
metadata. For `42703`/`42P01` only, a read-only metadata probe compares that stage's
authored dependencies. `missingIdentifiers` accepts only explicitly modelled
table/column pairs; error messages, SQL/parameters, credentials, customer values
and arbitrary database error fields are never logged. Probe failure leaves the
original error intact and is not interpreted as missing schema. Missing
commercial capability reports its exact authored identifiers separately through
`quote.read_schema`; it does not install schema or validate payments.

The main quote page now displays the same explicit unavailable-commercial-
evidence notice as the dashboard quote section. Unexpected admin detail failures
use a generic retryable 503, not a raw database message; discarded drafts retain
their 410 response. Required-schema failures are not converted to empty lists.

Verification:

- `npm run check` passed.
- Isolated database tests passed: `adminQuoteVisibility.integration.test.ts`,
  `quoteReadDiagnostics.test.ts`, `quotePersistenceRepair.integration.test.ts`,
  `quoteLifecycleCompatibility.db.test.ts`.
- `previewQuoteLoading.integration.test.ts` passed using real application routes
  with an isolated synthetic Clerk boundary: list/detail 200, unavailable
  commercial evidence marked truthfully, required drift 503, recovery retry
  200, anonymous 401, client 403, discarded detail 410 and closed quote omitted.
- `previewQuoteLoading.browser.test.ts` passed: the real admin page's Spanish
  and English Retry controls recover from 503, show the saved quote and explicit
  unavailable-evidence notice, and navigate to its rendered detail. Provider
  identity and API responses in this browser test are synthetic.
- Existing `assistedDraftClosure.integration.test.ts` passed, including its
  actual database guards, retained records and concurrent writes.
- Required-column diagnostics were verified by reversible column renames in
  disposable fixtures: `quotes.commercial_stage`, `users.timezone_source`,
  `assisted_draft_closures.discarded_by`, `quote_services.follow_up_owner_id`;
  unrelated `inventory_items.notes` absence still fails list and detail.
  These fixtures are not claimed to reproduce an unconfirmed incident.
- After the development workflow restart, startup reported `fresh-launch` ready
  and port 5000 serving. The existing-database check again passed 3/3/3.
- Actual proxied preview anonymous requests returned 401 for both admin list
  and detail. Screenshot of `/admin/dashboard/quotes` rendered the normal Clerk
  sign-in screen. **No authorized real preview session was available**, so the
  signed-in running-preview list/detail/Retry UI was not verified.

### Published evidence stays separate

Previously supplied published logs (October 22–23) run `dist/index.cjs`, report
`quote.schema_checked: ready`, and pair `/api/admin/quotes` 304 responses with
`quote.read_schema: not-ready`, `missingCount: 35`. This is a different runtime
and schema state from the local rehearsal's complete commercial dependencies.
Those logs contain no identifiers and are not proof of verified financial
evidence or of preview recovery. No new production database queries, restarts,
schema/data changes or publication were performed.

### Remaining acceptance limit and narrow handoff

The historical failure is not conclusively resolved by these observations.
Before claiming that incident fixed, an authorized operator must reproduce the
affected signed-in preview request on the database/process where it occurred.
Use its generated `X-Request-ID` to correlate `quote.read_failed` stage and
allowlisted `missingIdentifiers`; do not request cookies or tokens in chat.
If the failure does not recur, record list/detail/retry 200s and the runtime/
marker identity rather than inventing a missing column. Any mandatory drift
must receive a separate, narrow reviewed repair; no blanket DDL fallback was
introduced. Publication and production checks still require separate release
approval, as do storage measurement, discard, finance/payment and outbound
activation. No real signed-in production recovery is claimed.

---

## Evidence and limits

The supplied October 22, 2026 production evidence reports admin quote-list 503s
with PostgreSQL `42703`, plus two missing quote columns and blocked startup repair.
The reviewed model included `storage_existing_area_m2` and
`storage_existing_height_m` in every full quote selection and saving-readiness
inspection. Their own rollout documentation requires separate approval.
These are the strong two-column hypothesis, **not confirmed live identifiers**:
the read-only production metadata request in this workspace was denied because
production database access requires an authenticated user. No customer data or
connection credentials were read.

The exact mismatch was reproduced in disposable PostgreSQL by installing then
dropping only these two columns. Authenticated fixture admin lists, details,
draft creation/resume and ordinary edits succeed; capture readiness and the
scoped public capture/submission flow work without optional columns. Complete
schema tests retain real decimal persistence, validation, clearing, and assisted
finalization. Required-column failure and commercial evidence compatibility
remain separately tested. Reads do not change saved quote rows.

## Safe repair

Optional measurements are no longer part of base ORM SELECT, INSERT defaults,
RETURNING, or required-schema inspection. Explicit detail/resume metadata reads
check both columns; when unavailable they report availability false and omit
measurement values. Measurement persistence uses an explicit update inside the
existing quote transaction. Positive input with unavailable schema fails with
503 `STORAGE_MEASUREMENTS_UNAVAILABLE`, without saving the other edited fields.
Null resets do not require nonexistent columns. No blanket database exception
fallback is used.

This is a code-only compatibility repair, not storage-feature activation.
Do not run 0023, broad ORM pushes, commercial/finance migrations, data copies,
cleanup, or production restarts as part of it. In particular, do not let a broad
schema diff remove optional columns if already installed: the reviewed optional
migration remains their authority, outside the base ORM table.

Existing-platform account mode, migration mode, general read-only protection,
request-scoped quote writer, saving approval digest, ownership/role checks,
commercial evidence rules, payments and outbound restrictions are unchanged.
Missing measurement schema is not a new reason to authorize startup DDL.

## Checks requiring separate approval and real production evidence

No publish or production recovery is claimed. Before an approved release:

1. An authorized operator should inspect only `information_schema.columns` for
   `public.quotes`, checking the two optional identifiers above and any actual
   missing mandatory identifiers. Do not log SQL errors, connection strings,
   quote payloads, or customer values. A two-column count alone is insufficient
   to prove which columns are missing.
2. Review the code-only release against the existing-platform, read-only
   deployment; retain all current launch/migration/outbound/finance settings.
   Do not approve unrelated schema changes in any release diff.
3. After an explicitly approved publish, inspect authored startup events:
   `quote.schema_checked` should report `ready` with the existing saving approval
   and mandatory schema intact. Optional absence alone must not log a two-column
   required-schema repair block. Other mandatory gaps must still block.
4. With a real authorized admin session, verify `/api/admin/quotes` returns 200
   and existing quote rows, and open existing details. Verify customer links,
   inventory quantities, commercial stages, and explicit unavailable commercial
   evidence where applicable. Do not interpret missing evidence as sent or paid.
   Confirm forbidden/unauthenticated users still cannot read admin quotes.
5. Resume an assisted draft without changing it. Absent optional schema must be
   marked unavailable, not represented as saved measurements. With separately
   approved test edits, measurement attempts must fail explicitly and must not
   modify the draft; ordinary edits remain subject to existing write safeguards.
6. Only after a **separately approved saving check**, submit a designated test
   quote through the normal capture path and verify its inventory and contact
   association. Do not enable payment, outbound delivery or general writes.

Enabling persisted measurements remains the separate existing storage-rollout
work item. Isolated Clerk fixtures are not evidence of a real signed-in
production session.
