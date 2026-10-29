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
