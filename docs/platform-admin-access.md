# Platform administration authorization

The documented policies are `shared/platformAdmin.ts` and the explicit
`legacy_admin` compatibility policy in migration `0003_platform_roles.sql`.
API module guards, protected pages and navigation consume the resolved server
permissions; an empty permission list means no module access.

- Only active user assignments with active role definitions are selectable.
- An absent/disabled definition, an unrecognized custom assignment, or an
  invalid selected session role cannot cause a fallback to all modules.
- A canonical `super_admin` assignment requires an active definition with `*`.
  The explicit legacy `isSuperAdmin` grant remains compatible only while an
  active `admin` assignment exists. Selecting a restricted workspace does not
  inherit the super-admin workspace's permissions.
- An `admin` assignment alone is not evidence of a reviewed module policy.
  Migration 0003 recorded historical compatibility as an explicit assigned
  `legacy_admin` role with a module list. Those existing assignments remain
  supported; no replacement assignments are automatically created.
- Non-super roles cannot receive `*`; role management is reserved for
  super-admin, except the historical explicit legacy module policy. Existing
  super-only role-management guards remain in place, and its page/link requires
  an effective super-admin grant, not the historical legacy module key.
- During impersonation, administration checks use the original operator's
  identity and selected workspace, not the target customer's permissions.

## Explicit grants to existing accounts

An effective, non-impersonating superadministrator can use Usuarios → person →
Acceso interno or Administración → Asignación directa de acceso. Search is
bounded to 12 linked registered accounts, with at least two characters; lookup
does not authorize anything. The selected account must be active and linked to
exactly one verified Clerk primary corporate email, matching its local account
and retained verified identity evidence. Unclaimed prospects and ambiguous links
require identity review, not a grant.

`GET /api/admin/internal-access/accounts/:id` is the authoritative eligibility
projection. `POST /api/admin/internal-access/grants` requires the exact reviewed
account ID, email and restricted role slug. It revalidates actor, target linkage
and the active, nonretired role policy transactionally. It cannot assign Super
Admin, replace an existing staff policy, or repair legacy staff implicitly.
Legacy Admin without a platform role is labeled separately and uses the
established reviewed role-management action. When that action must create
missing compatibility flags, it initializes them as restricted, not broad defaults.

Direct assignment requires no application, invitation, email or acceptance.
The grant adds/reactivates Cliente, Admin and exactly the selected platform role;
company and Mover relationships are unchanged. Compatibility flags initialize
false. Existing-admin edits remain separate. The normal authenticated identity
resolver exposes the permitted workspace on its next read, without registration.

Pending matching invitations are revoked and tokens cleared with attributable
`admin.invitation.superseded_by_direct_grant` evidence; original delivery and
recipient-acceptance fields remain untouched. Pending matching applications
become `superseded`, not approved or recipient-accepted. A conflicting linked
applicant requires review. Queued or uncertain delivery blocks assignment until
its outcome is reviewed. Shared email locks serialize submission, approval,
invitation acceptance and direct grant; invitation-row locks and versions
coordinate sends. Audit failure rolls back the complete grant.

The dedicated account writer is used without changing global read-only,
migration, outbound or launch protections. No real account was granted access,
no email was sent, and no publication or production change is authorized here.

## Read-only reconciliation procedure

Run `npx tsx scripts/preview-platform-role-reconciliation.ts` in the intended
environment. It uses a read-only transaction and outputs a deterministic
`changes`/`review` diff and approval digest, without customer identifiers.

Only missing **known, already assigned** definitions are proposed. The review
list includes unknown custom slugs, inactive definitions, non-system collisions
and differing module policies. Existing definitions/modules are never overwritten
or reactivated; custom policies are never inferred. Assignments, passwords,
accounts, organizations and legacy permission flags are never modified.

`applyPlatformRoleReconciliation(actorId, approvedDigest)` is a separate operator
operation, not a startup seed, automatic migration or public endpoint. Do not
apply it to the staged/restored or production database without explicit approval
of the diff. It requires a currently authorized super-admin actor, locks policy
tables, recomputes the diff and rejects stale approval. Each missing definition
and its exact documented modules are inserted atomically with an attributable
`platform_role.reconciled` audit entry containing the before/after policy and
digest. A fresh repeat preview has no changes; applying it creates no duplicates
or extra audit entries. Reusing an old digest after repair is deliberately rejected.

## Verification limits

Authorization and reconciliation tests run with `scripts/run-isolated-tests.mjs`
against a fresh local PostgreSQL cluster and synthetic users. The
`--fixture-profile=missing-platform-roles` profile exercises the original failure
without assuming startup seeding. No live sign-in, customer account reset,
production database repair or publication is part of these checks.
