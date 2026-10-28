# Assisted existing-bodega completion: evidence and remaining gates

## Current main-workspace repair, 2026-10-28

A fresh inspection after merge found both measurement columns absent from the
current managed development database and managed production database. Earlier
task-local preparation was not evidence that this workspace was release-ready.
Production runtime logs at 20:20:17, 20:22:18 and 20:22:28 UTC independently
recorded assisted-save failures: HTTP 503, `storage-measurements-unavailable`.

With the owner's instruction to fix the issue in Build mode, the existing
`0023_assisted_existing_storage.sql` migration was applied to the fingerprint-
verified managed development target only. A private custom-format quotes backup
was verified first. An exclusive transaction compared all original quote content
before and after, confirming all 14 existing quotes unchanged. Both nullable
numeric columns and both validated positive-finite constraints are now present.

The Publish schema preview was inspected after this preparation. It contains
exactly four additive statements: the two columns and their two checks.
It reports no table/column removal, truncation, structural data loss, compatibility
warning or other schema change. No production mutation or publish was performed.
The user must apply this reviewed database diff through Publish, without replacing
production data. Merging code or retrying the form alone cannot install the
missing production fields.

Verification after this preparation: all three isolated suites passed
(`assistedStorage.integration`, `assistedSalesAccess.integration`,
`assistedStorage.browser`), including measurement persistence, finalization,
active-role access and bilingual browser regressions. Type checking and the
dropdown audit passed. The running public homepage rendered successfully.
These synthetic checks do not establish a real signed-in production save.

Production is **not yet verified repaired**. After Publish, recheck the production
columns and constraints, then verify an authorized save/reload and successful
submission of the same quote. Do not remove the unavailable warning while
production capability is false.

## Diagnosis boundary

The earlier investigation recorded a 2026-10-28 16:24:29 UTC production PATCH
failure on the assisted-draft endpoint, status 503, with measurement capability
disabled. See `docs/assisted-existing-storage.md`. This is not evidence of a
selected-role 403 or failed authentication. The original screenshot/request
was not supplied anew in this task; this historical correlation is inherited
evidence, not a fresh signed-in reproduction.

Current readiness queries require both optional columns. A missing or partial
rollout rejects non-null measurements before other draft changes are applied.
Validation, closed/submitted drafts, and authorization remain separate checks.
No role-policy change or legacy assisted capability grant was needed.

The retry button previously dismissed the save error and refreshed policy only.
It now sends the retained current measurements again, keeping a failed response
visible. A successful draft response refreshes measurement capability without
rehydrating/resetting the form. It never claims the earlier rejected input saved.
Storage-card markup and assessment presentation are unchanged.

## Target observations on 2026-10-28 UTC

| Target | Direct evidence | Not established |
| --- | --- | --- |
| Published `https://u-storage-go.com.mx` (also `https://u-storage-go-V2.replit.app`) | Deployment metadata confirms a public autoscale deployment with a successful build. After the owner requested an authenticated retry, managed production read-only queries succeeded: the quotes table exists and is readable, both measurement columns are absent, and neither named constraint exists. A separate physical-column catalog query also reports zero measurement columns. | Affected active role, running measurement capability, persisted save/reload and final submission. The inspection reports the managed production read target; it does not authorize DDL or publication. |
| Managed workspace development | Initially neither column existed. Following the owner's request to finish preparation for merge/release, a private quote-table backup was verified, the reviewed migration was applied atomically, and all 14 quote records were verified unchanged. Both nullable numeric columns and both validated positive-value constraints are now present. | A real authorized operator's save/reload/submission. This is not the loopback preview or production. |
| Marker-verified loopback isolated preview | Read-only `node scripts/activate-preview-storage-measurements.mjs` reports `ready: true`, two measurement columns and two validated named constraints. | A real authorized operator's saved/reloaded/submitted quote. The signed-out screenshot shows the public landing surface, not assisted UI. |
| Disposable test databases | Reviewed migration is installed only in synthetic databases; focused route and browser checks are described below. | Production or restored-customer evidence. |

Initial production metadata access was denied; the owner-authorized authenticated
retry above supersedes that access blocker and verifies a missing rollout in the
managed production database. This matches the historical 503; it does not replace
a fresh authorized runtime reproduction. An initial local read-only attempt could
not connect before the preview became available; the successful local observation
above supersedes that connection failure.
No preview `--apply`, production DDL/restart, publish, customer write, backfill,
permission grant, or outbound activation was performed. The only managed DDL
was the bounded development preparation described below.

### Development preparation completed for merge

The owner asked to finish the work so it could be merged and then published,
after the exact two-column/check preparation and production-release boundary
had been explained. Preparation was limited to managed workspace development.
No production operation was performed or inferred from that request.

- The managed development target was independently matched to the shell's
  database connection using a database/schema fingerprint before backup.
- A private custom-format backup of `public.quotes` schema and records was
  created under `.migration-private/storage-measurements-development/`, mode
  restricted and excluded from Git/deployment. `pg_restore --list` verified
  that it contains quote data. It is not a published artifact.
- `0023_assisted_existing_storage.sql` ran in one repeatable-read transaction,
  with five-second lock and thirty-second statement limits and an exclusive
  quote-table lock. A precondition rejected target/schema drift. Record count
  and full-row fingerprints, excluding only the two newly added fields, were
  identical before/after; **all 14 quotes were preserved unchanged**.
