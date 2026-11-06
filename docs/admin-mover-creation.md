# Administrative client-company and Mover creation

## Incident evidence and limits

The earlier reported incident exposed a failed `mover_profiles` insert as a SQL toast.
The available deployment request log confirms a POST to `/api/admin/companies`
returned 400, but the old handler did not record the PostgreSQL classification
or insertion stage. The original screenshots/error cause were not available as
readable assets in this task. Production catalog inspection was denied because
the current session was not authenticated for production database access.
Consequently, that earlier incident's original PostgreSQL root cause remains **unverified**.

A subsequent incident on 2026-10-26 around 21:27 UTC was investigated before
this repair was assigned: its bounded support-reference lookup confirmed
PostgreSQL `42703` at `mover-membership-insert`, and the production catalog
showed `partner_company_memberships.personnel_id` absent. That is supplied
catalog evidence, not a fresh catalog check from this branch. The current
repair session confirmed deployment metadata is available, and the available
production-log snapshot independently showed the owner-list GET succeeded at
21:26:31 UTC and creation failed with `42703` at `mover-membership-insert` at
21:27:18 UTC. Logs contain no owner-list body or account lifecycle evidence.
This session's read-only production SQL attempt was denied for lack of an
authenticated user.

Core provisioning now explicitly names only core compatibility-membership
columns. Omitting `personnelId` from a Drizzle values object is insufficient:
the mapped INSERT still expands it as DEFAULT. Reviewed migration
`0003_generalized_companies.sql` synchronizes only core columns, uses the same
membership ID, and guards recursion; it does not require personnel metadata.
Isolated tests remove that column and exercise creation both with and without
those triggers. No production DDL, startup installation or wider team migration
is needed or authorized. Optional personnel tools retain their explicit
schema-readiness refusal.

Client-company administration now uses the same narrowly invoked account
writer as Mover provisioning. Its owner check, company, membership and audit
remain one transaction. (The general application pool now also saves normally;
roles and permissions, not a read-only connection, control changes.)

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
compatibility regression for the earlier profile incident. The separate missing
membership-column fixture reproduces the newly confirmed SQL classification.
Injected profile, company, membership, audit, conflict and read-only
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

### Visible-account discrepancy

Both routed creation dialogs use `/api/admin/organization/mover-owners`,
not `/api/admin/organization/users`. The former reads eligible local users
directly; the latter also attaches prospect metadata for the historical
directory. A retained prospect, absent role, missing membership or missing
provider link is **not** evidence of deletion. No additional eligibility
exclusion was introduced. The reported screenshot accounts cannot be classified
without their exact IDs and an authorized lifecycle lookup in the serving
request environment. They are not asserted to have been deleted.

A demonstrated client-cache discrepancy was repaired: stale query data could
remain visible while a dialog's opening request was still running, and a
rejected selection's ID remained stored. The dialogs now suppress choices
during refresh or error, disable submit until a successful current response,
clear rejected/missing choices, and preserve the company name. The owner API
disallows HTTP caching. Window focus refreshes choices, and deletion cancels
older owner requests, prunes the shared cached ID, and invalidates the list.
Submission still rechecks eligibility under a user row lock, including when a
concurrent lifecycle update or actual row removal was initially uncommitted.

### Verification boundary

Synthetic routed-browser coverage exercises **both** company types: delayed
reopen with a warm cache, another tab's stale selected account, rejected-owner
refresh, safe retry, duplicate submission prevention, and current-session
deletion through the real deletion UI. Isolated PostgreSQL coverage exercises
missing optional membership metadata, mirror identity/duplicate prevention,
retained recovery ledgers, legitimate prospect compatibility, removal and
deactivation races, read-only boundaries, and rollback.

The expanded synthetic fixture captures raw window errors and JavaScript
exceptions itself. It excludes the interactive development error overlay,
which otherwise turns Chromium's non-exception ResizeObserver notification
into an “unknown runtime error” and blocks clicks. Only that exact browser
layout notification is allowlisted; other runtime errors still fail the test.
The real app's diagnostics/configuration are unchanged.

The normal preview requires sign-in; its screenshot cannot verify signed-in
Organizations interactions. Synthetic authorized fixtures are separate
evidence. No real company/account was created or deleted, no production data
or schema was changed, and nothing was deployed. A later explicitly authorized
published-session check must confirm the serving revision, actual owner-list
request, and authoritative lifecycle of the specifically reported IDs before
declaring the published incident resolved.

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
