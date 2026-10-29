# Operations personnel and fleet management

## Scope and authority

Operations uses the existing Mover ID, personnel, vehicle, allocation, document
and dispatch records. The generalized company ID is not a replacement resource
owner. No additional resource store, identity matching, calendar or upload flow
is introduced.

Company-module access permits inspection. Resource commands additionally require
the existing `canManageMovers` action grant or the current superadmin wildcard,
and reject impersonation. This is not a membership-management grant: invitations,
account linking and access changes remain in the existing owner-only workflow.
Operational driver/helper functions do not create access profiles.

Operations can create individual personnel and vehicles, update their operational
facts and active condition, and inspect qualifications, canonical truck
specifications, resource-specific document requirements, assignments and retained
allocation relationships. Existing booked-work checks still reject unsafe
deactivation/type changes. Legacy/shared and retired personnel identities are
read-only in Operations; records are not reassigned or deleted to recycle history.

Edits carry the original `updatedAt` token. Shared personnel/vehicle services
compare it while holding their existing company/resource locks and advance the
token monotonically. The self-service profile editors send the same tokens;
older callers without a token retain their existing contract. Availability keeps
its independently versioned scheduling contract.

The URL retains section, selected personnel/vehicle and create/edit mode. Reload
restores mode and saved values, not unsaved personal data from browser storage.
Failed saves retain the current in-memory draft. Scope changes retire old
queries and forms; stale responses cannot navigate the new workspace.

## Target prerequisites and boundaries

The merged vehicle-creation repair is consumed, not repeated. See
[vehicle recovery evidence](fleet-vehicle-recovery.md) and
[fleet compatibility](fleet-database-compatibility.md). Their independently
identified managed development, loopback preview and production findings must
not be conflated. This work did **not** query or change actual target schemas,
install prerequisites, approve companies, enable general writes, grant access,
approve/upload real documents or publish.

Full authored resource reads keep their existing feature-specific readiness
checks, even for empty companies. Personnel commands additionally retain the
team-schema gate and check personnel history columns and enabled ownership,
identity and history guards. Vehicle commands require the existing history
structure. These are availability gates, not a production installation audit or
permission to install guards automatically. The existing read-only connection
restriction remains explicit.

Document and history context checks are independent of the basic resource list.
Missing document setup is reported as unavailable, not as zero missing
requirements. Missing history/allocation setup is not reported as no jobs.
Document requirements are drawn from the active, required resource-specific
catalogue and existing current versions; expired evidence is not approved
evidence. No waiver or resource dispatchability is inferred from company approval.
Personnel history does not expose private quote payloads or allocation reasons.
Document links carry the exact resource into the existing shared review queue.

## Synthetic verification

- `server/operationsResources.integration.test.ts`: existing shared records,
  CRUD/deactivation through profile edits, action/module separation,
  impersonation denial, foreign-resource denial, original-token conflicts,
  immutable identity fields, reviewed legacy boundaries, account labels,
  resource documents/jobs/allocations, permission revocation, unavailable
  columns/tables and disabled identity guards.
- `server/moverWorkspace.browser.test.ts`: actual resource forms in ES/EN at
  1280px and 390px; URL/reload state, persistence, retryable failures, retained
  drafts, scoped document links, permission changes and responsive geometry.
- Existing personnel, vehicle availability, partner access, vehicle creation and
  document suites retain independent identity, scheduling and upload boundaries.

Synthetic fixtures are not real-session evidence. The preview screenshot is
unauthenticated and cannot verify the protected Operations UI. No signed-in
production UI was verified.
