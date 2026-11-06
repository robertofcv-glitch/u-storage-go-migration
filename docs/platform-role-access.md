# Platform role lifecycle and access matrix

For the current-role action mapping, reconciliation procedure, live-update
evidence and separately approved release prerequisites, see
[Current role authority](current-platform-role-authority.md).

## Authority contract

Stable role IDs/slugs identify policies; translated or duplicate display names
never identify an authorization target. `isSystem` records origin only.
All role-management APIs require the effective selected Super Admin role,
an active account, and no impersonation. Transactional writes recheck that
authority under locks. Owning Super Admin while selecting another role is not
enough. The current stored module **and explicit action** grants are the only
staff policy. Legacy flags neither add authority nor veto a current role grant.
The generic `admin` marker and display names are not staff authority.

| Selection / grant | Navigation and page URLs | Section reads | Commands / role management |
| --- | --- | --- | --- |
| Selected Super Admin | All known pages | Wildcard, including new sections | Existing action/safety gates still apply; role management allowed |
| Restricted role, section granted | Corresponding section | Corresponding module guard | Corresponding stored action / service capability; never per-user flags |
| Same account, another assigned role grants the section | Hidden / denied for current selection | 403; no union | Denied |
| Explicit inactive, revoked or retired selected role | No administrative section access | Denied immediately on next request | Denied; no automatic fallback |
| No selected preference | Only a sole retained role can be derived; otherwise explicit recovery choice | Only that policy | Never combine roles or silently choose another after revocation |
| Customer / company / Mover membership only | Existing non-staff scope | No platform role authority | No platform role authority |
| Super Admin owner selecting a restricted role | Restricted selected policy | Restricted selected policy | Role management denied |

Users and Movers detail reads, sanitized database browsing, payment-profile
reads and email-sender reads use their section grants, not an unrelated legacy
management flag. Their write guards remain independent. Sensitive legacy email
provider configuration retains its management check. Migration, read-only,
outbound, payment and commercial approvals remain separate, authoritative gates.

Workspaces are organization of concrete permission keys, not additional grants.
All/partial/none is calculated from the actual section set. Removing a key
removes its authority even after a workspace was selected. Moving a route only
changes layout. Several destinations intentionally share a permission (Sales
pages share quotes; Companies & users can expose both users and companies).
Service read compatibility never infers execution/closure capability.

## Editing, deactivation and deletion

The editor captures a revision when the role is loaded. A concurrent edit,
deactivation or retirement invalidates that revision; a stale save cannot
restore removed permissions. Reload is explicit and discards the old draft.
Display names and descriptions are editable without changing the internal
slug. Existing historical compatibility markers are preservation-only and do
not grant role management.

Canonical Super Admin must retain `*`, remain active and cannot be retired.
Its name/description remain editable. Account-role demotions are serialized
and cannot remove the last active recovery administrator.

“Delete role” is permanent retirement from the catalog, not erasure of its
identity. The exact definition, modules, old assignments and audit evidence are
retained. This prevents slug reuse and seed/reconciliation resurrection.
Deactivation is reversible; retirement is not a reactivation toggle.

Retirement requires a fresh, target-specific impact digest and typing the exact
slug. The preview shows named account assignments, open invitations and hashed
selected-session references. The administrator must first reassign users and
resolve references, or explicitly approve revoking the affected assignments and
open invitations. Queued/uncertain delivery blocks retirement. No replacement
access is granted. Existing selected-role preferences remain denial sentinels:
clearing them could select a more privileged default role. Definition changes,
revocations and audit insertion commit together or all roll back.

Role bootstrap SQL seeds only newly created identities. Replaying bootstrap
does not refill edited grants or restore retired compatibility assignments.
Startup does not invoke reviewed reconciliation or Operations consolidation.

## Duplicate Operations

The catalog shows each exact ID, slug, system/custom origin, status and stored
policy. Each non-canonical role can open the existing target-bound Operations
preview. It shows canonical/source policies, changes in access, account mapping,
invitations, sessions, blockers and review warnings. Applying requires the exact
duplicate ID, explicit approval of the displayed access changes, a fresh digest
and the existing atomic consolidation service. Opening the preview changes
nothing. No policy expansion or production consolidation was applied here.

## Verification and release boundary

The read-only published-account investigation and its unresolved browser-context
blocker are documented in `docs/operations-access-investigation.md`. Read-only
database evidence is separate from authenticated published-page verification.
The role name input edits the stored name; canonical Operations display labels
are localized consistently without changing slugs or saved policy.

Run `npm run check` and the registered `platform-roles` validation packet.
It includes real-API rendered editor tests, backend role lifecycle/concurrency
and audit rollback tests, selected-role permission tests, Operations
consolidation, compatibility reconciliation, actual bootstrap replay,
workspace grouping, navigation and the authenticated full-route Sales matrix.
Browser fixtures use synthetic local accounts and disposable databases, not
published identities. Identity refresh retires cached administrative data when
selected role/grants change; backend checks do not depend on that polling.

Authenticated published-site verification is **not performed**: this task fork
has no approved real production test identities or approval to change live
roles/assignments. The preview screenshot can only verify the public/sign-in
boundary. The isolated rendered editor is separately browser-tested.
No production data, assignments, policies, outbound safeguards or deployment
settings were changed. Stripe routes remain migration-paused in full-route
isolation; their permission contract is tested without bypassing that pause.
