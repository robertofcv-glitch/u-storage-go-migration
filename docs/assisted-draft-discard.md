# Retained assisted-draft discard

## Contract

Discard closes pending assisted work, not the commercial opportunity. The quote
stays partial, with its existing commercial and operational statuses unchanged.
Customer association, inventory, creator, acting employee, follow-up owner and
historical events remain intact. There is no undo or permanent-delete action.

The separate `assisted_draft_closures` record stores the quote ID, database
timestamp and real caller ID. Its primary key makes closure unique. The insert
trigger records one `assisted_draft_discarded` activity event in the same
transaction. Repeated authenticated confirmations return the original closure,
including after an uncertain/lost response. No quote-created, submitted,
commercial cancellation or loss event is emitted.

Both API aliases use authenticated staff and the active Sales/quotes workspace
access, followed by the same original-creator-or-superadmin policy. Neither
`canManageQuotes` nor follow-up assignment grants discard authority:

- `POST /api/admin/assisted-quotes/drafts/:id/discard`
- `POST /api/admin/quotes/assisted/drafts/:id/discard`
- Required body: `{ "confirm": true }`, no extra fields.

“Own” means `created_by_admin_id`, the immutable original assisted creator.
There is no fallback to acting employee, customer, follow-up owner or an inferred
creator when evidence is missing. A real superadmin (authoritative wildcard,
not a role string or client flag) may discard any individually eligible draft.
All ordinary staff still need Sales workspace access; no extra quote-management
grant is required. The service repeats authorization under the parent-row lock,
**before returning an existing closure**, so an unauthorized retry cannot read
another person's closure. Actor identity comes only from the authenticated caller.

Draft visibility follows the same immutable creator boundary: a superadmin sees
all assisted drafts; other Sales users see only their own. The server filters
both draft-list aliases and partial drafts in the general quote list/export.
Direct assisted draft reads, resume, save, finalize and follow-up routes enforce
the same rule before entering a write scope. Submitted quote review/follow-up
permissions remain separate. The response supplies `scope: "all" | "own"` for
the localized “All drafts” / “My drafts” heading.

The draft-list response supplies authoritative **per-card**
`drafts[].discard.allowed` and global infrastructure `discard.available` /
`discard.reason` values. Global `discard.allowed` is only a compatibility summary,
never used to authorize cards. Reasons distinguish `schema_unavailable`,
`approval_required` and `writer_unavailable`. The card shows separate native buttons for resume
and discard, a localized identified confirmation, busy state, success and an
explicit retry/check-status error. Success invalidates affected lists; all
remaining drafts are fetched, so the six-card preview replenishes.

## Live activation blocker verified on 2026-10-27 UTC

The managed development database contains all five reviewed discard functions
and nineteen enabled guards for its installed tables. Read-only production
inspection now finds the closure table **present but zero enabled discard
guards**. Table publication therefore has not established this feature's
production readiness. This is an infrastructure block, not a lack of superadmin
authority; the UI now distinguishes that condition explicitly.

Do not claim the live action is repaired or recommend an unchanged republish as
a proven fix. The reviewed custom functions/triggers must reach production via
a supported migration path, with platform migration support if Publish omits
them. Do not overwrite customer data, remove the readiness requirement, run
production DDL from scripts, or add deploy/startup schema mutation hooks.

## Concurrency and retained history

Discard, assisted saves, resume and finalization lock the same quote row.
Assisted multi-write saves and submission events now share a transaction through
request-local transaction context; storage helpers reuse it, with nested
transactions using savepoints. This does not select a privileged pool or create
a quote-saving write scope.

Database guards reject updates to closed quotes and changes/relinking to their
inventory, scope and quote-linked financial/operational commitments. Child
writes lock the parent too, so commitment creation and discard cannot both win.
Existing activity/status history and the closure record cannot be rewritten or
deleted. Eligibility rejects public/submitted quotes, prior submission events,
offers, finance/operational records, bidding/assignment milestones and storage
reservation commitments. Valid partial estimates and unsent inventory remain
retained draft data, not evidence of submission.

Closed drafts are excluded from assisted pending lists, admin Quotes, client
lists/dashboard pending counts and the legacy analytics projections. Assisted
started/submitted/follow-up history remains historical; the commercial funnel
continues to exclude partial drafts. No email, payment, CRM or dispatch action is
called by discard.

