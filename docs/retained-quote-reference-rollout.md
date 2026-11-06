# Retained quote references: bounded rollout

## Current approach (owner decision, 2026-11-05)

The owner chose automatic installation that keeps all history, instead of a
separately approved manual rollout. This supersedes the manual-approval and
`quote_history_references` foreign-key steps described further below, which
are kept as historical context.

- At startup, `ensureQuoteHistoryRetention()` (server/adminDeletion/historyRetentionInstall.ts)
  runs the readiness check. If it fails, the app runs
  `migrations/0076_retained_quote_references.sql` once, under an advisory lock
  (autoscale instances serialize), with `lock_timeout` 5s and
  `statement_timeout` 120s. The migration is a single transaction. Any error
  rolls back and logs `admin.history_retention_install` `failed`, and quote
  deletion stays blocked with its explicit message. It is retried on the next start.
- History rows (`quote_activity_log`, `quote_status_history`) are never deleted
  or rewritten. Their `quote_id` becomes a **trigger-guarded soft reference**:
  the old FK to `quotes` is dropped and **no** managed FK to
  `quote_history_references` is added. Publish compares the development schema
  with production before the new app starts, so an FK to a still-empty identity
  table would fail validation and block publishing. Identity is enforced by the
  live-quote insert guard and the immutable identity/history triggers.
- Expected Publish schema diff: create `quote_history_references` and drop the
  two old history → quotes foreign keys. Nothing else in this area.
- Verified: disposable old-layout fixtures (concurrent installers → one
  `installed`, one `ready`; later start `ready`; history unchanged after an
  eligible deletion) and the local launch preview database after a restart.
  Production is **not** verified until the owner republishes and an eligible
  quote deletion succeeds.

## Status and incident evidence

Source/test work is not production recovery. No real quote was deleted, no
production schema/data was changed, and no publication was performed.
Managed development (the preserved source database), the marker-verified local
launch preview, disposable fixtures, and production are different targets.
Only disposable fixtures were prepared by this work. Do not run `db:push` or
the complete migration against preserved development as an incidental task merge.
The post-merge script still skips database changes.
An independent managed-development catalog read found the two history tables
and deletion-operation table, but no `quote_history_references` table. Managed
development has therefore **not** received the transition. Restarting the
existing local preview is not evidence that this separate database was prepared.

Read-only deployment log investigation confirmed, in an untruncated eight-entry
window at 2026-11-05 23:29:20–23:29:40 UTC:

- At 23:29:29.574Z, request `19255541-46ce-47a5-9157-44ca8be67505`
  failed with P0001, stage `deletion-owned-records`, guard
  `quote_history_immutable`; another event at .580Z had the same request/guard.
- At .589Z the same request returned 409 for the normalized
  `DELETE /api/admin/deletions/:kind/:id` route.
- The target UUID search returned zero entries. Neither the normalized route
  nor these logs identifies RK-000066. Do not claim that exact attribution.
- Production catalog/target inspection was unavailable: read-only database
  access required an authenticated user. Installed production FK actions and
  trigger definitions therefore remain **unverified**, not inferred from source.

Before any approval, the implementing agent must obtain authorized read-only
catalog access and verify the actual target; do not ask the owner to run queries.
Do not test the incident by deleting RK-000066 or any existing production quote.

## Design and exact differences

`quote_history_references` has four columns: immutable primary key `id`, original
`quote_number`, original `quote_created_at`, and `retained_at`. It holds identity,
not a quote copy, contact, price or commercial-stage rewrite. Existing live IDs
are registered transactionally, as are IDs already present in soft-reference
audit/action history or prior quote-deletion operations. Unknown original folios
for previously deleted IDs remain NULL; no attribution is invented.

Only the two reviewed single-column FK edges change:

| Child | Old parent/action | New parent/action |
|---|---|---|
| `quote_activity_log.quote_id` | `quotes.id`, CASCADE in source | `quote_history_references.id`, RESTRICT |
| `quote_status_history.quote_id` | `quotes.id`, NO ACTION in source | `quote_history_references.id`, RESTRICT |

Actual target definitions must be inspected rather than assumed from this table.
All IDs, quote_id values, timestamps (including microseconds), attribution,
descriptions, metadata and other history bytes stay in their original rows.
Neither DELETE, UPDATE-to-NULL, nor copying to another history table is used.

New custom objects:

- `guard_quote_history_reference()` and `retained_quote_identity` on quotes:
  reserve IDs on creation, reject reuse, reject changing an existing quote ID.
- `retained_history_live_quote` on each history table: BEFORE INSERT requires
  and locks a live quote. A retained FK does not grant permission to append
  events for a removed quote.
- `immutable_quote_history_reference()` and `retained_quote_identity_immutable`
  prohibit identity UPDATE/DELETE.

The existing `quote_history_immutable()` and `immutable_quote_evidence` triggers
are prerequisites and remain unchanged. Financial, final-offer, discarded-draft,
sourcing and service guards are not weakened. Ordinary history is retained;
closures/commitments/funds and unknown references still block cleanup.

Preview and execution both read catalog readiness, immutable history snapshots,
identity evidence, and protected soft-reference tables. Execution locks the
retained tables even though they no longer directly reference quotes. A new
event/intake before locking invalidates the token; a writer arriving behind
the locks cannot insert into a quote that was removed. Operations record
deleted/unlinked effects separately from retained dependency counts and the
evidence digest. No identity provider is called for quote deletion.

### Reading history after root removal

Live-workspace joins to quotes continue to return live quotes only. Do not
resurrect a deleted root to display history. An authorized audit reader can
LEFT JOIN either history table to `quote_history_references` on
`history.quote_id = reference.id` for the original folio/date, and optionally
LEFT JOIN quotes to distinguish a current root from a removed one. Attribution
stays on the original history row. The ORM's live-quote relation is not an
archive ownership or access grant. Do not turn a NULL live quote into a new quote,
customer entitlement, or shared-client authorization.

