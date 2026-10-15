---
name: Database guard migrations
description: ORM schema generation does not reproduce database-enforced business guards or classify newly added history for clean launch.
---

Treat database functions and triggers as separately reviewed migration
deliverables; an ORM schema export or push is not proof the guards are installed.

**Why:** Isolated fixtures generate the ORM schema but omit PostgreSQL trigger
bodies. A test can pass through an unguarded fixture unless it explicitly installs
the guard migration. This is a tool boundary, not permission to auto-migrate
restored data or production.

**How to apply:** Install the reviewed migration explicitly inside disposable
guard-integration tests. Keep cutover and historical reconciliation separately
approved. When adding audit/idempotency/approval history, classify those tables
as excluded from clean-launch exports; the export inventory deliberately fails
closed on unclassified tables.

Treat cross-table evidence gates as continuous invariants, not only checks when
entering a stage.

**Why:** Checking payment only when entering Confirmed leaves later edits,
deletes or foreign-key relinking of its payment evidence able to invalidate the
stage. Paid cancellation also must not remove the original financial truth.

**How to apply:** Protect source evidence and parent relationships after a
milestone, including after cancellation; serialize source edits with stage
changes and test mutation attempts on already-confirmed records. Financial
corrections/refunds need distinct approved records, not overwriting verification.
