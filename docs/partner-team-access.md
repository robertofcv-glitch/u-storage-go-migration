# Partner team access contract

## One account, one company access level

`shared/partnerAccess.ts` is the capability matrix used by the API and partner
navigation. These are company-local grants, never internal U-Storage permissions.

| Preset | Company visibility | Daily operations | Team/access administration | Operational-only view |
| --- | --- | --- | --- | --- |
| Propietario / Owner (`owner`) | All authorized company sections | Profile, vehicles, personnel, schedules and jobs | Invite, assign supported levels, confirm links, suspend, restore and revoke | Not a restriction on company-wide authority |
| Administrador / Administrator (`admin`) | All company operational sections | Profile, vehicles, personnel, schedules and jobs | **None** | Not a restriction on company-wide authority |
| Operativo / Operative (`operative`) | No company-wide reads | No resource or service mutations | **None** | Minimal own profile and eligible explicitly assigned current jobs |

Owner is displayed as a level, but granting ownership is **not** an invitation
or member dropdown operation. The existing reviewed ownership-transfer workflow,
original owner identity and last-owner safeguards remain authoritative.

Driver / conductor and loading helper / auxiliar de carga are personnel
**functions**, not accounts, stacked permissions or additional access presets.
An owner or administrator who drives keeps explicit company-wide authority.
Creating a personnel resource never creates a user, business, client company,
staff role or platform membership. Scheduling does not require an invitation.

### Legacy memberships

No automatic conversion:

| Existing role | Retained grants |
| --- | --- |
| `dispatcher` | Company read, availability management, dispatch management |
| `fleet_manager` | Company read, fleet/personnel management, availability management |
| `accountant`, `viewer` | Company read |

These are shown with legacy labels, not offered as new presets. There is no
custom/delegated permission builder. A migration of these memberships requires
separate owner review of the people, operational functions, existing assignments
and intended level. Revoke and invite/reinstate deliberately; do not infer new
authority from a function or silently convert a legacy read grant.

**Intentional tightening:** `admin` no longer grants `members:manage`. Owners are
the only company-local access administrators in this workflow. Existing
specialist grants are unchanged. No platform staff authority is gained by joining.

## Personnel/account lifecycle

1. Managers maintain the existing individual resource in Personal operativo.
   Shared/ambiguous legacy records must first undergo its explicit identity
   review. Documents, allocations, reservations and resource IDs are retained.
2. Owner optionally invites an intended email, level and (for Operativo,
   required) existing individual resource. Invitations return the existing
   one-time shareable link. This does not send an email or enable outbound work.
3. The person uses normal supported sign-in/signup. The existing Clerk boundary
   verifies the authenticated email and creates/reuses the local account.
   Acceptance also requires a durable verified local identity and matching
   current account email. An owner never sets passwords or verifies another
   person's email.
4. Acceptance locks the company and membership, validates expiry/company
   readiness and the intended individual, links the existing resource and updates
   both canonical and compatibility memberships in one transaction. Canonical
   invitation acceptance cannot bypass the partner acceptance route.
5. An owner may instead confirm a link to an already-active verified member.
   Shared records, cross-company records, conflicting mappings and pending
   invitations are rejected. One account has at most one individual resource
   identity per company; memberships in other companies are independent.
   An old optional account reference alone is not proof of this confirmation:
   existing mapped accounts need the same explicit, audited owner confirmation.
   Reads require the secure binding marker as well as the optional account FK.
6. Suspend/revoke changes access, not personnel availability or account identity.
   Revocation is retained rather than deleting membership history. It cancels
   outstanding invitation tokens. Restoration of an accepted member is explicit,
   audited, and preserves the same account and resource. Invitation expiry,
   cancellation, duplicate acceptance and replay cannot activate access.

Company membership mutations, acceptance and linking serialize on the same
company membership lock, and linking also uses scheduling's company lock.
Uniqueness indexes and reviewed SQL identity guards provide additional
protection. The guards prevent transferring a bound individual or accepted
membership to a different account/company. A different person requires a
distinct reviewed resource, not overwriting the former person's history.
Re-linking the **same** account and resource is idempotent and audited.

Approved platform account deletion remains independent: the personnel record
keeps a non-FK binding tombstone, is deactivated, and cannot be claimed by a newly
registered account. This is not an account-deletion capability for partners.

An inactive individual has no operational-only access even if membership remains
active. Administrative authority is not inferred from personnel activity.
Access changes leave existing job commitments intact and display them for
deliberate staffing resolution. Existing scheduling conflict checks remain in
force; access revocation does not unbook or silently reassign work.

## Assigned-job eligibility and bounded data

The dedicated operational list/detail checks live evidence on every request:

- Active platform account, active membership in the selected active partner
  company, operative level, approved/active company and completed onboarding.
- An active, reviewed individual linked to that account **in this company**.
- An explicit current `assignment_crews` row for that individual.
- An `accepted` dispatch assignment (the existing dispatch enum), a confirmed
  unreleased personnel reservation, and a matching current operational service.
- A service in an eligible active stage, not cancelled, completed or finished,
  and an assignment whose reserved time has not ended.

Regular/temporary vehicle allocation, tentative proposals/reservations,
historical rosters, company membership alone and a supplied personnel ID are not
authority. No assignments returns an empty list. A guessed, removed, historical
or other-company assignment returns no detail; there is no company-wide fallback.