Draft retrieval/resume/save/finalize aliases return
`410 ASSISTED_DRAFT_DISCARDED`; the wizard renders an explicit retained-history
message and Quotes button instead of a new-customer form. Old links to the
regular admin quote-detail route show the same explicit closed-draft state
without exposing its edit controls. Database guards also
protect reachable generic/legacy mutation routes and stale wizard autosaves.

## Current task-preview reconciliation — 2026-10-27 UTC

**Scope:** the observations below measure the current task workspace only.
They are not main-workspace or published-site verification. Merging this code
does not carry a task workspace's local PostgreSQL state or its ignored private
approval receipt into another workspace. Do not copy that receipt to another
target, automatically activate discard during startup, or cite a task's success
as evidence that the main preview has been repaired.

The previous report below did not record a dataset fingerprint or a durable
main-runtime attestation. Current evidence cannot prove where that activation
ran, whether its dataset later changed, or why its local state is absent.
The established mismatch is **merged activation code/report versus absent
target-local activation state**, not a proven launcher persistence defect.
Process start times alone do not establish its historical cause.

### Target and bounded repair actually observed

- Socket ownership identified PID 811 as the sole port-5000 backend in this
  task workspace before repair. It was a child of the managed `dev:launch`
  launcher. The two competing processes mentioned in the original investigation
  were not present here; no processes were manually killed.
- Its actual selected connection matched the verified loopback prepared target.
  Dataset digest:
  `4cd868e2692dd9c2969376898581f1ae76b5f951554da2305f8a2006cc3fdb45`.
  Manifest digest:
  `a3e737d5b2f0e4c6d84469881f1c1aab4620968a5c568a72f592f625cd5f3451`.
  Bundle, manifest, rehearsal and database setup marker agreed.
- Before repair, the private receipt was absent (`ENOENT`), the actual backend
  lacked independent approval, and SELECT-only inspection found the closure
  table absent, zero discard guards, and 33 readiness blockers. The selected
  fresh-launch pool was already writable. All required quote/audit columns
  were present; the reviewed migrations needed no compatibility backfill.
- The owner separately approved schema and discard activation for **this exact
  task-preview dataset**, and allowed clearly labeled synthetic drafts. Only
  the existing bounded activation command was run: migrations 0022 and 0026
  within its transaction, then the target-bound private operation receipt.
  No general schema runner, data repair, or change to real drafts was performed.
- One normal managed workflow restart replaced PID 811 with PID 4859. The new
  sole listener selected the same verified dataset and manifest and loaded
  the receipt. SELECT-only inspection then reported `schemaReady=true`,
  `writable=true`, `blockers=[]`, `operationApproved=true` and calculated
  `discardAvailable=true`. Startup reported `target_receipt_verified`.
  This establishes restart persistence **in this workspace on this dataset**.
- `MIGRATION_MODE=true` and `FRESH_LAUNCH_MODE=true` remain set by the existing
  launcher. The already-writable local pool was not made more permissive.
  Source/general read-only behavior, outbound restrictions, payment/worker
  activation and production configuration were not changed.

### Reproduce evidence in the workspace being reported

```sh
node scripts/inspect-preview-assisted-discard.mjs
```

This is read-only: it identifies the unique port-5000 listener via socket
ownership, verifies its working directory and actual prepared-target selection,
checks setup metadata/marker and private receipt, and runs the existing
SELECT-only readiness inspector without starting routes, workers or migrations.
It outputs fingerprints and boolean readiness, never connection credentials.
It refuses ambiguous listeners, wrong targets or mismatched prepared metadata.
`discardAvailable` is a capability calculation, **not an authenticated API
response or a successful discard**.

Run this command in the **main workspace itself** after merging, before
claiming its preview is repaired. If missing schema or approval is found there,
identify that exact dataset/environment and obtain target-specific approval
before using the bounded activation command. The approval above is not an
automatic main-workspace or production rollout. Restart only through the
managed workflow, then re-run inspection against the actual listener.

### Verification limits

The actual unauthenticated preview draft-list request returned 401. No
authorized creator, superadmin or second salesperson browser sessions were
available. Synthetic record approval does not supply those sessions or permit
mocking authentication in the running app. No synthetic or real drafts were
created/discarded on this prepared preview. **Enabled signed-in cards,
confirmation, refreshed counts and retained closure history were not verified
end-to-end here or in the main preview.**

