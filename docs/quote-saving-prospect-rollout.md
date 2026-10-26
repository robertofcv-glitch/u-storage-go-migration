# Quote saving: prospect schema compatibility and safe rollout

## Status and evidence

### Current outcome — approved development repair verified, production pending

On 2026-10-26 UTC (2026-10-25 Mexico City), the owner approved preparing only
the missing quote-saving structures in managed development. The bounded
transaction committed the three prospect tables and the two quote fields
listed below. An initial verification-statement syntax error rolled the first
attempt back; absence was confirmed again before the corrected transaction.

Inside the successful transaction, preservation checks verified all 2,004
pre-existing column/constraint/index/noninternal-trigger definitions, existing
quote/user/role record fingerprints and counts (14 / 28 / 41), and the quote
sequence value/called flag. No old record, guard or optional metadata changed.
New tables remain empty; existing quotes have sourcing defaults false / 0.

A separate, post-commit managed-development inspection checked the current
authored readiness contract: every required quote, prospect, identity and
rate-limit column; the three primary keys, four foreign keys, two validated
checks; the valid/ready partial unique email index and its predicate; and
quote-sequence USAGE. It returned **zero missing requirements**. Types,
nullability and defaults of all additions were also inspected.

A subsequent production read-only inspection still finds these additions
absent. Production was not mutated or published. The earlier incident and
historical preparation reports below are retained as history, not current
readiness evidence.

**Release acceptance gates:** The owner explicitly asked to ensure the missing
pieces are fixed after the repair task and republish. Do not mark the live issue
fixed merely because development is ready, code is merged or Publish succeeds:

1. Confirm the deployment database target and review Publish's generated schema
   diff: only the three prospect tables with required structures and the two
   quote fields are allowed. Never overwrite production with development data.
   Stop if the expected additions are missing or unrelated destructive changes
   appear.
2. After Publish, repeat the complete readiness-contract inspection against
   production read-only, and require the actual application startup to report
   `quote.schema_checked` with `result: ready` (including writer readiness).
3. Verify an authorized public quote-save/retry with an explicitly approved test
   contact, confirm persistence and no duplicate draft, and correlate its request
   with the improved logs. Preserve all outbound/payment/worker launch guards.
   A preview or inspection-role success does not satisfy this live gate.

### Latest incident inspection — 2026-10-26 01:54–01:59 UTC

The newly published code still fails closed at quote-write readiness. The
reported screenshot's request was found at 01:54:50 UTC: the partial-save
request returned 503 before the save handler. Startup reports all columns
missing from the three prospect tables. This is not a contact validation,
address-resolution or insert failure.

Fresh read-only inspections through both managed database query targets returned
no columns for the three prospect tables or for `quotes.sourcing_required` and
`quotes.sourcing_version`. These observations supersede the earlier claimed
development-preparation state below: do not assume that preparation still
exists, or that another code-only publish will fix it. The live readiness
evidence independently agrees on the absent prospect prerequisites; confirm
the deployment's database association before the schema release.

No managed schema or customer data was changed during this investigation.
Next action requires bounded target-specific approval: prepare only the reviewed
additions in managed development, inspect the schema diff in Publish, and apply
only that additive diff (never overwrite data). Production execution remains
user-controlled through Publish. A live successful save has not been verified.

Diagnostics now retain authored missing column/key/check/index/sequence labels
and the readiness blocking reason on failed requests, alongside request IDs and
support references. Startup checks report prospect and base-quote gaps together.
No raw SQL, error messages, contact data, database URLs or arbitrary identifiers
are emitted. Disposable integration tests exercise exact missing-object
correlation; the bilingual browser test verifies retained inputs and retry
session identity, with the current coverage API represented explicitly.

### Historical preparation report — superseded by current inspections above

**On 2026-10-25 the owner explicitly approved adding the three prospect tables
and two required quote columns to managed development only. That bounded change
was applied and committed through the development SQL flow in one transaction.
Production is unchanged. The live failure is not verified repaired.**

Fresh development and production inspections initially matched across all 740
existing table-column, constraint, index and noninternal-trigger fingerprints.
The production query path became available after the initial authentication
failure. Distinct non-secret target fingerprints confirm that the two managed
query targets are separate databases; the prepared loopback preview is a third
target. Available deployment metadata still does not expose its database
association: the owner must confirm the published app uses this managed
production database before approving Publish.