- Independent read-only results confirmed both nullable numeric fields, both
  `convalidated = true` checks and their actual positive-finite-or-null definitions.
- The application's actual `existingStorageMeasurementsReady()` implementation,
  invoked read-only against the identified managed development connection,
  returned `true`. No synthetic fixture or loopback target was used for that check.
- A read-only comparison of public column types/nullability, constraint
  definitions/validation and index definitions between managed development
  and production found **exactly four additive differences**: these two columns
  and these two constraints. No production-only difference was found.

The existing post-merge setup does not run a broad schema push or custom
production migration. Do not add one: it could remove optional metadata.
The prepared development schema is what makes the reviewed changes available
to the normal managed production schema-diff process; publishing code alone
was not sufficient before this preparation.

The actual release UI's complete diff is still the final authority. It must
contain these additions, preserve records and optional metadata, and show no
unrelated destructive statements. Stop and review if it differs. The task fork
does not publish. The owner chose to do the final signed-in production walkthrough
after merge/release; production success has not yet been observed.

## Bounded change to review after target confirmation

The intended change remains `migrations/0023_assisted_existing_storage.sql`:
two nullable numeric columns (`storage_existing_area_m2`,
`storage_existing_height_m`) with positive-finite-or-null CHECK constraints
(`quotes_existing_area_positive`, `quotes_existing_height_positive`).
Neither existing records nor other optional metadata should change.

Before any approval to apply:

1. Confirm which exact target produced the failed request; do not substitute
   this already-ready local preview for production.
2. Recheck the authorized read-only schema results immediately before an approved
   operation, including types, actual constraint definitions and `convalidated`,
   not just a total count. The current managed production inspection establishes
   both columns and both named checks are absent.
3. Confirm whether the deployed app uses a managed or external database and its
   supported rollout path. Existing optional columns are deliberately outside
   the base ORM; publication must not be assumed to execute custom migration SQL.
4. Review the complete proposed additive diff and preservation/backup plan.
   Obtain explicit target-specific schema approval. Do not use a broad schema
   push, a deploy/startup migration or a production connection workaround.
5. The preview maintenance utility is only for its marker-checked loopback
   target; it cannot repair production. No repair is currently needed there.
6. After the approved supported rollout, verify schema and runtime capability,
   then use an authorized test customer/session with outbound effects isolated
   to save/reload/review/submit manual decimals and a reported-size selection.
   Check branch, existing-unit status, inventory, customer/creator attribution
   and absence of a new-rental handoff.

Until these gates are met, the production completion blocker is **not fixed**.
The new retry behavior helps only after persistence is actually enabled.

The earlier permission to retry authenticated inspection authorized only
read-only checks. The later request to finish preparation for merge/release
resulted in the bounded development change above, not production DDL or use of a
production connection string. The production release must preserve existing
optional columns/constraints and all records, with no unrelated destructive
statements.

### Read-only metadata for an authorized operator

Run against the confirmed affected database, not an inferred development copy.
These return schema metadata only, without customer records or credentials:

```sql
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'quotes'
  AND column_name IN ('storage_existing_area_m2', 'storage_existing_height_m')
ORDER BY column_name;

SELECT conname, contype, convalidated, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = to_regclass('public.quotes')
  AND conname IN ('quotes_existing_area_positive', 'quotes_existing_height_positive')
ORDER BY conname;
```

Record the environment name with the results. Do not supply a connection string,
database password, session cookie, token or customer payload.

## Isolated evidence

- `server/assistedSalesAccess.integration.test.ts`: selected Ventas, Commercial,
  custom quotes-only role and superadmin save decimal measurements, resume and
  finalize through both endpoint aliases; finalized editing stays denied.
  Active roles without quotes permission, clients and anonymous callers stay
  denied, without unioning permissions across role assignments.
- `server/assistedStorage.integration.test.ts`: migration idempotence,
  measurement persistence/finalization, positive-value validation, missing and
  one-column atomic rejection, same-draft recovery after the synthetic rollout,
  optional move-out and unrelated submission without measurement storage.
- `server/assistedStorage.browser.test.ts`: Spanish/mobile and English/desktop,
  reported-size selection and manual decimal input, back/next, autosave,
  retained rejected values, repeated failed retry and successful recovery,
  capability-warning retirement, review, submission and reopen. Includes
  unchanged new-rental and public/optional-move-out paths.
- `server/privateLogging.test.ts`: authored storage-readiness classification
  records status/stage without customer values or raw error messages.
- `server/submittedStorage.integration.test.ts` and
  `server/quoteSubmission.integration.test.ts`: submitted-storage and public
  submission regression checks, including ownership and rental-handoff boundaries.
- `npm run check`: TypeScript and dropdown audit.
- `npm run build`: current client/server production build passed (existing
  chunk-size, third-party annotation and CommonJS `import.meta` warnings remain).

The access matrix deliberately uses no newly enabled ancillary services; its
ancillary flags remain false. Configured ancillary selection and financial scope
retain their separate catalog/readiness and commercial-review protections.
Branch/direction edits retire measurements before the newly selected context is
measured, as before; these tests do not weaken that context boundary.