The receipt regression uses temporary directories and covers absent
workspace-local state, target/manifest/operation mismatch, malformed receipts,
and repeated receipt loading across restart. Existing server/browser suites
exercise creator versus follow-up-owner authority, superadmin, retained
closure, stale resume, retries, counts and UI confirmation using disposable
databases and mocked provider/API fixtures. Those results must not be labeled
as signed-in preview evidence. To finish actual preview acceptance, use
authorized sessions and separately approved synthetic records on that target;
check both API aliases, denied owners, retry/stale entry, card/count refresh
and retained history. Never modify a customer draft as a test.

### Checks run for this reconciliation

- `node --test scripts/previewDiscardApproval.test.mjs`: passed.
- `node scripts/run-isolated-tests.mjs server/assistedDiscardScoped.integration.test.ts server/assistedDraftClosure.integration.test.ts server/assistedDraftClosure.browser.test.ts`:
  all three files passed (18 tests including nested subtests). These use fresh
  disposable databases, not the prepared preview.
- `git diff --check`: passed.
- `npm run check`: initially blocked by an unrelated Mover invitation state
  update missing `active`. After synchronization with the newer main-workspace
  invitation fix, the command passed. Conflict resolution retained that main
  file unchanged; this task contributes no Mover invitation changes.
- A screenshot of `/admin/dashboard/quotes` without a session displayed the
  public landing page, not the signed-in dashboard. It establishes only that
  the running public app renders, not that authenticated discard was exercised.

## Actual reported preview acceptance remains blocked — 2026-10-27

A fresh investigation at 20:19 UTC did **not** establish the cause of the
owner's signed-in safeguard warning or perform a runtime repair.

- The exact reported host,
  `c7117eab-12df-444f-ac7a-dc6ff407722c-00-36uke2eenmj8w.kirk.replit.dev`,
  returned HTTP 307 for the draft-list request, redirecting to
  `replit.com/__replshield`. No authorized response was accessible. Redirect
  query parameters and response payloads were not included in evidence.
- The current task workspace's development-host draft-list request returned
  HTTP 401. No authorized owner, creator or second-staff session was available.
  Neither result proves what the owner's signed-in browser receives.
- The SELECT-only listener inspector identified PID 932 on port 5000 in this
  task workspace, verified the prepared dataset and manifest recorded above,
  and found the existing target-bound receipt approved. It reported
  `schemaReady=true`, `writable=true`, `operationApproved=true`, `blockers=[]`,
  `discardAvailable=true`, and target fingerprint
  `352618bd7481da5c236b21ac35f610ad`.
  It explicitly reported `signedInWorkflowVerified=false`.

The reported host has **not** been correlated with that listener. These checks
cannot distinguish a different target, stale backend, request-scoped difference
or stale client state. No schema activation, approval transfer, synthetic
creation, discard, general write activation or application restart was attempted.
No new causal regression can honestly be claimed from this evidence.

**Required next action:** continue in the workspace actually serving the
reported host, with access through its normal authorized session. Compare the
superadmin draft-list availability diagnostics with the listener inspector in
that workspace before choosing a repair. Never request session cookies or
tokens, bypass sign-in, or copy a task workspace's approval receipt. If genuine
target-local safeguards are missing, obtain approval for that exact target
before the existing bounded repair. Then perform the approved labeled synthetic
closure acceptance, retained-history/audit checks, cancellation, retry,
stale-write denial, reload and managed-restart checks there. Actual-preview
acceptance remains unresolved; this is not a completion report.

### Subsequent owner-provided signed-in evidence — 2026-10-27

The owner supplied a screenshot from the currently open preview at
`c7117eab-12df-444f-ac7a-dc6ff407722c-00-36uke2eenmj8w-o0du2mhd.kirk.replit.dev/admin/dashboard/quotes`.
It shows the superadmin all-drafts view with the discard confirmation dialog
open and its confirm button enabled. The owner reports that it seems to be
working. This establishes that the previously disabled control is enabled in
that signed-in view; it does not establish why the earlier warning occurred.
The screenshot contains no completed-discard result or expanded target
diagnostics. No customer identifiers from it are reproduced here.

An unauthenticated request to this newer hostname reached the application:
the dashboard returned HTTP 200 and the draft-list endpoint returned HTTP 401,
without the access-shield redirect observed on the original hostname.
The task listener's fresh SELECT-only inspection at 20:22 UTC still reported
the same prepared dataset, approved receipt, healthy safeguards and fingerprint
recorded above. Correlation with the authenticated response remains unverified.

