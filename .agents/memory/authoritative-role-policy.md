---
name: Authoritative role policy
description: Owner's ruling policy and thorough legacy-authority audit scope.
---

The owner requires the current stored definition of the user's explicitly
selected, active assigned platform role to be the ruling staff authority.
Historical per-user flags may neither grant privileges nor block current
role-owned grants. Do not union assignments or silently choose a different,
more privileged role after revocation.
Legacy flags are to be scrapped as authority, including permission editing,
defaults, eligibility and self-service privilege recovery. A historical root
flag cannot authorize its holder to allocate themselves a current root role.

**Why:** The owner explicitly superseded the previous dual requirement and
repeated that the pass must cover any legacy permissions or roles that fail
to obey the authoritative definition, not just visible navigation. The owner
repeated that legacy flags were causing misbehavior and that only authoritative
roles should give or limit users' abilities.

**How to apply:** Trace navigation, page and action controls, supporting reads,
route aliases, direct APIs, service commands and replays, eligibility checks,
database guards and alternate maintenance/recovery paths. Keep historical
evidence as evidence, not live authority. Separate customer/company ownership
and operational safeguards from staff role grants. Production corrections,
schema installation and publication retain their separate approval boundaries.

The canonical role's explicitly stored wildcard must remain effective when
redundant section rows accompany it. This is not permission inferred from a
role name or historical root flag.

**Why:** The existing production canonical policy contains a wildcard alongside
individual section rows. Requiring a singleton row would unnecessarily lock out
the valid reviewer before separately approved reconciliation.

**How to apply:** Preserve existing explicit wildcard authority without startup
cleanup; keep new canonical-role saves normalized and ordinary roles non-wildcard.
Apply the same compatibility rule during bootstrap and recovery, not just runtime
authorization, so a valid existing definition cannot lock out its reviewer.

An explicit retained revocation outranks missing first-claim bookkeeping.
Initial sign-in must not automatically undo that earlier access decision.

**Why:** Authentication/bootstrap history and an administrator's role-allocation
decision are independent evidence; an absent bootstrap record is not permission
to resurrect a revoked assignment.

**How to apply:** Preserve inactive retained allocations during first-time
bootstrap as well as repeat sign-ins; recovery must remain an explicit,
authorized operation rather than an inferred grant.

A session with no selected role adopts the account's single active platform
role; retained inactive/legacy allocations no longer block it (owner,
2026-11-06: "Commercial ... supersedes any legacy role"). Existing selections,
including revoked ones, are never replaced, and several active roles still
require an explicit choice.

**Why:** The live Commercial account kept inactive Ventas/Customer Service rows,
so the old "single retained choice" rule left it with no role and no access.

**How to apply:** Persist the adopted role in the session so the app and the
installed SQL guards (which only see the selected role) agree; do not change
the reviewed SQL default rule to achieve this.

Ordinary feature changes must preserve existing staff access. Invitation
eligibility and current workspace authority are separate: refusing a new grant
must not trap someone who already has valid permissions.

**Why:** The owner explicitly requires more stability for users and permissions:
"we can't keep loosing access everytime we change something."

**How to apply:** Include existing staff, fresh invitees, stale invitation returns
and revoked access in relevant access regressions. Never solve an invitation
conflict by replacing roles, reviving revoked access or weakening authorization.

When an overarching section is split into separate pages, each resulting page
must become its own selectable section and inherit the old section's access.
Subsequent explicit restrictions must remain effective.

**Why:** The user explicitly requested this rule after Ventas showed one
Cotizaciones permission for four separate pages.

**How to apply:** Use the existing role editor, stored role permissions,
authorization checks and audit trail. Do not infer new action powers from
viewing access, create role-name exceptions, or add backdoors or bypasses.
Customer Experience receives Commercial's Sales access plus its existing
duties, not additional payment or Operations powers solely for mirroring Sales.
