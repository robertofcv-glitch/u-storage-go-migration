# Operational personnel

The current staffing authority is [Service-first allocation](service-first-allocation.md).
Historical categorical roles and regular/temporary planning remain retained evidence,
not approved capabilities or automatic service staffing.

## Contracts

`/mover/dashboard/drivers` keeps the existing resource identity and URL. Query
parameters `tab=personal|availability|allocations` and `crewId` select its
workspace. A person is not an account, invitation or staff-role assignment.
Existing records default to `legacy_team`: their identities, links, windows and
reservations survive, but automatic staffing cannot count them as individuals.
Explicit profile review confirms that a record represents exactly one person;
the application never splits a team or infers its headcount.

Profiles are restricted to fleet managers. Company readers receive only stable
identity, name, operational role, activity and identity-review status. Schedulers
can manage weekly hours without reading contact/license/operational-note fields.
Personnel documents require company-management permission. Operations calendars,
dispatch projections and administrative compatibility file routes do not grant
access to private-safekeeping files or personal contacts.

### Availability and allocation

Unknown hours are not free hours. Explicit positive windows and company-local
weekly hours form available intervals; leave, negative exceptions, company
blackouts, inactivity and existing live reservations subtract from those
intervals. Removed exceptions remain restorable. Whole-day ranges end at the
next local midnight after the inclusive final date, not 23:59 UTC.

Regular allocation has an effective start and optional end. A person's regular
allocations cannot overlap. Temporary allocation requires both boundaries and
supersedes that person's regular placement without deleting it. Explicit cover
can name another person with a same-role, same-unit regular allocation covering
the entire temporary interval. Two concurrent covers cannot replace the same
person. Allocation alone never occupies a person or overrides leave.

Habitual vehicles are optional suggestions; several people may share one. Existing
regular/temporary allocations remain planning/history only. Neither supplies a
missing explicit service roster. Confirm rows by stable individual, selected vehicle
and approved function. Unallocated people remain selectable. One individual counts
once, including when approved for both Conductor and Auxiliar de carga.

### Reservation lifecycle

Stored reservations retain the agreed service `startsAt`/`endsAt`. Availability
checks expand both candidates and existing reservations by the company's explicit
travel/turnaround buffers. Unknown buffers/hours do not promise availability.
Overnight/multi-day intervals are evaluated in the company's operational timezone.

Operations vehicle selection for direct sourcing creates no holds. Dispatch proposal
reserves exact validated vehicles and starts with staffing pending. Saving a draft
creates no personnel reservations. Explicit confirmation validates actual functions,
distinct headcount, driver coverage, shared credentials and buffered availability
before committing links/reservations atomically. Existing acceptance, rejection,
cancellation and release paths retain their authority and reservation tables.

Schedule/deactivation writes serialize on the same company lock as proposal
validation and reject edits that invalidate existing live work, returning the
affected commitments. Allocation writes return affected future person/unit
commitments but never change a booked roster.

Roster confirmation/replacement locks credential catalogue, quote, participation,
company, sorted people and sorted vehicles. It validates before releasing old holds.
Failures roll back everything. Allocation versions and retained exact-command receipts
guard concurrent/stale changes. The old person-ID-only replacement route fails clearly;
it cannot drop vehicle/function evidence or infer it from a profile.

Paid commercial confirmation and immutable original handoff evidence remain
unchanged when current staffing is pending or dispatch fails. Payment promotion
revalidates current explicit staffing and shared credential validity. Missing/rejected,
suspended, changed or expired applicable evidence blocks readiness/departure without
undoing payment. Original Operations approval may survive only an otherwise-safe,
pre-departure approved-person swap; the system appends recheck evidence without
impersonating an approver. Vehicle substitutions still require Operations.

## Documents and migration

Migration `0060_operational_personnel.sql` is additive and retryable. Apply after
`0027_partner_document_library.sql`; the latter's old target guard does not know
personnel targets. The personnel migration extends that guard without removing
immutable file/version/ownership checks, and explicitly installs allocation and
availability guards even when the tables came from an ORM schema export.

Personnel document targets use the existing stable crew ID, storage, signed/
protected download routes, version history and private-versus-review choices.
Optional editable identification, driving-license and training-certificate
catalogue examples are opt-in, not legal requirements.

Clean launch retains only reusable document catalogue definitions. Personnel
profiles/windows, allocations, audit events, uploaded documents, assignment
links and booking history are operational/identity data and are excluded.
The prepared-preview startup applies the migration only after verifying its
isolated loopback database marker. Source/production mutation, publication and
outbound activation are not part of this work.

## Verification and limits

Synthetic isolated tests cover pre-migration identity/window preservation,
retryable SQL guards, unknown and explicit schedules, local-time/overnight
intervals, temporary cover/restoration, manual precedence, partial-window
conflicts, duplicate personnel, leave/deactivation conflicts, future-roster
preservation, replacement rollback/replay, reservation release, dispatch races,
cross-company denial and private-document/file/history denial.

Rendered browser fixtures mount the real personnel, documents, dispatch and
agenda components with controlled synthetic company/API data. Browser evidence
includes reaching, previewing and proposing a second partner's local-morning
unit when that unit is unavailable during the first fleet partner's morning.
Availability discovery searches each operating timezone before partner
selection, grouping equal timezones instead of applying the first partner's
clock to everyone. Browser evidence
is not evidence of an actual Clerk session or production rollout. Real owner,
fleet-manager, scheduler and viewer sessions remain release verification after
an approved rollout; no authentication bypass is shipped.