Successful synthetic closure, cancellation without changes, pending counts,
retained history and unique audit attribution, retry/stale-write denial, reload
and managed-restart persistence remain unverified on the owner's preview.
Do not confirm discard of a real customer draft to obtain acceptance evidence.

### Owner confirmation, retained closure and production boundary — 2026-10-27

The owner subsequently confirmed pressing discard in the signed-in preview.
SELECT-only inspection of the screenshot's draft in the prepared dataset found
one retained quote, one recent closure and exactly one discard audit event whose
admin actor matches the closure actor. The contact snapshot remains present.
No associated registered-user or prospect profile was found by the inspected
joins; without a before-state this does not establish deletion or prove profile
retention. The agent did not create or discard any draft, and the owner did not
establish that this was a labeled synthetic acceptance record.

One managed `Start application` restart replaced listener PID 932 with PID 6045.
The dataset, manifest, approval receipt and target fingerprint remained
unchanged. Safeguards and operation approval remained ready. The retained quote,
closure, contact snapshot and single matching audit event were still present
after restart. Managed logs recorded authenticated draft-list and quote-list
responses with HTTP 200 after restart. The signed-in rendered cards/counts,
confirmation cancellation, stale writes and safe retries were not directly
verified. These observations support the reported recovery but do not establish
the historical warning's cause or complete all acceptance scenarios.

The owner requested that superadmins can discard drafts from all users when
published. Current authority covers individually eligible assisted drafts
regardless of immutable creator; it does not expand discard to public or
customer-created partial drafts. Clarification of that distinction is pending.

A fresh metadata-only **production** SELECT returned:
`closure_table_present=true`, `discard_functions_present=0`,
`enabled_discard_guards=0`. Production configuration inspection found the
independent discard approval configured and existing-platform account mode.
This is separate from the healthy prepared preview: production remains blocked
by missing safeguard functions/triggers. Publishing code or a table declaration
is not acceptance evidence for installing those guards.

Before production acceptance, a separately approved target-specific rollout
must install only the reviewed narrow safeguards from migrations 0022 and 0026,
verify the complete readiness predicate on the actual application writer, and
exercise authorized superadmin access to an approved synthetic draft owned by
another account while preserving ordinary creator-only access. Do not use the
preview activation command against production, copy its receipt, install DDL
at startup, broaden general write access, or discard real customer records as
tests. No production write, deployment or configuration change was performed.

### Implemented extension pending separately approved rollout

The owner clarified that “all users” includes customer-created drafts. Code
now offers eligible non-assisted drafts on the superadmin Quotes screen with
the same named confirmation and retained closure; ordinary staff continue to
see only their own assisted drafts for discard. The new root-only draft endpoint
shares the existing locked closure transaction, but cannot be used by Sales
staff or clients. Submitted quotes and drafts with offer, payment, reservation,
submission or operational commitments still fail closed. Public stale session
save/submission paths and inventory/intake guards cannot reopen a closed draft.
This is not an approval to permanently delete anything.

The narrowly reviewed `migrations/0067_all_user_draft_discard.sql` replaces
the closure eligibility guard with an all-origin draft guard and protects
installed intake/prospect links. It neither changes data nor enables writes.
It must be applied to each intended target only after that target's separate
schema approval, **after** the existing 0022 and 0026 prerequisites. It is
never applied automatically on startup or by ordinary quote writes.
Readiness checks distinguish assisted-only and all-origin guards. Until
0067 is installed on the exact selected writer, customer-draft buttons remain
disabled while previously approved assisted discard may continue.

After a separately approved production rollout, use a metadata-only inspection
to confirm the reviewed functions, triggers, foreign keys, writer writability
and target fingerprint. Check the authenticated superadmin capability endpoint
and lists against that selected target; exercise an approved labeled synthetic
customer-created draft in production only if separately authorized. Verify
its unique actor-matched closure audit, retained history, reload/restart,
safe retries and stale-write denial; also verify ordinary staff cannot
discard another person's assisted draft or any customer-created draft.
Publishing code alone has not demonstrated that Replit will install the
trigger functions. Do not run the preview-only activator against production.

