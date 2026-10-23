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
