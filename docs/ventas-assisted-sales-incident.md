# Ventas assisted creation investigation — 2026-11-05

## Status: code repair prepared; production activation is separate

No production accounts, permissions, functions, quotes, or configuration were
changed. Nothing was published. No live test draft or outbound action was made.
The owner approved the draft-only initial-owner policy during this investigation.
The supplied affected account was matched privately by email after name lookup
failed. Do not put personal identifiers in diagnostic logs or this report.

## Published evidence

Production metadata independently reports a public autoscale deployment at
https://u-storage-go.com.mx with a successful build. This is not preview evidence.
The read-only production telemetry investigation confirmed the three reported
POST `/api/admin/assisted-quotes/drafts` failures:

| UTC time on 2026-11-05 | Support reference | Evidence |
| --- | --- | --- |
| 18:02:42.854 | 48b1a3cb-d61c-4029-80cb-53d576bcfab8 | assisted-start, P0001, HTTP 503 |
| 18:03:08.290 | e5476eec-9398-482e-861f-0a4e6a82e488 | assisted-start, P0001, HTTP 503 |
| 18:03:33.866 | 80763571-b5ff-42f0-9e26-8c51b0ed6440 | assisted-start, P0001, HTTP 503 |

The investigation also found failures before and after the serving revision
change. Build `05649198-9309-4675-bc9e-4624869bb8d8` was created at
17:58:53 and completed at 18:02:50 UTC. Earlier failures were on
`62a6342a-1f73-4b36-9cec-5e222743bb36`; later ones were on the new build.
Exact cutover time is not established. Build timestamps do not identify the
source commit, and failure across two revisions does not establish causation.

Production read-only access initially refused inspection, but became available
after subsequent authenticated owner interaction. The production replica has the
enabled `guard_quote_commercial` trigger calling `guard_quote_commercial_write`.
The function definition digest is `c1a7439b31fdd311607a0c64116dad50`; its owner
predicate matches the isolated reproduction. The repair refuses any different
prerequisite definition. No development connection was substituted for production.
The replica inspection does not correlate the live process's opaque startup
database-target reference or establish a historical source commit.

P0001 alone identifies neither an account nor a particular database guard.
Startup schema readiness does not establish write success.

## Bounded account review

Reviewed cohort window: 2026-10-30 00:00:00 UTC through
2026-11-06 00:00:00 UTC, exclusive upper bound. Include accounts created in that
window that have a Ventas assignment, and Ventas grants dated in that window
regardless of account age. Include the owner-named account separately even if
outside the window. Deduplicate accounts, report account creation and grant
times separately, and report revoked/inactive assignments rather than omitting
them. Review included `ventas*` role slugs and definitions named Ventas, not just
the built-in `ventas` slug. Aggregate review found 17 accounts, all assigned
`ventas_us` (Vendedor U-Storage). The exact built-in `ventas` cohort was empty.
No cohort was truncated.

| Classification | Current evidence |
| --- | --- |
| Reported affected specific account | Matched supplied email; active admin/client/ventas_us assignments, active account; legacy management and superadmin false |
| Verified quote entitlement under selected ventas_us | 17 active accounts/admin assignments with active role and module:quotes; no actual signed-in session verified |
| Incomplete/inactive role assignments | 0 in this bounded cohort |
| Guard-mismatch candidates | All 17 lack legacy owner management eligibility; not 17 individually observed failures |
| Verified working signed-in accounts | None verified in this investigation; not a claim that none work |
| Specific account's successful assisted starts/submissions on November 5 | 0 retained assisted quotes; failed insert attempts are not retained account evidence |

Account creation ranged from November 4 00:24:54.658 to November 5
15:52:51.880 UTC. Grant times ranged from November 4 00:25:03.840 to November 5
15:52:55.880 UTC. The specifically matched account was created November 5
15:48:18.855 UTC and its staff grants followed at 15:48:21.148361 UTC.
The role is active, not retired and has exactly `module:quotes`. The account has
no second platform workspace role. These facts establish entitlement under that
selection, not an observed active session or linkage to one historical failure.

## Isolated reproduction

`server/assistedQuoteStart.integration.test.ts` now installs the authored guard
chain in a disposable UTF-8 PostgreSQL database:

- `0017_quote_commercial_foundation.sql`
- `0020_quote_finance.sql`
- `0063_commercial_outcomes.sql`
- `0064_direct_sourcing.sql`
- `0064_unresolved_quote_intake.sql`
- `0072_review_entry_ownership.sql`

It provisions the test user's Ventas grant through `assignPlatformAdminRole`,
verifies every legacy management flag and superadmin flag remains false, selects
Ventas through the real HTTP endpoint and verifies `module:quotes` access.
Authentication uses a synthetic provider; it is not a real Clerk session.

Both assisted aliases reject new contacts and existing-client associations,
including identical-key retries. All eight attempts reach the real quote insert
and fail with P0001 and the exact authored owner-eligibility exception from
`guard_quote_commercial_write`. Raw exception text is inspected only in test
memory, never added to logs or responses.

The authenticated actor is passed as owner, creator and acting employee.
Number readiness and allocation precede the insert; the owner check rejects the
insert before intake association or activity creation can complete. Counts of
quotes, activity, commercial audit, intake, prospect associations, prospect
profiles and users remain unchanged after every failed attempt. Sequence values
may be consumed by failed transactions; this is normal and must not be reset.

After reproducing rejection, the same suite installs the approved repair only
in its disposable database. A newly provisioned custom `ventas_us` role with
exactly `module:quotes` and unchanged false legacy flags exercises both aliases,
new and existing contacts, retries/recovery, PATCH, resume, estimate and final
submission. Submitted state is `is_partial=false`, `submitted_new`, `intake`,
with original actor/owner attribution and a single submission event.