## Supported installation order

Replit Publish diffs managed **development versus production** schema; it is not
a migration-file executor, does not copy registry data, and does not propagate
custom functions/triggers/grants. Publishing unchanged code cannot solve this
conflict. See the official documentation:
https://docs.replit.com/features/data-and-storage/publish-database-changes

The complete `migrations/0076_retained_quote_references.sql` is an atomic
**development/disposable rehearsal** transition, not a production connection
runner or an instruction to install all commercial migrations. It requires
the already reviewed commercial history guards. It aborts on invalid history
references or mismatching reserved identity rather than rewriting evidence.
The ORM describes the final destination; do not apply its whole final diff to
production before the registry is populated and guarded.

For a managed production target, separately approve and rehearse these phases
against the inspected target's catalog, including unchanged unrelated objects:

1. **Expansion, table only.** Prepare the exact managed-development target with
   only the four-column identity table and primary key. Keep both old history
   FKs. Review the Publish diff: additive table only, no rename, no unrelated
   deletions, no data overwrite. Publish remains a separate owner action.
2. **Custom objects and identity coverage.** After target-specific approval,
   the implementing agent/operator installs
   `docs/sql/retained-quote-reference-custom-objects.sql` in the production SQL
   console as a complete transaction. It has no table/column/FK DDL and no
   provider or cleanup calls. It reserves original identities and installs the
   custom guards while retaining the old FKs. Its coverage/guard checks abort
   the transaction on failure. Independently verify catalogs and coverage
   afterward; an isolated console success label is not sufficient.
3. **Reference transition.** Complete the guarded transition on the specifically
   approved managed-development target. Review the next Publish diff for only
   the two FK replacements to the already populated, guarded registry. Do not
   accept data loss/rename suggestions or copy development registry rows into
   production. Publish applies these declarative FK differences. Original
   commercial history guard triggers must stay installed.
4. **Read-only postconditions.** Verify validated single-column RESTRICT FKs,
   registry primary key and complete original-ID coverage, no history FK left
   pointing to quotes, and all six enabled unpredicated row triggers. Verify
   the reviewed function bodies, not only their names; the readiness check pins
   those bodies. Compare history fingerprints/counts before and after the
   transition and check unrelated guards/catalogs remain unchanged.
5. **Application verification.** Restart/release the reviewed application after
   schema checks. Preview must report history under “Will remain”/“Se conservará”,
   never under deleted effects. Missing/partial prerequisites must show
   `QUOTE_HISTORY_RETENTION_NOT_READY` and disable confirmation.

Step 2 deliberately runs before the FK change, so quote/history writes keep
working under the old constraints and new identities are registered throughout
the transition. Old application versions must not perform permanent cleanup
during the final cutover; keep that operation unavailable or in maintenance
until the new planner is serving. Do not weaken any triggers for compatibility.

For a newly generated local preview, install the full reviewed transition
explicitly on the marker-verified, disposable local target **before allowing
quote/history writes**. ORM export alone cannot install identity registration
guards. No new startup/deploy DDL is added. Existing old-schema previews remain
readable and report the deletion prerequisite instead of attempting cleanup.
If installation fails, stop the rollout and preserve the old root/FKs and
history; do not reverse-migrate by deleting reserved identities.

## Published recovery checklist

This is a later, separately approved operation, not part of this task:

- Confirm all phases, target identities, catalog checks and history fingerprints
  above; check production startup/readiness without enabling outbound services.
- Owner selects and approves a newly created disposable, otherwise eligible
  quote with ordinary creation/submission/activity/status evidence. Never use
  the screenshot quote as a diagnostic.
- In a real superadmin session, open a fresh preview, review the exact folio,
  retained history and disposable descendants; explicitly confirm the one target.
- Verify the response/audit and removed root/approved descendants, byte-identical
  retained history and original identifiers, surviving unrelated accounts/
  companies, and zero provider/outbound calls. Repeat preview/retry only to
  reconcile the same completed operation, not another deletion.
- Confirm an ordinary/impersonated actor cannot perform cleanup. Preserve
  genuine delivery, financial, sourcing and service restrictions.
- Obtain owner confirmation of the actual published result before saying the
  live issue is fixed. Merge, local tests, schema presence or an unchanged
  republish alone do not satisfy published verification.

## Source verification

Focused disposable runs cover the real PostgreSQL append-only rejection with
populated ordinary history, old/intermediate/final schemas, unchanged JSON row
representations including microsecond timestamps, deleted-ID reservation
(including prior soft-reference audit), invalid new inserts, real adjacent
commercial guards, stale tokens, table-lock serialization of simultaneous
history/intake inserts, and atomic child/root failure rollback.

The real routed browser fixture uses the actual quote page/dialog,
router/service, populated history and commercial/closure/sourcing/finance
guards. It first shows the prerequisite with confirmation disabled, then
refreshes after the disposable transition and explicitly deletes the eligible
quote while checking original history and completed audit in PostgreSQL.
Authentication is synthetic; this is not a real published superadmin session.
The existing English/Spanish desktop/phone dialog, authorization, provider
recovery, relationship and fresh-launch classification regressions remain
covered. Quote-finance and communication-editorial regression files were also
run against fresh fixtures, not restored data.

`npm run check`, `npm run build`, and `git diff --check` passed during source
verification. Build warnings about large chunks and CommonJS `import.meta`
remain. The existing preview restarted and served the public landing page in
an anonymous screenshot; this does not verify its signed-in cleanup UI or
retained-reference installation. No protected authentication route was bypassed.