After preparation:

| Target | Observed result |
| --- | --- |
| Managed development | All required quote, prospect and current account-contract columns present; three prospect PKs, four FKs and two checks validated; email/phone indexes and partial unique email index valid/ready. Both new quote columns have the approved types, nullability and defaults. |
| Managed production, read-only | Three prospect tables and `quotes.sourcing_required` / `quotes.sourcing_version` still absent. Other quote/account column prerequisites present. Full catalog fingerprints unchanged from the pre-change baseline. |
| Loopback preview | Previously observed preparation marker and prospect tables present. Never used as managed-schema or production-readiness evidence. |

The transaction held locks on the existing quote/user parents and checked row
counts and order-independent record fingerprints before commit, excluding only
the two newly added quote fields. Existing quote/user values, optional metadata,
and quote-number sequence value/called state were preserved. The new tables
remain empty: no historic prospect creation or backfill occurred. A full
post-change catalog comparison, excluding the approved additions, found **zero
changed or removed pre-existing catalog fingerprints**, including native guards.
This is not a cryptographic backup or evidence that new production data can be
overwritten.

Inspection connections have sequence USAGE and quote/user/role privileges;
development inspection is writable, production inspection is read-only. Both
targets have the required identity subject PK, unique user binding and initial
admin claim PK. These are catalog/inspection-role observations, **not a live
application-writer readiness check**. No quote was submitted to either managed
target. Outbound, general read-only, payment, worker and sourcing controls were
not changed.

### Pre-approval diagnosis, 2026-10-25 15:44 UTC

- Deployment metadata reports a successful public autoscale deployment at
  `https://u-storage-go-V2.replit.app`. This confirms the published app, **not**
  its database association. Confirm that association in Publishing/Database
  settings before any production handoff.
- Published telemetry correlates `4ebc29a5-2bed-4dae-8581-5d7e20db895d`
  as the **request ID**, not the support reference: at 15:37:49.518 UTC,
  `quote.persistence_failed` reports readiness / 503, with support reference
  `4335f62e-04df-476d-8ae1-6f82234a4211`. Endpoint metrics show one
  `/api/quotes/partial` 5xx in the incident window. No current
  `quote.schema_checked` or `auth.schema_checked` event was available in the
  inspected window; the event proves readiness rejection, not which dependency
  was absent.
- Fresh `executeSql(environment: "development")` catalogs returned no columns for
  any of the three prospect tables. The mandatory full ORM projections of
  `users`, `user_roles`, `auth_identities`, `guest_quote_submissions` and
  `quote_access_rate_limits` are present, as are the four identity-exclusion
  `user_id` probes.
- Comparing every current ORM quote column with that catalog additionally found
  **`quotes.sourcing_required` and `quotes.sourcing_version` absent**. These are
  mandatory base-row compatibility gaps, not permission to activate sourcing.
  The three-table change alone will not make current quote readiness succeed.
- The full partner membership schema also lacks `personnel_id`, but the current
  account contract explicitly excludes that optional team field. Do not install
  the partner-team migration to satisfy an obsolete full-table expectation.
  This observation does not settle the older deployed authentication error.
- Managed development has `quote_number_seq` with USAGE for the inspecting
  connection; existing quote/user PKs and FKs, identity subject PK and user
  uniqueness, submission/rate-budget keys, validated quote checks, and the
  `quotes_preserve_creator` trigger were observed. Inspection-role privileges
  do not establish the deployed app writer's privileges or readiness.
- The initial production inspection was refused with
  `Production database access requires an authenticated user.` Production
  inventory was subsequently checked successfully as described above; actual
  application-writer readiness and deployment association remain unconfirmed.
- A separate read-only loopback inspection on port 55439 confirmed the preview
  preparation marker and prospect table column counts of 2 / 7 / 6
  (`quote_client_intakes` / `client_prospects` / `quote_prospects`). This target is
  not managed development and is not Publish's schema source.

### Exact approved development-only change — applied

The existing `migrations/0030_claimable_client_profiles.sql`, matching
`shared/clientProspectSchema.ts`, is the reviewed authority for the prospect
delta: three new empty tables, three primary keys, four foreign keys, two
validated CHECK constraints, two nonunique lookup indexes and the partial
unique email index. No existing column, row, sequence, guard or optional metadata
is changed by the prospect delta. There is no data backfill.

