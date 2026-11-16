# Service-first allocation contract

Operational functions (Conductor and Auxiliar de carga) are not access roles.
Only an explicit Operations decision for the same individual/company/function,
bound to current shared credential evidence, permits staffing. No legacy role,
waiver, empty catalogue or habitual vehicle supplies that decision.

Separate states:

1. Capabilities and optional habitual vehicle: company preferences, no reservation.
2. Function credential decision: reusable across services, no roster confirmation.
3. Vehicle selection: Operations validates exact owned units and job requirements.
   Direct sourcing records this selection without holds; acceptance and commercial
   authorization remain independent. Bidding/manual retain their existing sourcing
   terms and must obtain exact operational vehicle validation before readiness.
   Operations saves its quote selection separately from Commercial's terms command.
   Both bind exact company/unit IDs, window, job and current canonical unit evidence.
   Commercial uses the saved selection; it never approves the units on Operations'
   behalf, and Operations does not acquire commercial-management permission.
4. Provisional roster: explicitly saved rows by vehicle and function, no holds.
5. Confirmed roster: atomic validated individual links and reservations. Every person
   counts once; one driver per vehicle; service headcount and capacity still apply.
6. Final readiness: original Operations and CX approvals remain required.

Safe pre-departure personnel swaps may preserve only a previously valid Operations
decision after transactional checks of both rosters, unchanged vehicle/job evidence,
credentials, schedules, buffers, company and command authority. Retain original actor,
time and evidence and append a system revalidation. Absent/invalid decisions are not
revived. SQL resource invalidations stay enabled for all other commands.

Vehicle requests are nonbinding. A partner cannot release or replace a validated unit.
Operations replacement must validate ownership/capacity/schedule, replace reservations
atomically and invalidate readiness. No substitution path is added after departure.

## Rollout and owner verification (no SQL)

Do not publish or make real credential decisions during development. Review migration
`0084_service_first_allocation.sql` with the existing startup guard installation.
Publish schema export alone is insufficient; missing guards must block new commands,
not unrelated personnel, quote or company pages. Preview installs only on its verified
isolated dataset, with outbound paused. No historical approvals/rosters are backfilled.

After an approved republish, use separate real Operations and Mover manager sessions:

- Add one driver, one helper and one dual-function individual. Record availability.
  Save a shared habitual van and then remove one preference; no service changes.
- Operations selects exact units for direct allocation. Accept the Mover proposal
  separately. Verify selection did not reserve units before dispatch.
- Save a draft containing a pending individual; verify no staffing/departure authority.
- From that individual, inspect only shared evidence, review documents and approve
  each applicable function. Verify another service updates but stays unconfirmed.
- Confirm multi-vehicle rows; reject duplicates, missing drivers, foreign people,
  expired evidence and buffered overlaps without losing the prior roster.
- Complete initial Operations/CX readiness. Swap approved available people on the
  same units: retain original approval actor/time, show system recheck.
- Change an unrelated prerequisite or suspend a credential; verify the swap cannot
  restore invalid readiness. Departure must perform a fresh check.
- Request another unit as Mover; current reservations stay committed. Deny it as
  Operations, then test a deliberate validated replacement and readiness invalidation.
- Check a read-only member and an unrelated company cannot change staffing or open
  personnel/private files. Verify completed service and payment history is unchanged.

If a new screen reports “Allocation setup required”, leave staffing unconfirmed and
ask the release administrator to inspect the startup installation result. Do not
recreate people, edit historical bookings, waive documents or run owner SQL as a
workaround. The installer is atomic, retryable and stops if a previously installed
guard's function differs from the reviewed definition. It does not install missing
older commercial guards, enable launch flags or approve legacy personnel.

Validation: `npm run test:service-allocation` uses outbound-paused isolated synthetic
databases and rendered components; `npm run check` verifies shared application types.

Automated fixtures are synthetic evidence, not real Clerk sessions or production
approval. Record the real-session outcomes separately before declaring rollout verified.
