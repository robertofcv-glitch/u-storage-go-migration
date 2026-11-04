# Mover lifecycle and readiness contract

This is an additive implementation and **review-only rollout checklist**. It
does not approve a production migration, permission grant, historical backfill,
outbound delivery, payout, resource hold, or automatic activation.

## One lifecycle, existing identities

The existing `mover_profiles.partner_status` remains the sole persisted company
state. The canonical API uses Applied, Under review, Active, Deactivated; legacy
codes are compatibility projections, not independent approval flags.

| Recorded status | Canonical interpretation | Treatment |
| --- | --- | --- |
| pending / applied | Applied | Onboarding and documents allowed |
| documents_review / under_review | Under review | Onboarding and documents allowed |
| approved | Under review | Historical intermediate approval is not operational activation |
| active | Active | Preserve recorded approval; independently evaluate readiness |
| suspended / inactive / deactivated | Deactivated | Preserve restriction and recorded reason |
| null / unrecognized | Unknown, needs review | No new sourcing; never infer activation or bulk deactivate |

This compatibility interpretation is deliberately non-mutating. No actor/time
is invented for pre-audit records. The history API returns original history
alongside new versioned events and explicitly exposes missing audit support.
Existing company, participation, membership, resource, service and commitment
IDs are unchanged. Existing `companies.is_active` remains a relationship/security
restriction, not another Mover lifecycle. Conflicting restrictions require
deliberate resolution before activation; no implicit company-wide toggle.

Both public applications and administrator-created companies enter Applied.
Creation records actor, time and reason in existing history, plus a canonical
initial event when the additive audit schema is available. The read version is
zero when there are no canonical events; no historical event is backfilled.

## Actions and authorization

### Administrative Activate partner

The ordinary workspace **Activate partner** control uses `POST lifecycle` with
`bypassRequirements: true`. This is distinct from evidence-based lifecycle
approval below: it records Active plus an explicit administrative exception.
An already-Active company without that exception requires an explicit
confirmation; Active status alone never implies that a bypass was granted.
Deactivation records Inactive and clears the exception without changing
membership, resources, assignments or commitments.

`server/platformAccessPolicy.ts` owns effective role selection and permission
evaluation. Middleware uses fresh request reads; capabilities and commands use
fresh transaction-bound reads with shared locks on the current user, assignments,
legacy compatibility flags, definitions and modules. An absent role preference
uses the same deterministic assigned-role selection as the middleware. An
explicit stale, revoked or unassigned selection is denied, never replaced.
Supported `legacy_admin` module policies and explicit legacy-superadmin
compatibility apply to administrative activation only; they do not introduce
document-waiver authority. Other lifecycle actions retain their capability and
defined-superadmin restrictions. No policy, grant or missing definition is
repaired by activation.

`GET lifecycle` returns server-derived `capabilities` with `canActivate`,
`canDeactivate` and a stable reason `code`. These explain UI availability, not
command authority. Every write rechecks authority and company relationship,
locks the existing lifecycle/participation identity, and compares both profile
timestamp and lifecycle version. Status, exception, status history, lifecycle
event (when installed) and activity audit commit together. Older targets without
the optional lifecycle table retain status history and activity audit; an
installed but unguarded lifecycle table is a technical setup failure, not a
reason to bypass guards.

`shared/companyOperationalAccess.ts` is the company-wide operating-tools
decision shared by company authorization, partner projections and the setup
hook. It requires Active and either completed profile evidence or a recorded
administrative exception. Active company relationships, active authorized
membership, security suspension and action permissions remain independent
server checks. Documents remain raw evidence, not approved by this decision.
Readiness reports incomplete/unavailable profile or company-document evidence
as **excepted by activation**, retaining the evidence state separately. Resource,
method and exact-job dimensions remain independent and can still be blocked,
unknown or technically unavailable. Sourcing/dispatch continues to inspect its
own required evidence; this decision never authorizes a job.

Stable rejection codes distinguish `PLATFORM_ROLE_DENIED`,
`ACTIVATION_IMPERSONATION_DENIED`, `ACTIVATION_SETUP_REQUIRED`,
`ACTIVATION_CONFLICT`, `INVALID_ACTIVATION_COMMAND` and
`CSRF_ORIGIN_REJECTED`. The production same-origin guard is unchanged in
authority and is tested through its actual middleware. Client recovery text is
Spanish/English authored text, not arbitrary response/database payloads.
Failed writes never show success or retry the command automatically.
Changing identity, selected role or company retires capability queries and
pending callbacks; successful writes invalidate company/readiness projections.