The real browser uses real HTTP APIs and installed database guards, not API
response fixtures. It creates a phone-only lead, reloads saved inputs, calculates,
saves final review, submits and reloads the submitted receipt. This exposed a
second defect: the final wizard save sent optional email as an empty string.
It now normalizes absent email to null, consistent with incremental saving.
Only identity-provider evidence and external driving data are synthetic.

Negative controls cover no-quotes, inactive accounts, revoked assignments,
selected-role changes, arbitrary owner/reassignment and unscoped inserts.
Start-audit and submit-audit failures roll back state and audit history together;
the same request can subsequently retry successfully.

This proves a source-policy mismatch in the representative installed chain.
Read-only inspection now confirms the production owner predicate and the named
account's matching grant pattern. Existing historical logs still cannot bind
each failed request to that identity or prove that no other guard contributed.

## Approved narrow repair

The current insert guard allows an owner only with independent legacy quote
management eligibility (or qualifying superadmin authority). New restricted
staff grants intentionally do not receive those powers. Starting assisted
capture nevertheless always assigns the authenticated actor as follow-up owner.

The owner approved this draft-only change; implementation is prepared in
`migrations/0075_assisted_initial_owner.sql` and the assisted start transaction:

- Permit the authenticated, active, selected-role quotes-authorized actor to be
  its own initial follow-up owner only when inserting its own partial assisted
  draft with matching immutable creator/acting-employee provenance.
- Retain existing eligibility for later reassignment and all downstream
  management commands. No grants of `can_manage_quotes`, no superadmin
  promotion, no null owner and no borrowed identity.
- Application authorization must remain mandatory; any database exception needs
  a reviewed, transaction-local authorization contract that binds the selected
  role and actor. A role slug or caller body alone must never grant it.
- Preserve attribution, retries, audit atomicity, customer quotas, launch holds,
  read-only scope, payment/dispatch boundaries and outbound restrictions.

The transaction revalidates/locks the account, assigned roles and selected role's
modules. A server-authored transaction-local actor/role scope permits the initial
insert only. The guard independently requires an active matching grant,
partial-assisted state and identical actor/creator/owner. The scope is cleared
after creation and expires on rollback. All other commercial guard code is
preserved byte-for-byte, as asserted in the regression.

This requires a separately approved database-function rollout. The migration
file is a reviewed SQL definition, not a publish/startup migration script.
Do not represent republishing alone as installing PostgreSQL function changes.
The old capability-grant procedure remains obsolete.

## Owner decision 2026-11-06: install on Publish

The owner asked that the active role alone let people do what the role intends,
without manual database work or reapplying roles, and chose **Fix both on
Publish**. This supersedes the manual SQL-console step above for this guard
chain only:

- At startup (`server/platformGuardInstall.ts`, called from `registerRoutes`)
  the live site checks `platform_role_guard_contract()`. If missing, it runs
  0075 → 0076 → 0077 in **one transaction** under an advisory lock with a 5s
  lock wait, verifies the contract before COMMIT, and otherwise rolls back
  everything. The reviewed files still stop on unexpected guard bodies
  (0075 requires prerequisite digest `c1a7439b…`). Failure leaves quote
  commands fail-closed and retries on the next start. Logged as
  `platform.role_guard_install` (`ready` / `installed` / `failed`).
- One-time grant: `capability:quotes:assisted` (Capture requests) is added to
  the active `ventas_us` role only, under the role editor's lock set, with an
  `activity_logs` marker `platform_role.owner_approved_capture_grant`. It is
  never re-applied, so a later removal in the role editor sticks. Logged as
  `platform.capture_grant`. No other role, user, flag or `action:quotes:manage`
  changes. Built-in `ventas` already has Capture requests.

Evidence before release: a production-shaped isolated rehearsal
(`server/currentRoleAuthorityInstall.integration.test.ts`) starts the real app
on a database with the old guard and no current-role functions, then a
Vendedor U-Storage seller (Quotes only before startup) starts, saves, reopens,
estimates and submits through both assisted URL prefixes and sees the request
in Sales; other creators' drafts are refused; drift rolls back completely; an
owner removal is not re-added. The full chain also applied cleanly (and was
rolled back) in a transaction on the workspace development database, whose
guard digest matches production. The isolated launch-preview snapshot has an
older commercial guard, so the installer correctly refuses there.

## Remaining acceptance and release checklist

Local verification: `npm run check`, `npm run build`, guarded assisted-start
integration/browser journey, assisted write diagnostics, private logging,
assisted-sales API/access browser and assisted-start form browser suites passed.
The preview workflow restarted successfully. Its signed-out screenshot showed
the public landing page, not the protected staff UI; published signed-in
verification remains separate. Unrelated workflow failures are not evidence of
this guarded capture journey failing.

1. Merge the reviewed code. Do not change any staff permissions.
2. Separately approve installation of the reviewed initial-owner function/guard
   definition on the verified production target. Require the exact prerequisite
   digest; stop on drift. No data backfill or historical reassignment.
3. Publish through the normal authorized release process. Keep all unrelated
   launch, provider and read-only safeguards unchanged.
4. With an approved real signed-in session and approved writable test scope,
   check create → save → reload/resume → calculate → submit → submitted receipt.
   No outbound sending. Record revision, selected role and opaque support
   references separately from synthetic results.
5. New authored write-stage diagnostics distinguish allocation, quote insert,
   intake association and start audit without raw database messages or payloads.
   The three historical failures remain account-unattributed unless a real
   session/time/reference correlation becomes available.