Focused synthetic database regressions cover approval/readiness,
unauthorized staff/client attempts, customer draft closure and immutable
history, submitted/committed denials, and assisted ownership. Browser fixtures
cover superadmin customer card confirmation/cancellation, refresh/reload and
ordinary Sales isolation. These tests do **not** verify the owner's currently
signed-in preview for the new customer-draft path, nor production.

`npm run check` passed. The focused discard/readiness/assisted-start and public
submission integration packet passed, and the expanded bilingual browser
fixture passed. Completion checks initially hit page-load timeouts in
`direct-allocation`, `organization-management` and `mover-setup` while browser
builds ran concurrently. Each exact failing suite subsequently passed
unchanged when run separately; no product permissions, financial deadlines
or assertions were relaxed to obtain those passes.

The owner approved serial execution of the configured browser suites. Each
suite now uses the same workspace-local file lock, retaining the original
test list and assertions while preventing competing cold browser builds.
The type check remains independent. This scheduling change does not activate
discard safeguards or establish signed-in acceptance.

After the code batch, the managed preview restarted cleanly with PID 9393 on
the same dataset and fingerprint. The listener inspector reports assisted
discard ready but `allDraftsAvailable=false`: the new all-origin guard and
intake/prospect child guards have not been activated on this target.
The unauthenticated screenshot renders the public landing page, so it does not
verify the updated signed-in customer-draft controls.

## Refresh and consistent capability inspection — 2026-10-27

The owner requested continuing and delivering the code without access to real
signed-in testing. This delivery therefore does **not** establish that the
reported main-preview failure is repaired. Authenticated preview acceptance,
including final target-local activation if genuinely necessary, is deferred.
No activation was repeated in this task.

### Evidence and changes

The assisted draft query inherited the global `staleTime: Infinity` and disabled
window-focus refresh. Although it refreshed on mounting, a mounted page had no
explicit readiness recheck and could keep displaying an old infrastructure
failure after target readiness changed. This is a confirmed code-level refresh
gap, **not proof that stale state caused the owner's particular screenshot**.

- Draft readiness now becomes stale immediately and rechecks on mount, window
  focus and reconnect. Requests explicitly bypass the browser cache. The existing
  list response remains `Cache-Control: no-store`.
- “Volver a verificar disponibilidad” / “Recheck availability” performs only the
  authenticated list read. It does not resume, create or discard a draft.
  A failed refresh shows the existing retry state rather than presenting an old
  capability as current. Discard controls wait while a check is in progress.
  Failed discard requests invalidate the draft capability as well.
- In existing-platform mode, an approved discard list now inspects the dedicated
  writer's schema and writability in the **same query**. It no longer combines
  schema inspection from the general read-only pool with a separate writer
  boolean. Other modes inspect their existing selected connection. This is
  SELECT-only and grants no request write scope. Mutations still recheck inside
  the locked transaction and require the original confirmation and authorization.
- All pools retain the startup-selected database configuration rather than
  independently reading a possibly changed environment when initialized later.
- Superadmin list responses include a checked time and bounded diagnostics:
  an opaque target/role fingerprint, readiness booleans, operation approval and
  authored catalog blockers. The UI exposes them in “Availability details.”
  Ordinary Sales responses omit infrastructure diagnostics. The same fingerprint
  appears in the standalone inspection so observations can be compared without
  copying database addresses, connection strings, tokens or customer payloads.
  Fingerprints are diagnostic references, **not approval receipts**.

Both assisted aliases continue to use the established original-creator scope.
No draft/customer history, commercial authority, approval receipt, database guard,
outbound restriction or general write policy was changed.

### Verification scope

`npm run check` passed. The following focused packet passed all four files in
fresh disposable synthetic databases with fixture authentication:

```sh
node scripts/run-isolated-tests.mjs \
  server/assistedDraftClosure.integration.test.ts \
  server/assistedDiscardScoped.integration.test.ts \
  server/assistedQuoteStart.integration.test.ts \
  server/assistedDraftClosure.browser.test.ts
```

New assertions cover clearing a schema warning without reloading or submitting a
discard, diagnostic exclusion for ordinary Sales, and matching the dedicated
writer's target/readiness through both list aliases while the general pool
remains read-only. Existing checks cover confirmation cancellation, one retained
audit event, denied owners, superadmin discard, stale save/resume, idempotent
retries and assisted start.