Because this restored target intentionally skips migration, approval was obtained
specifically for **managed development**. Absence was rechecked before the
transaction; an in-transaction guard rejected already-present prospect objects,
conflicting lifecycle constraint names or either already-present quote column.
Only the reviewed prospect delta and the two approved alterations below ran.
No `db:push`, `db:migrate`, full migration directory, global post-merge policy
change, startup mutation or extension of the old repair payload was used.

The owner also explicitly approved these exact additional base-quote statements,
sourced from the first two alterations in
`migrations/0064_direct_sourcing.sql`:

```sql
ALTER TABLE quotes ADD COLUMN sourcing_required boolean NOT NULL DEFAULT false;
ALTER TABLE quotes ADD COLUMN sourcing_version integer NOT NULL DEFAULT 0;
```

**These statements were applied only to managed development.** The remainder of
the sourcing migration was not run and sourcing was not enabled. Defaults `false`
and `0` satisfy the selected base-row contract without approving historical
operational intent, fleet participation or feature launch. All launch gates
remain unchanged.

### Reviewed schema-only Publish handoff — execution not authorized

At the inspected baseline, the managed-development-to-production difference is
exactly the approved additions. The expected Publish allowlist is:

- `quote_client_intakes`: `quote_id text` PK, FK to `quotes(id)` with cascade;
  `created_at timestamp NOT NULL DEFAULT now()`.
- `client_prospects`: `user_id text` PK/FK to `users(id)` with cascade;
  required `state` / `source text`, nullable `email` / `phone text`,
  `created_at timestamp NOT NULL DEFAULT now()`, nullable `claimed_at timestamp`.
- `quote_prospects`: `quote_id text` PK/FK to `quotes(id)` with cascade;
  required `user_id text` FK to `users(id)` with default NO ACTION;
  required `state text`, nullable `email` / `phone text`,
  `created_at timestamp NOT NULL DEFAULT now()`.
- Validated `client_prospects_lifecycle` and `quote_prospects_state` checks,
  with the exact expressions in `migrations/0030_claimable_client_profiles.sql`.
- `client_prospects_email`, `client_prospects_phone` lookup indexes and unique
  `client_prospects_claimable_email(email)` WHERE
  `state = 'unclaimed' AND email IS NOT NULL`; retain the three PK indexes.
- The two quote-column alterations shown above, with the exact defaults.

This is the reviewed semantic catalog delta, **not a claim that the Publish UI
has been opened or its generated SQL approved**. Current managed inventories
must be rechecked after merge because other work may change them.

**Owner action still required:** in Publishing/Database settings confirm that
this published app uses the inspected managed production database, confirm
backup/recovery evidence, and separately approve production rollout. Then review
the actual Publish SQL against the allowlist above. Preserve existing data:
never choose overwrite-from-development, data import/copy, reset, inferred rename
or drops; stop on any unrelated statement or omitted key/check/index. Do not
run direct production DDL, copy the isolated preview dataset, change deployment
commands, or run the whole sourcing/partner/commercial migrations.

After separately approved Publish, reinspect production catalogs and the actual
writer readiness (`quote.schema_checked: ready`). Only with separate approval
for a synthetic contact exercise the actual public landing page, inspect the
persisted quote/intake/prospect association, finalize twice, and confirm stable
reference / one submission / no duplicate identity and suppressed delivery.
The actual published browser journey, deployed writer and live persistence
verification are **pending**, not passed. Do not replay the failed customer
request automatically.

Focused isolated recheck passed on this working tree:
`node scripts/run-isolated-tests.mjs server/quotePersistenceRepair.integration.test.ts server/clientProspects.integration.test.ts`.
This exercises production-mode scoped writes with a read-only general pool,
missing-prerequisite 503s, atomic rollback, contact identity reuse, finalization
and duplicate-safe retry. The restricted journey now first rehearses the exact
bounded preparation from absent prospect tables / quote columns, preserving
old data, optional metadata, sequence state and native guards, with no backfill.
It does not prove production received the contract.

