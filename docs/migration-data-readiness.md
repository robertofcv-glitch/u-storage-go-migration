# Superseded launch assumptions

The active launch is setup-only with fresh Clerk accounts. Historical row parity
and customer-history copying below are source-preservation evidence, **not**
destination requirements or approved copy instructions. Follow
`fresh-launch-runbook.md`; do not copy restored development rows at Publish.

# Current preparation update — 2026-10-12

See [`release-blockers-2026-10-12.md`](release-blockers-2026-10-12.md) for the
current schema disposition and all 13 preserved count differences. Historical
database and media archives were authenticated locally; no current source export,
source write pause, staged repair, session invalidation or initial copy occurred.
The synthetic source-sync/checkpoint rehearsal is not a real-source restore proof.
Four new tables and two SID indexes require explicit reviewed schema approval.
Custom policies and unexplained customer data remain unchanged.

## Earlier reconciliation checklist (retained)

# Migration data readiness and final synchronization

This is a read-only verification procedure and an approval checklist, **not
permission to refresh, restore, delete, publish, or cut over**. Keep
`MIGRATION_MODE=true`, existing authentication, the original site and domain,
Claude Sonnet 5.5 and its compatible request parameters unchanged.

## Repeatable development verification

Run only against the workspace development connection already configured for
the application. Do not paste a connection string, source-project credentials,
or backup passphrase into a command or report.

```sh
node --test scripts/migration-verifier.test.mjs
npx tsx scripts/verify-migration.ts \
  --environment development --snapshot restored-dev-2026-10-08
```

The second command emits aggregate JSON to stdout. Save it in approved private
evidence storage if needed; never send full database exports to logs or chat.
The snapshot label must contain only lowercase letters, digits, `_` or `-`.
The verifier requires migration mode, rejects production/source labels, imports
only the schema (not app startup), opens a dedicated connection, and runs
`REPEATABLE READ READ ONLY` with bounded statement/lock waits. It always rolls
back. Tests use synthetic in-memory catalog/query fixtures and perform no
database writes or app startup.

Exit codes:

| Code | Meaning |
| --- | --- |
| 0 | Aggregate checks pass, not permission for cutover |
| 1 | Verification could not finish; raw errors deliberately suppressed |
| 2 | Schema/constraint/relationship differences block structural parity |
| 3 | Missing/incomplete baseline, configuration finding or count difference requires review |

Expected tables, columns, types, nullability, primary keys, unique constraints/
indexes and declared foreign keys are derived from `shared/schema.ts`. Aliases
are deduplicated. The verifier checks orphan counts even where an expected FK is
not installed. It additionally checks the historical `quotes.selected_bid_id`
soft reference. Unvalidated constraints, extra tables, and historical
baseline-only tables remain visible; historical tables receive counts without
inventing a code schema for them. It does not certify every polymorphic/soft
reference, index performance, defaults, CHECK expressions, sequences, triggers,
extensions, large-object/media content or row-content equality.

Only fixed aggregate configuration checks are returned: model/prompt presence,
recognized role-definition presence, legacy/non-legacy grant counts, policy,
stored payment-field presence, email/WhatsApp configuration presence and CRM
backlog count. Credentials, prompts, contact data, user IDs, domains, token
contents and hashes of credential values are never returned. Connection identity
uses a fingerprint of database name/server address/port; the raw identity is not
printed. This fingerprint plus PostgreSQL snapshot and UTC time distinguish
checks, but are **not** backup checksums or proof of environment ownership.
The environment label is operator-declared: independently confirm the workspace
and database target before trusting it.

### Baseline provenance and absent private files

Default baseline: `.migration-private/verified-row-counts.json`, recorded after
the original authenticated restore. The archive TOC records creation at
**2026-10-06 22:40:56 UTC**; `.migration/manifest.json` records export packaging
at **2026-10-06 22:47:18 UTC**. Activity candidates use the earlier time
conservatively; existing timestamps can cross that boundary and are not proof of
test activity.

The verifier only stats backup paths, hashes the aggregate count file, and does
not open, decrypt, authenticate, restore or extract private archives. Presence
does not prove a backup is valid. Ignored `.migration-private/` files may be
absent in another task environment. Missing counts are an explicit limit and
non-passing result; missing backups remain visible metadata limits. Never
fabricate a fresh source baseline from this development database.

