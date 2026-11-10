# Quote review and Mover repair: merge and live-site steps

The shareable [operator handoff](connected-mover-operator-handoff.md) contains the
exact seven-protection manifest, reviewed source digests, approval requirements,
rollout order, stop conditions and completion receipt. It is not installation
approval or an executable production migration.

## What is ready to merge

The owner requested merging the verified development portion before finishing
production recovery. This handoff narrows the merge deliverable; it does **not**
declare the original live-site recovery complete.

- The approved managed development database repair is already committed.
- The merge carries the bounded synthetic rehearsal, its disposable-only
  statement selector, and the target/preservation evidence in
  [connected-mover-release.md](connected-mover-release.md).
- It does not install anything into production. The schema declarations were
  already present; merging those declarations alone was not the missing step.
- Post-merge setup remains unchanged and does not replay database migrations.
- The open preview uses a separate rehearsal database. Its appearance is not
  proof that the published database has been repaired.

## What the owner needs to do

1. **Merge the reviewed task into the main app.** Use the task's merge action
   once completion review allows it. Do not publish from the task fork.
2. **Resolve the production installation prerequisite.** An authorized database
   owner/operator needs a supported production installation channel for the
   seven reviewed custom guard functions and their triggers. Replit documents
   the production SQL console as the manual channel. The agent's production
   query tool is read-only; this handoff does not provide a way around it.
   The owner is **not** being asked to write or run queries. If no operator
   channel is available, keep the live repair blocked rather than assuming
   another republish will install these objects.
3. **Review the main app's proposed Publish database changes before any rollout.**
   Publish compares managed development with managed production. The repair
   should contribute only the documented additive columns, two tables,
   indexes/constraints and numbering sequence. Any additional changes need their
   own review; do not approve them merely because they appear in the same diff.
   Do not choose a development-data overwrite, accept an unexplained rename,
   or approve a drop/replacement of retained objects. The agent/operator should
   inspect unexpected changes; the owner need not interpret SQL.
4. **Coordinate structural rollout and guard installation.** These are separate
   authorized operations, not an automatic merge/startup/build action. Tables
   and columns must exist before their dependent guards can be installed.
   Arrange the operator and recovery plan before the structural rollout, then
   verify the guards on the actual published target. Do not test real saves,
   allocations, offers, payments or bookings during a partially prepared state.
5. **Verify the published site, not the preview.** After both operations are
   confirmed, use existing authorized accounts for the read-only checks below.
   The agent should independently recheck the production catalog and retained
   counts/digests. A successful build alone is not acceptance.

## Read-only checks after the coordinated release

- Admin: open an existing quote in **En revisión**. Existing details, offers
  and commitments should load without the missing-service-number setup warning.
  Do not prepare/send an offer or request/confirm payment as a test.
- Mover: open **Personal operativo**, **Disponibilidad** and
  **Asignación a unidades** with an existing authorized company membership.
  The correct company's resources and schedules should load without a database
  setup error. Do not create people, edit hours or save allocations to test.
- Services: open existing work if available, and compare its quote/service
  relationship. Historical unnumbered services must remain unnumbered.
- If a warning remains, record the section and support reference only, without
  customer details. The agent should investigate it; do not keep resaving,
  recreating resources or repeating Publish in an attempt to clear it.

## Current limits

No production publication, guard installation or real signed-in acceptance was
performed in this task. Those are the remaining production-recovery work, not
evidence that the development preparation failed.

Official reference:
[How Publish updates your production database](https://docs.replit.com/features/data-and-storage/publish-database-changes).
Publish does not copy custom SQL functions/triggers. No production migration
script or startup/deploy repair workaround is included.