`server/publicQuoteSaving.browser.test.ts` also passed for Spanish and English:
the real public wizard retains name/email/phone and addresses after a safe 503,
does not display raw server error text, and retries with the same session and
contact values. This uses intercepted synthetic API responses, not production
or a real identity provider. The shared browser-fixture regression
`server/assistedStorage.browser.test.ts`, `npm run check` and `npm run build`
passed. The running loopback `/quote` page rendered successfully.

### Earlier application-repair evidence

Code and schema-source repair only. No production writes, publication, database
copy, reset, customer-request replay or outbound activation is authorized here.

The earlier read-only production diagnosis correlated `POST /api/quotes/partial`
at 2026-10-25 03:17 UTC with HTTP 500 / PostgreSQL `42P01`, stage `draft-save`.
Catalog evidence showed `quote_number_seq` present and `quote_client_intakes`,
`client_prospects`, `quote_prospects` absent. Sanitized logs did not disclose the
failed relation, so this is evidence of a known mandatory compatibility gap, not
proof that every other dependency is installed. A subsequent read-only catalog
recheck in this session was blocked by unavailable authenticated database access;
repeat the target-specific inspection before approving rollout.

The final log snapshot also contained production authentication-readiness errors
for `partner_company_memberships` (one missing required column, not named in the
sanitized event). This is an additional release blocker, not authorization to
install the whole membership/partner feature set. Resolve the exact difference
through the same target-specific, separately approved schema review before
claiming signed-in production saves work.

## Write contract

| Dependency | Contract |
| --- | --- |
| `quotes`, `quote_number_seq` | Existing ORM quote shape, sequential allocation on the scoped writer; never reset or fill sequence gaps. |
| `quote_client_intakes` | Mandatory provenance for every new quote, even before contact exists; quote PK/FK with cascade. |
| `client_prospects` | Required normalized prospect lifecycle, user PK/FK with cascade, validated `client_prospects_lifecycle` CHECK. |
| `quote_prospects` | Non-authorizing association, quote PK/FK with cascade, user FK, validated `quote_prospects_state` CHECK. |
| Prospect indexes | Partial unique `client_prospects_claimable_email` on email for unclaimed/non-null email; email/phone lookup indexes from schema source. |
| Identity boundary | Full selected columns of `users`, `user_roles`, `auth_identities`; `user_id` probes in `admin_permissions`, `mover_profiles`, `company_memberships`, `partner_company_memberships`. |
| Budget / submission | Existing `quote_access_rate_limits`, `guest_quote_submissions` contracts, authorization and per-draft locking remain required. |
| Add-ons | Existing catalog resolution and quote/add-on links stay in the quote transaction; selected add-ons retain their own configuration/readiness checks. No blanket launch approval. |
| Storage measurements | Optional independently checked columns; unrelated captures still work without them. Requested non-null measurements must fail atomically if unavailable, never silently disappear. |
| Sourcing | Absent `sourcing_launch` means no approved direct launch, not a reason to block basic capture. Installed launch errors still propagate. Current ORM quote fields remain part of the base schema compatibility review; do not approve the full sourcing rollout just to save drafts. |

The quote insert, intake, prospect user/role, association, add-on links and entered
storage metadata remain a single business transaction. Guest prospect association
does not grant quote ownership, verified identity, staff access, or company
membership. Personal/company association still requires existing authorization.

Editing an old draft with no intake marker does not create provenance or backfill
historical users. A new no-contact storage capture records only an intake until
contact arrives. Public anonymous routes still require email or phone; this
repair does not weaken that validation.

## Schema authority and preparation

- `shared/schema.ts` exports `shared/clientProspectSchema.ts`; `drizzle.config.ts`
  uses that root. Both lifecycle CHECK constraints now live in this schema source
  alongside the tables, keys and partial unique index.
- `migrations/0030_claimable_client_profiles.sql` is the earlier reviewed additive
  definition. It is not an automatic production migration. The current prospect
  contract needs no additional trigger/function omitted by the ORM export.
- The established `npm run dev:launch` preparation exports the root schema for a
  new **loopback-only** launch database and applies reviewed additive definitions
  after checking its prepared-dataset marker. It never establishes the managed
  development database's authority over production.
- `scripts/post-merge.sh` deliberately does not migrate restored/source or
  production databases. This repair does not change that policy.
- Disposable tests now prove the exported schema alone contains the prospect
  CHECK constraints. Other features' trigger guards remain separate prerequisites;
  a successful export is not evidence of full commercial/finance readiness.