For an independently supplied **aggregate** baseline:

```sh
npx tsx scripts/verify-migration.ts \
  --environment development --snapshot reviewed-destination \
  --baseline APPROVED_COUNTS_JSON --baseline-time 2026-10-08T00:00:00Z \
  --configuration-baseline APPROVED_AGGREGATE_REPORT_JSON
```

Replace the example time with the actual source snapshot time. A custom count
file requires its own UTC time; historical dates are not attributed to it.
The count file must be a nonempty table-name-to-nonnegative-integer JSON object.
The optional configuration report must contain a `configuration` object of
nonnegative integer aggregates. A partial/unavailable configuration baseline
does not prove configuration parity; reports with null/incomplete checks must be
reviewed rather than used as complete baselines. The report identifies supplied
files by SHA-256, not their paths or potentially sensitive source labels.
Configuration comparisons report check names and change flags only.
They cannot detect same-count content changes to roles, templates, prices,
prompts, settings or credentials; these require a separate authorized review.

## Scoped observed evidence

See [the recorded development comparison](migration-data-evidence.md). It
supersedes the October 7 database-comparison paragraph in
`publish-readiness.md`, **not** that document's other release blockers.
There was no source live-data access, new export, production verification,
authentication test, credential validation, delivery, payment or publication.

## Review categories — no automatic exclusions

* **Settings-change candidates:** role/module and workspace settings additions
  can be intentional development configuration changes. Reconcile with approved
  role, service, catalog and model decisions; retain selective change evidence.
  Do not call them expected merely because their table contains settings.
* **Telemetry:** page views and audit/activity changes can result from staging
  use. Preserve audit trails; decide whether/how telemetry is carried forward.
* **Session/token review:** session and reset-token counts require an explicit
  copied-session policy, not silent deletion or credential reuse.
* **Candidate test activity:** post-export timestamps and the aggregate
  `@example.test` match count are investigative hints, not proof that a record
  is disposable. They miss test records with other addresses and modified or
  backdated timestamps. Never print matching emails or IDs in this report.
* **Unexplained customer-data changes:** quotes, companies, memberships, grants,
  inventory and operational records remain unresolved until the owner can
  explain their provenance. Zero deltas do not prove content identity.

No record is automatically deleted, repaired, ignored or approved by the tool.
If legitimate destination-only data exists, preserve and reconcile it under an
approved plan rather than overwriting it with the source.

## Final synchronization and initial-copy checklist

All steps below are **future operations requiring their own approvals**.
Do not run the existing decryption/restore examples during this task.

### 1. Ownership, target and recovery approval — hard stop

- [ ] Name the source database owner, destination owner, operator and rollback
  decision-maker. Record both projects, actual database targets, release commit,
  UTC window and immutable evidence locations privately (no credentials).
- [ ] Independently establish whether the destination already has a publication
  or production database. If it contains any customer writes, stop: initial-copy
  assumptions are invalid and overwriting it needs a separate recovery/
  reconciliation decision. Do not infer this from historical readiness notes.
- [ ] Preserve authenticated October 6 exports and supporting files, a fresh
  pre-change destination backup, checksums, access-controlled storage and
  retention. Confirm recovery access without reusing source managed credentials.
- [ ] Rehearse recovery into a separate authorized environment, never over
  source/live production. Record restore time, verified record counts, media
  availability and compatible app/schema version.
- [ ] Approve the reconciliation strategy and recovery thresholds before any
  data-writing operation. No wholesale re-seeding or production schema-push hook.

### 2. Approved source write pause and fresh export — hard stop

- [ ] Obtain explicit approval for a timed **source write pause**, including
  quote capture, account changes, partner/operator writes, integrations,
  scheduled jobs, CRM/payment callbacks and queues. Coordinate a customer-safe
  maintenance response with the source owner; this checklist does not authorize
  disabling the original site.
- [ ] Record the last accepted source write and confirm all writers are paused
  or have a durable catch-up plan. If callbacks/writes continue, stop until the
  consistency and replay plan is reviewed.
