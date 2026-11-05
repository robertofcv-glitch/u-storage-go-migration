# Historical procedure — not current remediation

Do not apply the separate assisted-capability grant/rollback procedure below
to the current Ventas incident. Current assisted access follows selected-role
`module:quotes`; the older separate-capability repair is obsolete.
See [the current investigation](ventas-assisted-sales-incident.md) for verified
evidence, unresolved production access and the owner-policy approval boundary.
The remainder is retained as historical evidence, not operator instructions.

# Assisted-sales access recovery

## Current owner-approved policy

Assisted sales is included with Sales/Ventas workspace access (`module:quotes`).
All authorized staff with this active-role permission can see the button, create
and edit drafts, resume them, and use the assisted-sales workflow. A separate
`capability:quotes:assisted` grant is no longer required. Legacy stored capability
rows remain compatible, but cannot authorize assisted sales without quotes access.

Publish the updated application code to activate this rule on the published site.
No saved-role data repair, role reassignment, or database migration is needed.
Anonymous visitors, clients without staff access, and active roles without
`module:quotes` remain denied. All existing workflow, payment, outbound and
draft-closure safeguards still apply.

The following investigation and manual grant procedure are historical. They were
prepared for the former capability-gated policy and are **not required** for the
current rule. Do not apply the old grant solely to restore the button.

## Historical scope and evidence

The owner confirmed the affected production sign-in account and clarified that
**Commercial must retain all its existing permissions and gain assisted sales**.
The separate Ventas role remains for sales-only staff. Do not change Miguel's
assignment, union permissions across workspaces, reset roles, or promote anyone.

Read-only production observations on 2026-10-22 (Mexico City):

- The confirmed account is active and linked to a verified-email local identity.
- Active assignments are `admin`, `client`, `commercial`; there is no Ventas
  assignment and no superadmin grant. Quote management is enabled.
- Commercial is an active system definition. Its stored permissions match the
  seven-module **before** policy below and lack the assisted-sales capability.
- Ventas is active, has quotes plus the assisted capability, and has no
  assignments. Commercial has one assignment, the affected account, including
  inactive assignments in that count.
- Account role history records Commercial assignment on 2026-10-15. It does not
  establish that a role-editor save removed a capability.
- The serving successful production build was created at
  `2026-10-22T22:19:55.782Z` and completed at `2026-10-22T22:23:23.023Z`.
  The public assisted route serves the SPA, and an anonymous assisted-drafts API
  request returns 401. Neither check proves signed-in assisted access.

The confirmed assignment cannot satisfy the explicit assisted capability check.
Additionally, the source runtime before this fix rejected that capability on Commercial even if
stored. Fixing only data or only the default policy is therefore insufficient.
The generic role validator also rejected capability-preserving saves, but that
is an independently verified regression, not proven history for this account.

**Still missing:** a minimal identity response from the affected signed-in
production session, its active workspace, application of the approved production correction,
reviewed code rollout, and signed-in positive/negative production verification.
Do not call this production restoration complete until those are recorded.

## Reviewed production diff — approved, not applied

The owner explicitly approved: “Approve adding assisted sales to Commercial;
keep all assignments unchanged.” Approval is conditional on the reviewed code
rollout first. A fresh read-only check after approval still found the same seven
modules and one Commercial assignment. No production writes or publish occurred
in this fork.

Reviewed identifiers for the operator's fresh comparison:

- Commercial definition: `bd283e55-11d9-46a1-bb3f-d03bfb16b0a5`.
- Confirmed affected local account: `3aaf96ab-9131-4f71-af28-d4f60233f546`.
- The executing superadmin's identity is not inferred from a name, a historical
  granting actor or a seed address; confirm it separately at execution time.

| Item | Before | After |
|---|---|---|
| Commercial modules | analytics, communications, dashboard, marketing, pricing, quotes, ratings | Same seven modules |
| Commercial capability | Absent | Add `capability:quotes:assisted` |
| Affected accounts | One confirmed Commercial account | Same account and assignments |
| Other roles, users, legacy permission flags | Unchanged | Unchanged |
| Ventas policy | Quotes + assisted capability | Unchanged |

No schema changes, full migrations, startup reconciliation, customer contact,
live drafts, outbound features, payment changes, or safety-flag changes.

## Correction procedure

