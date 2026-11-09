# Active Mover authority

## Company decision

The company is operational when its canonical partner relationship is active,
its Mover lifecycle is `active`, and either its profile is complete or the
audited administrative activation bypass is present. The shared
`companyOperationalAccess` policy is the company-wide decision, not a role
grant, document approval, resource qualification, booking or payout authority.

Activation uses the existing company identity. It retains raw incomplete
onboarding and document evidence. Normal non-bypass approval still requires its
profile and company-document review.

## Caller / authority matrix

| Reachable surface | Company authority | Additional conditions retained |
| --- | --- | --- |
| Membership and selected-company context (`companyAuthorization`, `companyRouter`) | Live canonical relationship, lifecycle; operational capability uses shared policy | Active account, membership and mirrored role; explicit revocation wins; request company wins over session; no fallback from an invalid selected company |
| Portal capabilities (`useOperationalSetup`) | Shared company policy plus matching fresh company/membership detail | Owner/admin grants remain company-only; operative/viewer/specialist scope is unchanged; technical errors are unavailable, not successful setup |
| Team invitations and changes (`partnerTeamRouter`) | Shared policy in middleware and locked transaction | Owner/admin, verified matching invitation acceptance, protected owner, retained individual identity, optional personnel schema for operative access |
| Fleet creation (`dispatchRouter`) | Locked company-command authority before insert | Canonical active truck type and local resource validation; no default availability |
| Fleet/personnel edits, publication and calendar closures (`vehicleAvailability`, `personnel`) | Request-scoped authority rechecked while holding company scheduling lock and live authority row locks | Membership role, user and profile revocation, canonical mirror, resource ownership, revisions, commitments, schedule/conflict checks |
| Commercial sourcing discovery (`listOperationsPartners`) | Shared company policy; company documents bypassed only by active administrative activation | Explicit participation enabled and method; normal company documents must remain verified; no implicit settings write |
| Direct selection, bid invitations, responses, selected bid and assignment acceptance (`partnerParticipation`, `quoteSourcing`, `sourcingBidding`, `dispatchService`) | Same company/method eligibility with participation lock and live row rechecks | Launch gates, actor membership and selected company, current quote/review, terms, deadlines, exact assignment/resource evidence |
| Capacity/suitability (`partnerCapacity`) | Shared policy and method participation; administrative company-document bypass | Resource documents including expiry/waivers, personnel identities, fit/capacity, buffers, conflicts, explicit windows; generic supply is not permission to allocate |
| Partner jobs (`partnerJobs`, operative assigned-job projection) | Shared policy, with live identity/membership/assignment checks | Existing assignment and personnel mapping, service stage, evidence, independent Operations/CX and financial authority |
| Service execution readiness (`serviceExecution`) | Shared policy including administrative bypass; canonical relationship required | Paid booking, linked accepted assignment, actual resources, readiness fingerprints, separate Operations/CX approvals, execution evidence, scheduling and finance guards |

### Compatibility reachability

The dedicated team router mounts **before** legacy team invitation/member
mutation handlers in `companyRouter`; those overlapping mutations are
superseded. Profile reads/writes and legacy member-list reads remain reachable.
The old local `requirePermission` is now an alias of shared middleware rather
than a second onboarding policy. Legacy `/api/mover` sourcing adapters route
current rounds through modern sourcing commands; historical adapters cannot
authorize a current-round winner or evade reviewed launch/deadline guards.
Retained specialist roles are not converted to owner/admin.

`quoteIntakeAvailability` is a preliminary public window/capacity projection,
not company/method eligibility, a hold or a promise to accept work. Historical
assignments and commitments are retained when operations are blocked.

## Participation initialization and reconciliation

- New administrative activation inserts missing participation with both direct
  allocation and bidding enabled, version 1, reviewer and audit, in the same
  transaction as lifecycle/status/bypass/audits. A failure rolls everything back.
- Every existing participation row has a required reviewer/version. Without
  contrary reviewed provenance, it is an explicit decision, including all-false
  rows. Activation, reads and profile saves never overwrite it. Deactivation
  retains settings and obligations; reactivation respects later restrictions.
- Older active bypassed companies gain the company policy immediately. Missing
  participation is reported as `REVIEW_REQUIRED`, not silently initialized by
  reads or a repeated activation. No historical backfill is run.
- Review the exact target with
  `GET /api/admin/operations/partners/:id/activation-participation`. This is
  read-only and returns a fingerprint and proposed settings only when eligible.
- After separate target-specific approval,
  `POST` that same path with `{ fingerprint, confirmed: true, reason }`.
  The command requires live administrative activation authority, locks the same
  company/participation identity and checks the reviewed fingerprint. A stored
  row or changed relationship invalidates the proposal. Exact retries return
  their receipt without restoring methods subsequently restricted.
- Missing participation/activation storage disables activation/reconciliation
  honestly. Missing participation storage alone does not prevent deactivation;
  revocation still requires its core status and audit safeguards.
  Neither path installs schemas or repairs document evidence.

## Verification boundary

Tests use fresh isolated databases and synthetic identities. They exercise
activation/rollback, explicit restrictions, reviewed legacy initialization,
roles, company isolation, identity revocation, racing deactivation, resource
checks, sourcing and service execution. They do not authorize production
writes, outbound delivery, real-account changes, publication or live backfill.
