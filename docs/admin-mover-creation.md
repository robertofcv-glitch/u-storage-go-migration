# Administrative Mover creation

## Incident evidence and limits

The reported incident exposed a failed `mover_profiles` insert as a SQL toast.
The available deployment request log confirms a POST to `/api/admin/companies`
returned 400, but the old handler did not record the PostgreSQL classification
or insertion stage. The original screenshots/error cause were not available as
readable assets in this task. Production catalog inspection was denied because
the current session was not authenticated for production database access.
Consequently, the original PostgreSQL root cause remains **unverified**.

Read-only development and loopback preview catalog inspection found:
- Required profile fields: `id`, `user_id`, `company_name`, `is_internal`,
  `created_at`, and `updated_at`. All except owner/name have defaults.
- A primary key on `id` and a user foreign key; no unique owner constraint or
  unique owner index. There is no basis for a one-company-per-owner rule.
- The optional onboarding columns currently referenced by the ORM exist on
  both inspected targets. Those targets do not establish production parity.

No schema migration or constraint removal is justified by that evidence.
Creation now authors only the four profile fields it needs rather than
referencing every optional ORM field through DEFAULT and RETURNING *. A
controlled old-schema fixture reproduces a `42703` ORM insert failure with an
optional column removed and verifies core creation still works. This is a
compatibility regression, **not** a claim to reproduce the original incident's
unknown cause. Injected profile, membership, audit, conflict and read-only
failures verify atomic rollback and safe responses.

## Owner eligibility and authority

Deletion physically removes the local account after identity removal succeeds.
Its recovery workflow may retain a disabled account and a durable deletion
operation. The picker excludes absent accounts, disabled accounts, and accounts
with user-deletion operations, including unresolved recovery and retained
completed-operation records. It does not infer deletion from an email pattern.
Inactive accounts are not treated as deleted: existing partner authorization
already requires `users.is_active = true`, so they are unavailable for a new
active owner relationship without changing the historical user directory.

The picker uses the same Companies module guard as creation, not broader Users
directory permission. The transaction locks/revalidates the owner and creates
one profile, company, matching compatibility/canonical owner memberships, and
audit event. It works with or without reviewed membership mirror triggers.
Existing Mover ownership is not an exclusion.

## Failures and verification

Only authored response codes, localized messages and validated generated
support references reach the UI. Structured logs allowlist the failed stage
(owner check, profile, company, membership, audit) and PostgreSQL classification;
SQL text, values, exception messages, and account identities are not logged.
The UI retains entered data after a failure and refreshes a rejected owner
selection. Dismissal and repeated submission are blocked while saving.

Run focused regression coverage:

```sh
node scripts/run-isolated-tests.mjs server/adminMoverCreation.integration.test.ts server/adminMoverCreation.browser.test.ts server/companyAuthorization.test.ts server/privateLogging.test.ts
npm run check
```

The browser harness uses synthetic accounts and real platform components,
checks desktop and 360px layouts, keyboard selection/Escape, in-menu loading,
empty/error/retry states, stale-owner recovery, preserved form data, sanitized
failures, duplicate-submit prevention and directory refresh/reload in EN/ES.
It is not an authenticated production-session verification. Production data,
outbound settings, and global launch/write safeguards remain unchanged.