1. Complete normal code review and merge. This fork must not publish. An
   authorized operator separately rolls out the reviewed code through the normal
   release process, keeping migration/read-only/outbound safeguards unchanged.
   Do not add the capability to live Commercial **before** the runtime fix:
   the pre-fix source runtime treats that stored policy as invalid and denies all
   modules. Verify the reviewed fix is serving rather than inferring code version
   from a successful build timestamp.
2. The owner approved the actual policy/cohort diff above. Verify that this
   approval still matches the fresh result; changed policy, role identity or
   affected accounts requires renewed approval.
3. In an approved affected-user session, inspect `/api/impersonate/current`.
   Record only local user ID, active role and effective permissions. Do not share
   cookies, Clerk tokens, complete session exports, or customer data.
4. Fresh read-only checks must confirm the same seven stored permissions,
   active/system Commercial definition and one-account cohort (including inactive
   assignments). If anything differs, stop and review a fresh diff.
5. An authorized production database operator may execute
   `scripts/approve-commercial-assisted-access.sql` as **one transaction** after
   replacing its placeholders with the separately confirmed superadmin ID,
   affected local user ID, reviewed Commercial role ID and approval reference.
   The script checks that the actor is currently authorized, the exact policy
   and cohort have not drifted, and that the affected account is still assigned.
   It inserts one permission and its attributable audit record atomically.
   Audit failure rolls back the permission; custom/inactive/differing policies
   abort rather than being overwritten.
6. Read back the policy, assignments, legacy flags and
   `platform_role.assisted_access_granted` audit record. Record its ID and
   `addedModuleId` for rollback. No action has been applied by preparing this file.

## Rollback

Use a separately approved operator transaction, with the same short lock and
statement timeouts. Lock the same tables. Require the grant audit record for the
reviewed role and approval, and require its entire `after` policy and affected
cohort still match current state. If they differ, stop for fresh review.

The prepared `scripts/rollback-commercial-assisted-access.sql` implements these
checks. Fill its verified grant audit ID, superadmin actor and separate rollback
approval placeholders; execute the whole file as one transaction. It deletes
**only** the permission row whose ID equals that audit's `addedModuleId`,
whose role ID is the reviewed Commercial role, and whose key is
`capability:quotes:assisted`; require exactly one deleted row. In the same
transaction insert `platform_role.assisted_access_rolled_back`, recording the
authorized operator, original grant audit ID, exact before/after policy and
rollback approval. Do not change assignments or restore a whole default policy.
Verify all original seven modules remain. This data rollback must precede a code
rollback that no longer accepts Commercial's capability.

## Signed-in production acceptance

With Miguel or a separately approved Commercial session:

- Identity reports `commercial` as active and includes quotes + assisted.
- Navigate Quotes → New assisted sale; direct URL
  `/admin/dashboard/quotes/assisted` and reload both work.
- Assisted draft list, team and metrics reads succeed, without sending or
  creating anything. An existing approved saved-draft URL can be checked only
  with separate approval of the resume action; do not invent a live draft.
- Reuse an approved Ventas session to check the same positive boundaries.
- A restricted quote-only session has no assisted entry, receives page denial
  on direct/reload URLs and 403 from both assisted endpoint prefixes.
- Switching from an authorized to a restricted active role refreshes identity
  and removes assisted content. A reviewed revocation must deny API reads
  immediately and remove the page after authoritative identity refresh.
- Keep local fixture results, applied correction/audit, published revision and
  real-session outcomes in separate sections of the final report.

Local checks:

```sh
npm run check
node scripts/run-isolated-tests.mjs server/platformAdmin.test.ts \
  server/commercialAssistedRepair.test.ts \
  server/assistedSalesAccess.integration.test.ts \
  server/assistedSalesAccess.browser.test.ts \
  server/assistedDraftClosure.integration.test.ts \
  server/authRedirect.browser.test.ts
```

The runner uses fresh synthetic databases, no inherited workspace credentials,
synthetic provider evidence, and blocked external fetches. Browser tests mount
real identity hooks, protection, role editor and assisted pages. They are not
evidence of real Clerk sessions or a published correction.

## Local verification completed

- TypeScript check and production build passed.
- All six listed isolated test files passed, including audited correction,
  rollback, policy/cohort drift rejection, audit-failure rollback, real API
  guards, role-edit round trips, browser navigation/reload and identity refresh.
- The final expanded assisted API and browser cases passed again, including
  Commercial capability-only denial and malformed unrelated-role denial.
- Preview workflow restarted cleanly. A signed-out screenshot showed sign-in,
  not the protected page; real signed-in production UI remains unverified.
