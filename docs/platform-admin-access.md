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

## Read-only reconciliation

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
