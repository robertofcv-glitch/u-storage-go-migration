# Release checks and isolated test evidence

Verified on 2026-10-08. This work does not authorize publication or cutover.

## Release checks

- `npm run check`: passing, with strict checking retained.
- `npm run build`: passing. Existing bundle-size and CommonJS `import.meta` warnings remain non-blocking.
- Drizzle/Zod compatibility: `drizzle-zod` 0.8 generates Zod 4 objects even when the application imports Zod 3. The compatible 0.7 adapter keeps the application's Zod 3 validators, inferred insert types, and `zod-validation-error` contract. Schema regressions check required fields, decimal-string/date handling, nullable fields, optional defaults and invalid quantities.
- Unsupported route/seed fields were reconciled with existing schema/storage contracts, not added as database columns. The client bid DTO keeps nullable display fields; absent mover logo/city/state data is explicitly null. Volume specifications remain truck-type fields, not city-pricing fields.
- The redundant platform-role slug index declaration used the same name as the existing unique constraint. Removing the duplicate declaration preserves slug uniqueness and allows current-schema fixture DDL to run on an empty database.

No application seeding, schema push, migration, restore, production copy or customer-data cleanup was run against the restored database.

## Safe test commands

```sh
# All discovered server/shared test files; failures return a nonzero exit code.
npm test

# Focused compatibility, target safety, availability and AI request regressions.
npm test -- shared/schema.test.ts server/testSupport/databaseTarget.test.ts \
  server/services/ustorageAvailabilityService.test.ts server/aiProvider.test.ts \
  server/services/aiConnectionService.test.ts

# Existing deferred workflow failures, independently reproducible.
npm test -- server/services/dispatchService.integration.test.ts
npm test -- server/services/quoteEligibilityService.integration.test.ts

# Explicit incomplete-role-catalog scenario for the admin-access repair.
npm test -- --fixture-profile=missing-platform-roles server/platformAdmin.test.ts
```

Requirements: installed project dependencies plus `initdb` and `pg_ctl` (the project's PostgreSQL module). Missing tools fail explicitly; there is no fallback to `DATABASE_URL`.

The runner:

1. Creates a new PostgreSQL cluster in an owned temporary directory, listening only on loopback at an ephemeral port.
2. Generates DDL from the current declared schema without connecting to any workspace database.
3. Creates a separate database for **each test file**, with a quote sequence, run marker and synthetic truck, branch, settings and built-in role fixtures. It never reads a customer backup or calls application seed functions.
4. Passes a private target manifest to the child. The database guard rejects missing/mismatched manifests, nonlocal URLs, the default PostgreSQL port, unexpected database/role names, URL options, and disabled migration safety. A preload independently verifies the database's run marker before importing tests.
5. Removes inherited workspace credentials, service configuration and Node options from child environments. Migration mode remains true. Default fetch permits only local test HTTP servers; external calls must be injected/mocked.
6. Drops only databases created by this run, stops its own cluster and removes its temporary directory, even when assertions or fixture cleanup fail. SIGINT/SIGTERM also clean up; SIGKILL cannot execute cleanup, but any abandoned local cluster is still separate from customer data.

Direct `node --import tsx --test server/platformAdmin.test.ts` and standalone `node --import tsx server/platformAdmin.test.ts` were checked with a synthetic unapproved URL: both stop with `Unsafe test database target` before any connection or fixture writes. New database-writing tests must use this runner.

Fixtures model the current application schema, not the restored database's migration history or live service configuration. Production migration verification remains separate.

## Full-suite results and deferred evidence

The results below are the original baseline. The two workflow regressions are
now resolved; current repair evidence and verification limits are in
[`quote-dispatch-workflow-evidence.md`](quote-dispatch-workflow-evidence.md).

The standard synthetic fixture run executed 29 files and 203 assertions: **27 files passed, 2 failed; 201 assertions passed, 2 failed**. No tests were skipped, marked todo, deleted, or converted to expected failures. The full test command continues to return nonzero until the dedicated workflow repairs resolve the failures. The focused regression command above passes all 45 assertions.

### Dispatch workflow repair

`server/services/dispatchService.integration.test.ts`, test
`dispatch lifecycle reserves, rejects overlap, releases, and confirms multiple vans`:

```text
Expected workflowStatus: assignment_pending_partner
Actual workflowStatus:   accepted_pending_booking_payment
```

The assertion follows partner acceptance with the payment gate still open. Four other tests in this file pass, including insufficient capacity, cross-company resources and concurrent crew reservation. No dispatch transition or payment-gate rule was changed. The workflow repair must decide the authoritative stage contract before updating code or expectations.

### Quote contract repair

`server/services/quoteEligibilityService.integration.test.ts`, test
`QuoteWizard uses endpoint selectors and never submits derived classification fields`:

```text
assert.doesNotMatch(wizard, /storageBranchId/) fails
```

The wizard currently reads `initialDraftData.storageBranchId` and `storageMoveType` to restore assisted drafts (near lines 517–522). The source-wide regex cannot distinguish reading saved server fields from submitting derived fields. The database-write eligibility test and proximity classification pass. The quote repair must inspect the actual submission payload and replace or refine the contract assertion appropriately; this task does not claim an unsafe submission or silently loosen the test.

### Admin access repair

With standard built-in role definitions, all 15 platform-admin tests pass.
The explicit `missing-platform-roles` profile reproduces two failures:

- `excluded modules return 403 for direct URLs and API requests`: `/admin/dashboard/users` returns **204**, expected **403**, for an admin/accounting synthetic user.
- `canonical super admins retain unrestricted access without a legacy flag`: `platformRoles.includes("super_admin")` is **false**, expected **true**.

This is an incomplete-role-catalog scenario, not evidence that the restored catalog is missing. It demonstrates why fixtures must explicitly represent role definitions and why the dedicated access-policy task should check missing/disabled definitions and compatibility fallback behavior. No role policy or authentication code was modified.

## Preserved constraints and verification limits

- Development `MIGRATION_MODE=true` was confirmed through the environment configuration.
- Original domain/site configuration, existing authentication and customer data were not altered.
- Claude Sonnet 5.5 and its compatible request parameters were unchanged; AI tests used synthetic transports.
- No real messages, payments, CRM backlog delivery, live AI requests, production queries or publishing were performed.
- The development workflow restarted successfully on port 5000. The public homepage renders with a clean browser console; the signed-in communications UI was type-checked but not visually verified.
- Passing local checks do not establish live service readiness, first-copy data completeness or production journey correctness. Those remain assigned downstream work.