After the coherent change, the managed `Start application` workflow restarted
successfully on the existing prepared target. Startup recognized the existing
receipt; the SELECT-only listener inspector reported approval, complete schema,
writable access and no blockers, with the new target fingerprint. The
unauthenticated development-host draft request still returned HTTP 401, and the
browser screenshot still showed only the public landing page. This verifies
startup and standalone capability in this task workspace, **not signed-in
main-preview persistence**.

The main preview's authorized sessions remain unavailable to the task. No real
preview synthetic discard was performed. Do not treat disposable fixture checks,
standalone readiness or the public screenshot as signed-in acceptance evidence.

## Earlier investigation on 2026-10-27 — authenticated access unavailable

This investigation ran in an isolated task workspace, not in the main workspace
serving the owner's authenticated preview. No code repair or discard activation
was performed: there is not yet evidence identifying the cause of the reported
disagreement between the signed-in cards and standalone readiness.

- The managed application workflow was initially not started. Starting it using
  its existing `npm run dev:launch` configuration succeeded. Its existing
  target-bound receipt was recognized; no receipt was created or changed.
- `node scripts/inspect-preview-assisted-discard.mjs` then reported
  `preparedTargetVerified=true`, `operationApproved=true`, `schemaReady=true`,
  `writable=true`, `blockers=[]` and `discardAvailable=true`. These are
  **this fork's standalone capabilities**, not the main preview's authenticated
  request result or evidence of a successful discard.
- A request through this workspace's development hostname to
  `/api/admin/assisted-quotes/drafts` returned HTTP 401. The browser capture of
  `/admin/dashboard/quotes` rendered the public landing page. No authorized
  superadmin or Sales session was available to the investigation.
- `node scripts/run-isolated-tests.mjs server/assistedDraftClosure.integration.test.ts server/assistedDiscardScoped.integration.test.ts server/assistedQuoteStart.integration.test.ts`
  passed all three files on fresh synthetic databases. These tests use fixture
  authentication; they do not supply an authorized session on the actual preview.
- `npm run check` passed, including the dropdown audit.
- No synthetic or customer draft was created, discarded or modified on the
  prepared preview. No production inspection, activation or deployment was
  attempted.

**Acceptance remains blocked, not complete.** Resume in the main workspace with
authorized superadmin and Sales browser sessions. First capture a fresh
authenticated draft-list result and compare its readiness reason with that
listener's selected target and standalone inspection. Do not export session
cookies, bearer tokens or customer payloads. Only after establishing the cause,
repair it and exercise the approved labeled synthetic drafts through the actual
authenticated routes, including restart persistence and the full acceptance
matrix above. Do not substitute another standalone inspection, another private
receipt or another fixture pass for this evidence.

## Earlier activation report — not current-main-preview evidence

The owner explicitly approved installing the protections and enabling discard
in the identified development preview. Its URL matched the current workspace's
preview domain. The running `dev:launch` workflow selects a marker-verified,
loopback launch database on port 55439; it does **not** use the inherited
workspace/source connection. Its backend started after the relevant source
files were saved. An unauthenticated draft-list request returned 401, so no
signed-in list response or customer record was inspected.

SELECT-only catalog inspection of that actual local target found 33 blockers:
the closure table/columns, keys/references/nullability, and all 27 guards were
missing. All required quote and audit columns were already present. The target
had 21 relevant child tables and both history tables installed. The reviewed
migrations install five functions and 27 triggers. These are additive safeguards,
not a historical data repair.

After the explicit approval, the bounded local release command was:

```sh
node scripts/activate-preview-assisted-discard.mjs \
  --approve-preview-schema --approve-preview-discard
```

It verifies dataset/rehearsal/manifest agreement and the database setup marker,
connects only to the explicit loopback preview, and applies only migrations
0022 and 0026 together with a 2-second lock timeout and 15-second statement
timeout. No general runner or ORM push is used. Operation approval is recorded
separately in an ignored, credential-free private receipt bound to the prepared
dataset and manifest. The launcher loads that receipt on restart; it neither
installs discard schema on startup nor inherits approval from another target.
A replacement dataset requires its own approval.

Fresh-launch requests now require independent discard approval too; previously
that mode bypassed the approval check. Both API aliases and the direct service
readiness check fail closed when approval is absent. Existing-platform requests
still use the request-only dedicated writer, with the general pool read-only.

