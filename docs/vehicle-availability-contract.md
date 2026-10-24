# Vehicle availability contract

## Safe scheduling semantics

All boundaries are half-open `[start,end)` UTC instants. Recurrence expands
company-local calendar dates through the existing IANA timezone tools, not
24-hour arithmetic. Nonexistent local boundaries fail explicitly. Daily blocks
start at 08:00; two blocks add 13:00; three use 08:00/11:30/15:00.
Closing time is required, editable, and later than the final start. Adjacent
available blocks may cover one longer service; a gap is never bridged.
Actual assignment duration, crew, canonical capacity and payment gates remain
authoritative. A block is not a promise that a service fits.

New and migrated vehicles have **no configured pattern**. Only explicit legacy
positive windows grant availability until a partner reviews and saves a pattern.
Normally unavailable grants nothing recurring; dated positive openings are
explicit opt-ins. Normally available grants only selected weekdays/blocks from
the explicitly chosen effective date. 17:00 is a UI suggestion, not a business
rule. One block is recommended for large vehicles without capacity thresholds.

Resolution: union recurring openings and explicit dated positives, subtract all
dated negatives, applicable company blackouts and tentative/confirmed vehicle
reservations, then clip to the requested bounded range. Inactive vehicles resolve
to empty. Positive entries cannot override a block, closure or reservation.
Removing an exception restores the underlying evidence, which may still contain
other blocks. Whole-day overrides explicitly mean local midnight to next midnight;
block overrides use that vehicle's configured boundaries.

Legacy company recurrence and positive company exceptions remain read-only
metadata, not authorization to expose fleet. Existing company blackouts now apply
to every vehicle. No bulk import/conversion or implicit rollout is performed.

## Concurrency, commitments and privacy

Proposal and scheduling writers acquire the same transaction-scoped company lock,
then sorted existing resource locks. Dispatch reads active/capacity evidence after
the company lock and resolves the complete requested duration inside its transaction.
Pattern saves and range changes require a revision; a stale preview cannot save.
Company changes are rejected through the shared permission middleware when the
editor supplies its company ID. Ownership and existing fleet/availability permissions
apply to all partner paths; admin compatibility mutations use the same guarded services.

Conservative protection: recurring changes and deactivation/canonical type changes
with any live future commitment are rejected. Window changes intersecting live
commitments and company closures covering them are also rejected, with assignment
IDs, times and statuses. Resolve these through existing Operations first; no
reservation is deleted or cancelled by availability edits. Deactivation retains
vehicle ID, document links and history. Cancellation/payment identities are unchanged.

Schedule events preserve before/after evidence (including edited/removed legacy
windows and company closure changes) by vehicle/revision. This is operational
history and excluded from setup-only launches. Vehicle documents remain solely in
the existing private/review library; a URL vehicle filter is navigation, not access.

## Release boundary

The additive migration is reviewed SQL, never run on startup or production by
this task. Existing fresh-launch/read-only and outbound controls remain intact.
Isolated test evidence uses synthetic identities and disposable PostgreSQL;
browser provider interception is not proof of a real signed-in Clerk session.

## Verification evidence

Disposable PostgreSQL checks passed: six interval/pattern/timezone cases,
persisted recurrence and override/conflict races (including concurrent deactivation),
idempotent additive migration preserving legacy evidence, real HTTP authorization
and calendar/search consistency, five existing dispatch cases and 36 existing
paid-service operations cases. Three staging-safety checks passed. Typecheck and
production build passed.

The rendered Chromium fixture loads the real stylesheet, exercises actual
selected-day styling, keyboard/dialog focus, pattern preview/save with stale-save
recovery, scope confirmation, edit/remove recovery, document deep links and
company reset, shared operations agenda, 402px mobile and 640 CSS-pixel desktop
zoom layout. These controlled API fixtures are complemented by real HTTP/database
checks, not presented as a real authenticated account verification.

The ordinary running preview started cleanly; its protected fleet URL showed
sign-in as expected. The real signed-in UI was not verified. The new migration
has only been applied in disposable tests; customer/production schema rollout
and outbound activation remain unperformed and require their established approval.