- [ ] Have the authorized source operator take a fresh consistent export after
  the pause. Record UTC start/end, schema version, aggregate counts, source
  snapshot identity, checksum/authentication verification and supporting-file
  manifest. Use secure approved access; no source credential reuse.
- [ ] The October 6 dump is recovery evidence, **not** a substitute for this
  export. If fresh source data/access is unavailable, synchronization readiness
  remains blocked; do not copy stale development data as current production.

### 3. Reconcile in isolation before changing staged data

- [ ] Verify the fresh export in an approved isolated restore target. Compare
  every expected and historical table, schema, core counts, relationships and
  critical config aggregates. Review schema mismatches rather than silently
  weakening the verifier or applying ad-hoc DDL.
- [ ] Review source changes since October 6 separately from destination staging
  activity. Explain every quote/company/membership/grant and outbox difference.
  Review candidate test records and dependent rows using private authorized
  evidence, not public logs. Record keep/remove/merge decisions and owner.
- [ ] Obtain a reviewed selective reconciliation plan for roles, service policy,
  catalog and model/prompts. Preserve Sonnet 5.5 and compatible request parameters.
  Verify role/module content, prices and same-count updates privately.
- [ ] Require explicit review for each confirmed test cleanup and dependencies;
  no automatic deletes, no assumed-disposable database. Preserve an audit record.
- [ ] Decide whether copied sessions are invalidated or retained. Recommended:
  invalidate under separate approval to require fresh login, while preserving
  accounts/passwords/authentication and reviewing reset tokens independently.
  Record whether environment-specific session signing makes copies unusable;
  never copy/reuse source session credentials to make sessions work.
- [ ] Inventory the restored CRM backlog and payment/service config privately.
  Agree deduplication and reconciliation with the source system before any
  processing. Never deliver the restored backlog as a test.
- [ ] Approve final staged-data preparation only after the isolated result,
  before/after backups and destination-only data preservation are reviewed.
  This task performs none of those writes.

### 4. Approve first publication and initial production copy

- [ ] Freeze staging writers and database-writing tests after final reviewed
  preparation. Generate a new all-table aggregate baseline and full scoped
  verifier report; attach reconciliation sign-off. Do not promote today's
  unresolved development snapshot.
- [ ] Keep migration mode and the original domain/site intact. Confirm outbound
  guards, worker suppression and startup seeding suppression in the release.
- [ ] With explicit publication approval, use Replit's supported initial
  production-copy flow **only into the confirmed new production database**.
  Review the Publish schema diff/renames; no custom production migration code.
  If the UI/target differs from the approved plan, stop.
- [ ] Before enabling writes/services, run approved read-only production
  aggregate queries through production access (not by relabeling this
  development CLI or replacing its connection with source credentials). Record
  database identity, UTC/snapshot, table/column/type/constraint coverage, all
  counts, critical relationships and safe config checks against the frozen
  reviewed baseline. Verify media availability and application/auth journeys
  separately; keep an evidence-based discrepancy list.
- [ ] Stop on missing data, unexplained differences, constraint/orphan failures,
  missing current source evidence or environment identity ambiguity. Count
  parity is necessary but not sufficient: privately review critical contents.
- [ ] A separate approved cutover coordinates workers, CRM deduplication,
  service authorization and domain transfer. Never disable migration mode just
  to make staging appear live. Preserve `https://u-storage-go.com.mx/QR`.

### 5. Failure and recovery

- [ ] Before customer writes, halt the new rollout on failed verification; keep
  the original site/domain authoritative and destination delivery disabled.
  Preserve failed-copy evidence and backups; do not repeatedly overwrite targets.
- [ ] After any new destination writes, freeze and preserve those records first.
  A return to the original site requires an approved reverse-reconciliation/
  callback replay plan to prevent lost quotes or duplicate processing.
- [ ] Roll back application traffic only after confirming schema compatibility.
  Do not roll back by dropping columns or restoring over live data. Recovery
  restores require a separately approved target and verified backup.
- [ ] Record the source-resume decision, recovery elapsed time, data-loss/
  duplicate-delivery assessment, post-recovery counts and named owner sign-off.