After activation and one workflow restart, SELECT-only inspection reported
`schemaReady=true`, no blockers, operation approval present, writer writable,
and `discardAvailable=true`. The local fresh-launch general pool was already
writable before this work and was not changed. That must not be confused with
the intentionally read-only source/general pool in existing-platform mode.
No source/production database, outbound, payment or worker settings were changed.

Focused isolated server tests cover both aliases, original creator versus
follow-up owner/other staff, superadmin, independent approval in both deployment
modes, submitted/committed denial, exactly one retained closure event on retry,
stale sessions and concurrent writers. Rendered desktop/mobile tests cover
Spanish/English confirmation, errors, disabled infrastructure, success and list
refresh. Their current sales-results fixture was updated to match the current
dashboard contract. No synthetic or customer records were created/discarded on
the approved preview; all mutation tests used disposable isolated databases.
The signed-in preview UI was not verified because no authorized browser session
was available. Production activation remains separate and unapproved.

## Production rollout prerequisites — not executed on production

1. Inspect the intended target **read-only before activation**. From an authorized
   environment configured to that target, run
   `npx tsx scripts/inspect-assisted-discard.ts`. This executes SELECT only,
   reports missing columns, closure keys/references/nullability and missing or
   disabled triggers, and shows the general connection's writable state.
   It does not initialize routes, install migrations or enable a writer.
   Do not copy a production connection secret into this workspace.
2. Review `migrations/0022_assisted_draft_closure.sql` and then
   `migrations/0026_assisted_discard_creator.sql` against the target
   schema. It assumes existing assisted quote columns, the current quote-row
   shape (including already-reviewed commercial compatibility columns), and
   `quote_activity_log`. It does **not** require installing the full commercial,
   finance or TOKU migrations, and performs no business-data backfill.
   The second migration freezes original assisted creator/acting employee/origin,
   including missing creator evidence. It also adds the closure references if
   an ORM-created table omitted them; invalid history causes validation to fail
   rather than being deleted or backfilled.
3. Obtain separate owner approval for any target-schema changes. Apply these
   two migrations in order **within one transaction**, using an approved target
   release process with short lock/statement timeouts; do not run
   the general migration runner against production or disable its safeguards.
   ORM export/push alone omits these functions and triggers.
4. Re-run read-only inspection. Verify the closure table, unique key, actor/quote references, audit trigger,
   quote guard, history guards and guards for every installed relevant
   quote-linked child table. Reapply/review the migration when optional
   commitment tables are installed later; readiness refuses known installed
   tables with missing guards.
   The original-creator guard is mandatory independently of the full commercial
   migration. Review function bodies against these exact source migrations as
   part of approval; presence checks are not a source-integrity attestation.
5. Separately approve the **operation**, setting
   `ASSISTED_DISCARD_APPROVAL=owned-assisted-draft-discard-v1` in the target's
   configuration through the approved environment/release process.
   This flag is **not** schema approval and executes no migration.
   `QUOTE_SAVING_REPAIR_APPROVAL` alone cannot authorize discard; discard approval
   cannot authorize quote saving. Neither flag enables global writes.
   Fresh-launch mode also requires explicit operation approval; it does not
   authorize discard merely by having a writable connection.
   In `CLERK_ACCOUNT_MODE=existing-platform`, outside fresh-launch mode,
   only the two exact discard POST aliases enter a dedicated writer context,
   after staff access, original-creator/superadmin authorization and confirmation.
   The service then verifies guards and connection writability within its
   transaction. List GET requests inspect the schema on the general connection
   and probe the approved writer with SELECT only, without granting a scope.
   The scope is revoked on response finish/close, including detached work.
   Removing the flag disables the operation immediately without removing history.
6. Keep the general connection read-only, `MIGRATION_MODE` and all payment,
   outbound, worker and unrelated admin mutation guards unchanged.
7. Check actual eligible staff and denied-role journeys after approved rollout.
   Confirm a synthetic staff draft disappears from pending work, retains one
   history event and cannot be resumed from another signed-in session.

Missing table/guards, missing independent operation approval, or a read-only
writer makes discard unavailable without
preventing ordinary quote visibility. Closed records remain filtered when the
closure table exists, even if some guard later becomes unavailable. Unexpected
database errors are not silently treated as empty pending work.

The closure table is classified as historical, excluded from clean-launch
exports. Permanent cleanup remains the separate superadmin preview/confirmation
workflow; no authorization or preview logic there was changed. Its existing
unknown-reference policy safely blocks purging retained closure references.

