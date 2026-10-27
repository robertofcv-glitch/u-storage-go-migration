# Operations role consolidation

## Approval boundary

This release supplies a read-only inspection and a separate authorized apply
operation. It does **not** merge workspace or production data at startup.
Do not run an apply operation without owner approval of the fresh target-specific
report, including the exact duplicate identity and any access differences.
Do not use display-name similarity as approval.

### Workspace inspection (2026-10-27; not a production inspection)

The workspace database contains:

| Identity | Definition ID | State |
| --- | --- | --- |
| Canonical `operations` / Operations | `e21439d6-5d5c-4b5f-a490-1f1408b477ae` | Active built-in |
| Candidate `operaciones` / Operaciones | `48bdf314-e1a5-49e1-8897-14858b719511` | Active custom |

The candidate has **zero assignments (active or inactive), zero invitation
references, and zero stored selected-role sessions** in this workspace snapshot.
The report was read-only; no role, policy, account or invitation was changed.
Repeat the inspection on the actual intended target; this is not production
evidence or permission to apply there.

Mapping the candidate to the existing canonical policy would:

- Remove `module:marketing` and `module:pricing`.
- Add `module:activity`, `module:analytics`, `module:companies`,
  `module:dashboard`, and `module:users`.
- Preserve all other canonical permissions, without unioning policies.

The canonical stored policy also lacks these current reviewed capabilities:
`capability:services:read`, `capability:services:operations_prepare`, and
`capability:services:operations_execute`. Consolidation does **not** add them.
The candidate's custom status, the differing policies, and that canonical
service-policy difference all remain explicit approval items.

## Inspect, review, apply

1. Discover definitions, without guessing a Spanish slug:
   `npx tsx scripts/preview-operations-consolidation.ts`
2. Select the exact candidate ID and produce the review:
   `npx tsx scripts/preview-operations-consolidation.ts <source-definition-id>`
   The script has no apply flag. It runs a repeatable-read, read-only transaction.
3. Review the target fingerprint, definitions, reviewed-versus-stored policies,
   per-account source and canonical grants, unrelated grants, legacy flags,
   invitation mappings and hashed session references. Contact information, raw
   session IDs, session contents and invitation tokens are not reported.
4. Resolve every `held` item separately and regenerate the report. Missing or
   inactive definitions, invalid policies, inactive canonical assignments
   conflicting with active source access, changed invitation approval policies,
   and queued/uncertain deliveries cannot be bypassed with a policy approval flag.
   Do not reactivate access just to clear a hold.
5. Obtain approval for the exact fresh digest and duplicate identity. Any
   `review` items require explicit policy-difference approval. Preserving a
   customized canonical policy is not permission to reset it to the seed or to
   today's reviewed defaults.
6. An authorized operator may call the non-HTTP
   `applyOperationsConsolidation(actor, approval)` export from
   `server/operationsRoleConsolidation.ts`. `actor` contains the authenticated
   operator's `id`, selected `activeRole`, and impersonation state. Approval
   contains the exact `sourceId`, `digest`, `confirmDuplicateIdentity: true`,
   and, only after the review above, `approvePolicyDifferences: true`.
   An active effective Super Admin is required. Never obtain actor identity from
   an untrusted request body. No startup job or public route calls this function.
7. The account-management writer locks authority/reference tables, rechecks
   authorization and the fresh digest, maps eligible assignments and outstanding
   invitations, retires the exact duplicate and records the complete approved
   before-state in one transaction. All application/outbound guards stay intact.
8. Verify the canonical role option and the audit event
   `platform_role.operations_consolidated`. The duplicate definition and its
   module evidence remain retained, inactive and unavailable for selection,
   edits, deletion, new grants, invitations or staff approvals.

No mapping is performed for inactive-only source assignments. An already-active
canonical grant is reused. Otherwise one active source grant is moved with its
original grant provenance; additional active source grants are deactivated.
Inactive canonical grants are never reactivated. Cliente/Socio grants, legacy
permission flags, accounts, other roles and company memberships are not edited.

Outstanding draft/pending invitations are bound to the exact preserved canonical
policy with a version increment. Existing token hashes and expiry are retained;
no email is sent and no expiry is extended. Accepted, revoked, expired-status
and other closed invitations, staff-application review notes and previous audit
records remain historical evidence.

## Session recovery and failure handling

- A stored selection of the retired role resolves to **no permissions**. It
  never falls back automatically to a different assigned role or to `admin`.
- The protected admin screen offers explicit selection of a currently assigned
  role, including when only canonical Operations remains. The server rechecks
  the assignment on selection. A user with no active assigned roles needs a
  separate authorized access review; the merge does not grant one.
- If the transaction fails, assignments, invitations, retirement and audit all
  roll back together. Review the error and run a fresh preview before retrying.
- Replaying the same approved digest after success returns `alreadyApplied`
  and does not regrant subsequently revoked access. A different stale digest is
  rejected.
- There is deliberately no blanket undo/reactivation function. To recover from
  an approved but incorrect mapping, inspect the immutable before-state and
  subsequent account changes, obtain a new target-specific approval and perform
  narrowly authorized account maintenance. Do not restore all historical grants,
  delete the retirement event, or reopen the retired identifier.

## Verification

`npm run check`

`node scripts/run-isolated-tests.mjs server/operationsRoleConsolidation.test.ts server/platformRoleReconciliation.test.ts server/adminAccess.integration.test.ts server/staffAccess.integration.test.ts server/platformInvitations.integration.test.ts server/sharedServiceAccess.integration.test.ts server/platformInvitations.browser.test.ts server/staffAccess.browser.test.ts`

These checks use disposable synthetic databases and mocked provider evidence,
not real recipients or hosted sign-ins. The consolidation suite covers equivalent
and explicitly reviewed divergent policies, inactive/conflicting grants, duplicate
grants, stale/unauthorized approvals, rollback on audit failure, preserved
invitation acceptance, denied module/action permissions, wildcard future-section
behavior and non-reactivating retries. Real browser checks cover one localized
canonical invitation option in both languages and explicit stale-role recovery.