All commands require a nonblank reason and expected version:

| Action | From | To |
| --- | --- | --- |
| start_review | Applied | Under review |
| request_changes | Under review | Applied |
| activate | Under review | Active |
| deactivate / suspend | Active | Deactivated |
| reject / withdraw | Applied or Under review | Deactivated |
| reactivate | Deactivated | Active |

Rejection, withdrawal and suspension are reasoned events, never competing flags.
Reactivation rechecks current company profile, required company documents and
relationship restrictions; it does not require vehicles, staff or method opt-in.
Document compliance can be satisfied by actual approved current unexpired
evidence or an explicitly recorded superadmin waiver, shown separately.

Lifecycle writes require `capability:movers:lifecycle_manage` in an active,
assigned selected role definition, or a defined current superadmin wildcard.
The API also requires access to the companies module. No permission is seeded
by this change. Legacy document review / company module grants alone do not
authorize lifecycle actions or waivers. Impersonation denies both commands.
Waiver grant **and revoke** require a current non-impersonating superadmin with
the exact active definition and wildcard. Missing definitions fail closed,
including for legacy superadmin flags. Company approval evaluates company-document
requirements only. The reviewed onboarding extension supports individually scoped
company/vehicle/personnel waivers with explicit versioned policy and dates (see
`docs/partner-document-library.md`); vehicle/personnel waivers never satisfy a
company requirement. This supersedes the original company-only waiver command;
they do not waive vehicle/personnel requirements or approve a document.

Endpoints under `/api/admin/operations/partners/:id`:
`GET readiness`, `POST lifecycle`, `POST document-waivers`. Write payloads use
`expectedVersion`, `reason`, `action`; waiver grants also require `documentTypeId`,
`scope`, `targetId` and the current allowed `policyVersion`, with effective/expiry
dates. Historical unversioned exemptions do not establish current policy approval.
The old generic status editor returns a conflict instead of accepting an
unversioned status mutation. The downstream unified workspace owns the controls
and rendering; these are the authoritative commands and projections it consumes.

## Readiness

Separate dimensions: company approval, profile completion, company document
compliance, method participation, technical resource prerequisites, exact job fit.
Every dimension returns ready, blocked, unknown, or unavailable and stable reason
codes. No empty or failed resource read is interpreted as available capacity.
Missing waiver support means **no waiver**; compliant evidence still works.
No configured required company documents means an empty explicit requirement
set, not fabricated document approval.

An active company with zero vehicles or staff is valid, but not dispatchable.
Having active resources does not establish time coverage, resource compliance,
capacity or job suitability. Their presence leaves technical review unknown;
absence blocks it. Directory job fit is always unknown, so the
directory never claims dispatchability. Actual sourcing/dispatch retains its
existing full job/window/resource guards and selected commitment authority.
Participation eligibility is not a promise of dispatchability.

Commands and sourcing use the same per-company participation lock. Status,
company restrictions and participation rows are locked against legacy writers.
Fresh sourcing also rechecks company document compliance; waiver changes share
its company lock. Unavailable document support blocks new sourcing, not history.
Lifecycle authority rows are read and locked inside the command transaction,
not trusted from middleware. Conflicting versions lose with no partial event.
Deactivation and waiver changes never delete, release, cancel or rewrite bids,
accepted commitments, reservations, paid offers or operational services. Those
obligations remain for deliberate operational resolution.

## Target readiness checklist — no automatic mutation

1. Obtain target-specific schema approval. Inventory state counts, unknown
   statuses, conflicting company restrictions and actual history read-only.
   Review the compatibility mapping above with the owner; do not backfill.
2. Review `migrations/0069_mover_lifecycle.sql`. Apply only to an explicitly
   approved target in a separate release operation, never on server startup.
3. Verify both additive tables, indexes and append-only/projection guard
   functions/triggers. ORM schema export alone does not install SQL guards.