## Owner-approved release checklist — not executed

1. Confirm the published deployment and production database association through
   Publishing/Database settings. Separately identify the managed development
   database and the loopback launch preview. Never substitute one for another or
   expose connection strings in logs.
2. Obtain fresh read-only catalogs for both managed targets: tables, columns,
   types/defaults/nullability, primary/foreign keys, validated checks, partial
   unique index and sequence privileges. Confirm all current base quote columns
   and selected-contact identity dependencies as well as the three prospect
   tables. Preserve existing optional columns and native guards.
3. Review the supported development/schema preparation and proposed Publish
   schema changes **before applying them**. The intended prospect difference is
   additive: these three tables with their keys, checks and indexes. Stop on
   drops, inferred renames, truncation, sequence recreation, unrelated feature
   activation, historical normalization/merges, or any request to replace live
   data. Resolve differing target inventories before proceeding.
4. Keep production data intact. Do **not** choose overwrite-from-development,
   import the clean launch dataset, recreate the database, bulk backfill intake
   markers or reset the sequence. Confirm backup/recovery evidence as part of
   the separate release approval.
5. Only after explicit target-specific approval, use the supported Publish schema
   flow, with the reviewed development/schema source, to install compatible
   additive prerequisites and publish this code. If the flow cannot express the
   required keys/checks/index, stop for approval rather than improvising direct
   production SQL or build/startup migration hooks. Code publication by itself
   is **not** evidence that a missing relation was installed.
6. Preserve existing migration, outbound, worker, read-only and commercial
   controls. The old exact-digest quote repair payload is unchanged and is not
   prospect-schema authority. This work adds no startup/build/request DDL.
7. Reinspect production catalogs read-only and confirm `quote.schema_checked`
   reports ready, including the writable quote connection. Missing prerequisites
   should leave saving blocked with `QUOTE_SAVING_UNAVAILABLE`, HTTP 503,
   `outcome: not_saved` and a safe support reference, rather than a raw DB error.

## Post-rollout verification — separate approval required

With real authorized sessions and an explicitly approved synthetic contact:

- Public and embedded guest: email-only and phone-only capture; retain form
  contents on a blocked save; retry the same session without duplicate drafts.
- Signed-in Personal and client-company: preserve user/company context; deny an
  outsider or revoked membership. Never infer authority from a matching contact.
- Assisted: start, edit, retry/recover, finalize; preserve actor attribution and
  the same account identity. A historical draft edit must not create intake
  provenance or retroactively grant reference access.
- Inspect saved quote/intake/association and contact privacy; finalize twice and
  receive the same reference, one submission, no duplicate quote. Do not replay
  failed customer submissions automatically.
- Confirm receipts obey existing delivery suppression. Saving does not authorize
  email/CRM delivery, payments, holds, background activation, or direct sourcing.
- Confirm safe logs contain classification/support references, not contacts,
  SQL parameters or authentication material.

If verification fails, stop further writes and preserve evidence. Do not drop
additive tables or delete newly captured data to revert code. Review any app
rollback against the additive schema and keep the quote-write approval boundary
closed until compatibility is established.

## Earlier local verification

Isolated synthetic PostgreSQL tests cover each missing prospect relation,
startup and stale runtime readiness, missing lifecycle/index guards, unchanged
sequence on preflight rejection, injected prospect failure with full rollback,
successful retry and stable receipt, absent optional sourcing, no-contact
provenance, historical draft edits, identity races, Personal/company and assisted
scoped writers, and unrelated write/outbound denial. They do not prove a live
provider sign-in or a real post-publish save.

`npm run check` and `npm run build` passed; the local `/quote` preview starts and
renders. Two additional browser checks are not green: the account-detail review
contact expectation in `server/clientProspects.browser.test.ts`, and the
post-recovery “New assisted sale” navigation in
`server/assistedQuoteStart.browser.test.ts`. The former reproduces on unchanged
HEAD. Comparing the latter on an archived HEAD was inconclusive because that
snapshot lacks an ignored brand component needed to boot its browser fixture.
The current assisted suite's other twelve scenarios, including Spanish/English
input retention after known saving failures, passed. These failures remain
explicit follow-up work; do not interpret integration success as full browser
or real-session approval.
