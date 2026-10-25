# Operational personnel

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

Service-specific explicit personnel choices take precedence over temporary
allocation, then regular allocation. Automatic resolution must cover the entire
occupied service interval. A change partway through a job is a conflict requiring
explicit service-level resolution, not a full-window staffing guarantee. An
unallocated individual remains selectable manually. Reusing a person across two
selected units is a conflict, not extra headcount.

### Reservation lifecycle

The dispatch assignment's authoritative `startsAt`/`endsAt` are the occupied
interval for both vehicles and people. Existing scheduling buffers already
included in that interval are not added again. Short jobs reserve their actual
hours; overnight/multi-day intervals are clipped into every affected local day.

Proposal validates and reserves the resolved roster and units in one transaction.
Required headcount is authoritative server-side; explicit empty personnel is
allowed only when the established workflow's required count allows it, and is
always displayed as pending staffing. No automatic unrelated substitutes are
selected. Existing response, rejection, cancellation and release paths operate
on the same tentative/confirmed/released reservation tables.

Schedule/deactivation writes serialize on the same company lock as proposal
validation and reject edits that invalidate existing live work, returning the
affected commitments. Allocation writes return affected future person/unit
commitments but never change a booked roster.

Deliberate roster replacement/rescheduling locks quote, company, sorted people,
then sorted vehicles. It validates the complete new window and roster before
releasing old holds and inserting replacements. Failures roll back everything.
Released reservations and replacement events retain actor/time/reason evidence.
An exact retry with the original expected timestamp and payload returns the
same result; a different stale replacement conflicts. Later replacements ignore
historical released holds rather than treating history as current occupation.

Paid commercial confirmation and immutable original handoff evidence remain
unchanged when current staffing is pending or dispatch fails. Payment promotion
revalidates the frozen roster against effective personnel availability. Document
or license expiry is informational and never an automatic dispatch block.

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