4. Verify account-scoped application creation can insert initial audit evidence;
   preserve launch read-only/outbound restrictions. Both new tables are explicitly
   classified as operational history in the clean-data launch inventory; ordinary
   runtime cleanup cannot delete their append-only evidence.
5. Review assigned role definitions and approve narrow lifecycle grants
   separately. Missing permissions must stay denied; no default Operations grant.
6. Run isolated transition, compatibility, authority, race and guard tests.
   Verify stale tabs, applicant onboarding, missing waiver schema and retained
   obligations. Exercise the new workspace through its downstream task.
7. Do not enable a release with the old status editor as its only action surface.
   No historical activation/deactivation or resource hold is part of this rollout.

## Existing production partner verification handoff

The immediate owner-specified target is the existing **U-Storage Go**, not a new
company or a third-party onboarding exercise. There is no company-name or ID
branch in the implementation. Do not deactivate the live company for testing.

This change includes no production publication, schema installation, role
repair, membership changes, outbound enabling or historical backfill.
Production record inspection in this task environment was refused because
production database access requires an authenticated user. Consequently the
exact live company ID and its current persisted exception are **not verified**.
The signed-in production UI has not been exercised by the agent.

Available production request logs corroborate the reported symptom on
2026-11-04 at 19:37 UTC: lifecycle GET 200, POST 403, then GET 200.
Those older logs do not contain the rejection body, so they do not identify
whether middleware, transactional authority or same-origin validation rejected
that individual request. The role-resolution/compatibility defects are
reproduced by isolated policy/API fixtures; the revised response reason codes
make any remaining published rejection distinguishable without exposing data.

After the owner-approved merge/release:

1. Open the published site directly in the administrator's own session (not
   impersonation). In **Movers**, open the existing U-Storage Go entry. Check its
   name and existing company URL/identity; if more than one matching entry is
   present, stop and resolve the identity without creating another company.
2. With an assigned Operations or supported Super Admin role, use **Activar
   partner**. If already Activo and the confirmation button is present, choose
   **Confirmar activación sin requisitos**. Do not resave a complete profile as
   a workaround.
3. Reload the entry. It must remain Active and no longer offer confirmation of
   an unrecorded exception. Readiness must explain any excepted profile/document
   evidence separately from resource/job-specific blocks.
4. In an existing authorized team member's session, reload Fleet and verify the
   permitted action is enabled without a profile save. Viewer/foreign-company
   accounts must not gain management actions. Do not create or dispatch a live
   resource/job merely to prove a control is enabled.
5. If rejected, retain the safe reason code/message and current company URL.
   Role denial calls for an assigned-role/access review; same-origin denial
   calls for opening the published site directly; setup failure calls for a
   separately approved technical review. No SQL or repeated blind retries are
   required of the owner.

Isolated API/browser passes prove the generic contract only. They are **not**
evidence that this exact production record is recovered. Production acceptance
remains open until the saved exception survives reload and intended team access
is checked in authorized signed-in published sessions.

### Isolated verification performed

The following completed together against disposable synthetic databases with
no restored/live data or real outbound services:

```sh
node scripts/run-isolated-tests.mjs \
  server/moverOperatingAccess.integration.test.ts \
  shared/moverLifecycle.test.ts \
  server/services/moverLifecycle.db.test.ts \
  server/moverSetup.browser.test.ts \
  server/moverWorkspace.browser.test.ts \
  server/moverQuality.browser.test.ts \
  server/partnerParticipationHealth.browser.test.ts
npm run check
```

All seven isolated files and the type/dropdown check passed. Separate
company-authorization and platform-admin regression files also passed.
Coverage includes unrelated companies, unset/explicit/revoked/custom/compatibility
roles, current superadmins, impersonation, field-valid unconfirmed profiles,
exception confirmation and reload, team/foreign-company restrictions,
missing guards, stale versions and concurrent writes, audit rollback and
actual production same-origin middleware. Rendered Chromium checks cover
English/Spanish desktop/mobile activation, retained state and actionable 403s;
the company setup browser checks use the actual administrative command and
company projections for the screenshot case. Quality and participation checks
protect neighboring editors from response-contract regressions.

The unauthenticated application preview loads the public site; it is not
signed-in preview administration evidence. Neither that screenshot nor isolated
provider fixtures establish a real published administrator or team session.