Projection: assignment ID, service ID, reserved start/end, frozen origin and
destination, and service timezone (existing company timezone for older snapshots).
It does not serialize the service/quote snapshot, prices, margins, billing,
customer contacts, inventory/private notes, roster, documents, attachments or
company calendars. Existing customer-contact restrictions are preserved by
omitting contact information entirely.

`PersonnelJobCapability` and `personnelJobCapability()` define a future
attribution boundary: company, membership, account, personnel, assignment and
service IDs, with `canReportProgress: false`. Re-evaluate at action time; never
store the result as a durable access token. Future execution features need this
matrix **and** their own action guards. This work enables no progress reporting,
stage transitions, readiness approval, cancellation, refunds or CX closure.

### Endpoint coverage

- `/api/partner/operational/profile`, `/jobs`, `/jobs/:id`: dedicated bounded reads.
- `/api/partner/companies`: operative companies use a minimal context projection;
  selecting another legitimate membership is explicit.
- `/api/partner/company`, `/members`, `/team`, legacy mover profile/bid/invitation
  reads: require company read, which Operativo does not have.
- Dispatch fleet, personnel, allocations, effective availability, calendars and
  assignment reads require company read or a management capability.
- Document catalogues, history, download/content/attachment routes retain their
  company/administrative guards. No operational attachments are exposed.
- `enforcePartnerSurface` runs before all production partner/mover routers and
  denies operational callers outside the small allowlist, including guessed
  exports, counts and legacy mover endpoints. The underlying resource guards
  remain in place; the allowlist is not a replacement for resource authorization.
- Customer and internal administrative APIs keep their independent established
  ownership/platform-module requirements. Partner membership is not staff access.

A previously selected company that becomes unauthorized resolves to **no active
company**, not to another membership. Subsequent reads are denied; company
selection is explicit. Client request retirement and live refetch complement,
but never replace, these server checks.

## Release prerequisites and verification boundaries

**No production changes or deployment are part of this task.** Do not run the
migration over restored data or production without separately approved additive
schema review and backup. Review/install `0061_partner_team_access.sql` after the
existing company/operational-personnel migrations, including actual trigger
bodies, FK and unique indexes; an ORM schema push alone is insufficient.
Conflicting individual/account mappings must be resolved by an owner rather than
automatically selected by the migration. Existing ambiguous linked legacy team
records need explicit review before attempting to use them as individuals.

New columns live on existing excluded launch-data tables (`partner_crews`,
`partner_company_memberships`). Audit uses existing excluded `activity_logs`;
no new launch-export table classification is necessary. The marker-verified
loopback launch preview alone may install the reviewed additive prerequisite on
restart; inherited/source and production databases are not touched.

Run the isolated team integration tests with the reviewed guards installed,
company authorization tests, personnel/dispatch/document regression tests and
rendered ES/EN mobile fixtures. Fixtures use synthetic accounts and isolated
databases; they do **not** prove published Clerk verification, real invitation
email delivery, production schema installation or production data reconciliation.
Preserve all existing read-only, outbound and commercial launch safeguards.

## Verification performed (2026-10-25)

- `npm run check` and `npm run build`: passed. The build retains the existing
  large-chunk and CommonJS `import.meta` warnings; neither prevented compilation.
- `node scripts/run-isolated-tests.mjs server/partnerTeam.integration.test.ts
  server/companyAuthorization.test.ts client/src/pages/mover/MoverTeam.browser.test.ts
  client/src/pages/mover/OperationalJobs.browser.test.ts client/src/lib/authRedirect.test.ts`:
  all five files passed. This includes 13 team/matrix/persistence checks, six
  company-authorization checks, two rendered mobile journeys and three
  invitation/landing checks. The runner now discovers the new mover/library tests.
- Additional isolated regression files passed:
  `server/partnerDocuments.integration.test.ts`,
  `server/services/personnel.db.test.ts`,
  `server/services/dispatchService.integration.test.ts`,
  `server/personnel.browser.test.ts`,
  `server/clientWorkspace.integration.test.ts`,
  `server/clerkAuth.integration.test.ts`,
  `server/clerkExistingPlatform.integration.test.ts`,
  `server/authRedirect.test.ts`, and `server/dispatchRouter.test.ts`.
- The team persistence journey installs the actual additive guard migration,
  re-applies it with canonical compatibility triggers, and exercises concurrent
  invitation/acceptance/linking, immutable identity after account deletion,
  owner confirmation of legacy references, reinstatement, inactive accounts,
  independent other-company memberships, expired/cancelled invitations,
  cross-company identifiers, broad endpoint denial and direct mutation attempts.
- Rendered tests use synthetic company/API contexts at a mobile viewport. They
  cover owner/admin distinctions, operational-function labels, pending/expired
  invitations, explicit restoration, access versus personnel activity, legacy
  link confirmation, and ES/EN assigned-job list/detail/empty/denied states.
  These are not real-provider sessions.
- The local application workflow restarted cleanly and its protected mobile
  deep link rendered the normal unauthenticated sign-in screen, not a blank page.
  The capture browser did **not** verify a real signed-in team screen.
- `git diff --check`: passed.
