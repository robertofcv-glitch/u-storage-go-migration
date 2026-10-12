# Current aggregate evidence — 2026-10-12

[`../reports/release-blockers/migration.json`](../reports/release-blockers/migration.json)
is the fresh repeatable-read/read-only report (always rolled back). It models 99
tables, reports 13 count differences and six unapplied additive durability
requirements. The original five findings now have source-supported semantic
dispositions; none required customer-data writes or weaker constraints.
See [`release-blockers-2026-10-12.md`](release-blockers-2026-10-12.md) for exact
counts, archive-authentication scope and missing current-source evidence.

## Historical October 8 report

# Scoped development migration comparison

**Status: review required; not ready for initial production copying.**

Verified at **2026-10-08 19:14:16.850 UTC**, label
`restored-dev-2026-10-08`, operator-declared workspace **development** connection.
Database fingerprint:
`ded94e9dac8ef4130b68a7c7f76a7ba2bede6eac422a8d0f996ece14ee76ab72`.
PostgreSQL snapshot: `3961:3961:`.
Baseline count-file SHA-256:
`355c61b827c743271a288a445e661fd0075e88a66fa02a079c2ff31206c15896`.
These identify this scoped check, not an authenticated backup or production.

Command:

```sh
npx tsx scripts/verify-migration.ts \
  --environment development --snapshot restored-dev-2026-10-08
```

Result: exit **2**, `blocked-structure`. The transaction was repeatable-read,
read-only, and rolled back. No source/production access or database writes.
Synthetic fixture tests passed; they do not certify live sign-in or data contents.

## Available metadata and limits

The private decrypted dump (590,595 bytes), aggregate count baseline (2,503
bytes), encrypted database dump (590,647 bytes), and manifest (99,034 bytes)
were present in this task environment. Only file metadata and aggregate count
file content were used; the dump and supporting archive were not opened,
decrypted, restored or reauthenticated. Other isolated environments may not
have ignored private files. The baseline is the recorded October 6
post-restore comparison, not fresh source data.

There is no current-source export, source configuration aggregate baseline,
source row-content comparison or initial production-copy verification here.
No credentials were inspected, copied or validated. No notifications, CRM
processing, payment, auth bypass, re-seed, publish or domain change occurred.

## Coverage and integrity

- **94 distinct current code tables**, all present; **95 historical baseline
  tables** counted, with no baseline table absent from the database.
- No missing/extra columns on those 94 code tables.
- Extra historical table `company_migration_markers` has no exported table
  definition in the current schema. It remains visible, counted and unresolved,
  not silently treated as a 95th code-defined table.
- All expected primary keys found. Six unconditional unique-index expectations
  need review: `(company_id, user_id)`, `(company_id, invited_email)` and
  `(invitation_token_hash)` on each of `company_memberships` and
  `partner_company_memberships`. The verifier does not treat a partial unique
  index as an unconditional uniqueness guarantee. No repair was attempted.
- `quotes.service_mode` nullability differs from current code expectations.
- `service_activity_log.created_at` SQL type differs from current code
  expectations. No type conversion was attempted.
- **147 relationship checks** (declared FKs plus the selected-bid soft reference)
  completed; **zero orphans** found and no declared FK missing.
- No public constraints marked unvalidated.

The earlier readiness review's “95 code-defined tables” statement must not be
carried forward without reconciling the current schema. Current code and stored
data can have evolved separately.

## Count differences

All 95 historical table counts were compared. The **13** differences below
remain review items; the other **82** counts matched. Matching counts do not
establish unchanged content.

| Table | Baseline | Current | Delta | Review category |
| --- | ---: | ---: | ---: | --- |
| activity_logs | 114 | 117 | +3 | Telemetry/audit |
| admin_workspace_sections | 0 | 18 | +18 | Settings candidate |
| companies | 13 | 32 | +19 | Unexplained customer data |
| company_memberships | 13 | 32 | +19 | Unexplained customer data |
| marketing_page_views | 1594 | 1681 | +87 | Telemetry |
| partner_company_memberships | 2 | 9 | +7 | Unexplained customer data |
| platform_role_modules | 35 | 86 | +51 | Settings candidate |
| platform_roles | 4 | 10 | +6 | Settings candidate |
| quote_activity_log | 27 | 28 | +1 | Telemetry/audit |
| quotes | 13 | 14 | +1 | Unexplained customer data |
| sessions | 1 | 4 | +3 | Session decision |
| user_roles | 37 | 41 | +4 | Unexplained grants |
| company_migration_markers | 0 | 1 | +1 | Unexplained migration bookkeeping |

Core unchanged counts: **28 users, 9 mover profiles, 206 inventory items,
4 CRM outbox records, 1 Stripe profile, 0 quote documents**. Quotes are now
**14**, not the historical 13. It is not justified to label the extra quote or
membership records “test” based on counts alone.

## Configuration and candidate activity (presence only)

- One active Sonnet 5.5 agent, one active corresponding model-catalog record,
  zero other active agent model selections; one nonempty system prompt.
  No model request or parameter change was made.
- Four active legacy admin grants; four non-legacy role grants need role-content
  review. `accounting`, `operations` and `super_admin` active definitions are
  present, unlike the older documented baseline; definition/module equality
  with source remains unverified.
- One restricted storage-policy record.
- One profile contains live credential fields and one contains sandbox fields;
  values/validity were not inspected. Four CRM backlog records must not be
  processed until deduplication and service-switch approval.
- One email config record; zero WhatsApp config records. No sending was tested.
- Sixteen password-account records; password values not inspected.
- Zero user email matches for the tests' `@example.test` suffix. This narrow
  pattern does not rule out other test activity or orphaned audit records.

Aggregate post-archive timestamp candidates: activity logs 3, workspace sections
18, agent config 1, companies 12, company memberships 19, marketing page views
87, partner company memberships 7, role modules 51, platform roles 6, quote
activity log 1, quotes 1, storage settings 1. Some tables have only an update
timestamp; their counts describe later modification, not creation.

These are **candidate staging/settings changes**, not approved exceptions.
Differences between timestamp candidates and count deltas also prevent treating
timestamps as a complete accounting of newly added records.

## Required disposition

Use [the synchronization checklist](migration-data-readiness.md) to require
owner review, fresh source data after an approved source write pause,
isolated reconciliation, explicit session/test-record decisions and a rehearsed
recovery plan. Preserve this evidence; do not “fix” counts by deleting records or
copy this unresolved working database into production.