## Isolated evidence, not production verification

### Read-only observations on 2026-10-24

- The configured **workspace** database was inspected, not mutated. Its general
  connection reported read-only. The closure table/columns, primary key,
  references, and closure/quote/child/history guards were absent, as was the new
  original-creator guard. Required quote compatibility columns were present.
  Therefore write scope alone cannot repair this target.
- Production configuration inspection reported `CLERK_ACCOUNT_MODE=existing-platform`,
  an existing quote-saving approval, `MIGRATION_MODE=true`, and no separate
  discard approval. A production read-only schema query was attempted but the
  platform refused access because it required an authenticated user.
  **Actual production schema blockers remain unverified.** Do not substitute
  workspace or isolated fixtures for that evidence.
- No production schema activation, closure, real Clerk-session discard,
  outbound action or publication was performed. Production schema inspection
  and owner-approved narrow activation must precede the already-planned
  signed-in rollout verification.
- The normal preview workflow could not start because its private setup-only
  prepared dataset was unavailable; its safety gate refused to use the restored
  source. The live preview screenshot therefore could not be captured.
  Signed-in UI verification here was limited to the rendered synthetic browser
  fixtures, not a real provider session. No launch safety gate was bypassed.

New server and browser tests use disposable PostgreSQL, synthetic accounts and
controlled Clerk assertions. External fetches are blocked by the test runner.
Browser tests render actual `AdminQuotes`, the draft-card component and
`AdminAssistedQuote`; API responses in those browser tests are synthetic. The
server tests independently exercise the real route registration and guards.

Covered: creator without management grant versus reassigned follow-up owner,
other salesperson, ordinary quote manager, denied caller and real superadmin;
missing creator evidence; unauthorized retries after closure; immutable creator;
independently approved request writer with read-only general connection and
quote-saving disabled; scope expiry and unchanged outbound protections;
both aliases; authenticated allowed/denied roles; required confirmation;
missing table/guards and read-only readiness; duplicate confirmations and one
audit event; exact retained quote/customer/inventory/provenance; no outbound
records; stale reads/resume/edit/finalize and generic updates; child relinking;
financial/operational ineligibility; discard/finalize and commitment races;
multi-write rollback; coexistence with commercial triggers; normal save/submit
and submission retry; bilingual desktop/mobile keyboard dialogs; cancel,
busy/double-click prevention, failure/retry, six-card replenishment, reload and
second-session persistence, explicit discarded direct entry.

Verification commands:

```text
node scripts/run-isolated-tests.mjs server/assistedDiscardScoped.integration.test.ts server/assistedQuoteStart.integration.test.ts server/quotePersistenceRepair.integration.test.ts
node scripts/run-isolated-tests.mjs server/assistedDraftClosure.integration.test.ts server/assistedDraftClosure.browser.test.ts server/services/assistedQuote.test.ts server/quoteWorkspaces.browser.test.ts server/adminQuoteVisibility.integration.test.ts server/services/quoteLifecycle.db.test.ts server/quoteLifecycleCompatibility.db.test.ts server/services/quoteFunnel.test.ts
npm run check
npm run build
```

Additional safeguard regression:
`node scripts/run-isolated-tests.mjs server/quotePersistenceRepair.integration.test.ts`
passed, including the check that admin/finance/worker requests do not inherit the
narrow public quote-saving write scope.

The new isolated route/browser checks, assisted payload tests, existing
quote-workspace/lifecycle/visibility/funnel regressions, TypeScript check and
production build passed. The build retains the existing bundle-size and
`productionSeed.ts` CommonJS `import.meta` warnings. Preview startup was clean;
the unauthenticated preview screenshot correctly showed sign-in, not staff
contents. Signed-in interface evidence comes from controlled browser fixtures,
not a real Clerk production session.

The required reverse-logo and QR-truck runtime assets were restored byte-for-byte
from their historical versions after the completion check detected their absence.
Both preview asset URLs return HTTP 200, and there are no deletions in the final
diff. `npm run check:brand` no longer reports missing assets; it still fails on
the pre-existing `#502864` usage in the unchanged
`client/src/components/ui/address-autocomplete.tsx`. That unrelated color issue
was not altered as part of draft discard.

No production migration, record mutation, publication or real-provider email,
payment or operational test is included in this evidence.
