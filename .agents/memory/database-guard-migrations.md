---
name: Database guard migrations
description: ORM schema generation does not reproduce database-enforced business guards or classify newly added history for clean launch.
---

Keep pre-guard compatibility fixtures separate from current guard-backed command
fixtures; do not weaken installed protections to retain an old fixture's shortcuts.

**Why:** Installing current sourcing guards changes which synthetic cohort toggles
are legal. Mixing old compatibility shortcuts with new guarded flows can produce
test-order failures even when both intended contracts are valid.

**How to apply:** Exercise legacy reads without fabricating current authority, and
exercise new writes with the reviewed guards and genuine resource evidence.

Schema installation and feature activation are separate approvals. Retained
schema compatibility must move toward the latest reviewed destination, not
standardize the application on an older model or fabricate missing evidence.

**Why:** The user explicitly required historical quote viewing to recover
without installing or activating sourcing/commercial features just for reads,
while preserving recently merged metadata and business protections.

**How to apply:** Inspect the named target read-only, preserve installed optional
metadata field by field, and distinguish tested code compatibility from actual
schema reconciliation and real authorized published recovery.

Evaluate readiness-gate transitions before approving even additive read recovery.
Adding columns can make an unrelated feature's old column-only gate pass while
its identity guards remain absent.

**Why:** Fleet/personnel full-row reads need account metadata but do not authorize
team linking. Installing optional team-linkage prerequisites solely for reads
would conflate structural recovery with separately reviewed identity operations.

**How to apply:** Keep read dependencies separate from optional write/linkage
dependencies. Rehearse that unapproved feature gates remain unavailable after
the selected additions; re-evaluate the exact gate state on each actual target.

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

Publication of a table is also not proof that its custom functions and triggers
reached production.

Replit's supported Publish diff does not copy functions, procedures or triggers;
those require a separately approved manual production SQL-console installation.

**Why:** The discard-history table appeared in production while none of its
required guards did, even though the managed development database had them.
The feature consequently remained blocked for superadmins after publication.
The owner also confirmed that restoring missing commercial guard objects through
the production SQL console recovered actual Nueva → En revisión changes without
republishing. Do not substitute another unchanged publish for this object repair.

**How to apply:** Verify production catalogs independently after Publish. Do not
recommend an unchanged republish as a proven solution to missing custom SQL
objects. Preserve the readiness gate. Official documentation supports a separately
approved manual production SQL-console installation of missing custom objects.
Keep that distinct from table/column migrations, which remain Publish-owned.
Use the reviewed final definitions and dependency order; do not add production
connection runners or deployment DDL. Exception (owner-approved): startup
installers for the quote-history safeguard and the current-role guard chain —
see startup-guard-install.md. Any new startup install needs its own owner approval. Schema-generated fixtures
do not substitute for a persisted, authorized stage change on the actual target.

A manual SQL console success result must calculate actual postconditions, not
return an unconditional success label.

**Why:** A console displayed the expected label while independent production
inspection still reported missing safeguards. A final status SELECT can run
independently of the preceding repair, so its text alone proves nothing.

**How to apply:** Keep installation and its commit-blocking checks inside one
atomic statement, without a separate trailing status SELECT that the console
can execute on its own. Verify catalogs independently afterward. If the primary
console and a replica inspection disagree, distinguish target identity and
replication visibility before declaring either success or failure.

Compare the workspace development database, isolated launch-preview database,
task-agent development database, and production separately before approving
publishing schema changes.

**Why:** The preview can have the expected tables while the workspace development
database lacks tables that still exist in production and remain required by the
code. Publishing can then propose unrelated tables as rename candidates or
offer to delete required production tables. Preparing tables in a task's
development target does not establish parity in the main target after merge.

**How to apply:** Inspect actual schemas read-only, not just ORM declarations or
the working preview. Require an additive diff preserving existing data; never
resolve a missing-table mismatch by renaming an unrelated table. Check the actual
Publish diff after development preparation; do not replay historical guard
migrations merely to supply missing table structures.

Verify authentication schema prerequisites against production read-only before
publishing changes that expand account-readiness checks.

**Why:** A new staff-policy table existed in schema-generated fixtures and the
local launch database but not production. The global readiness gate consequently
blocked all signed-in accounts, despite working Clerk credentials. Publishing
application code alone did not install the prerequisite migration.

**How to apply:** Coordinate the reviewed additive migration with the release;
do not weaken the readiness gate or replace provider keys to mask missing
schema. Preserve the original one-time staff cohort on retries, and restart
production after a repair when readiness was captured at startup.

Preserve database-generated immutable timestamps without round-tripping them
through JavaScript, and use transaction time for an authorization checked against
the database transaction clock.

**Why:** PostgreSQL retains sub-millisecond precision that JavaScript Dates lose.
Also, a transaction's `now()` predates later application-clock timestamps, so an
authorization created moments later can incorrectly appear future-dated.

**How to apply:** Do not rewrite an already-established milestone when updating
adjacent fields; create and validate same-transaction authorizations using the
same database clock.

Treat cross-table evidence gates as continuous invariants, not only checks when
entering a stage.

**Why:** Checking payment only when entering Confirmed leaves later edits,
deletes or foreign-key relinking of its payment evidence able to invalidate the
stage. Paid cancellation also must not remove the original financial truth.

**How to apply:** Protect source evidence and parent relationships after a
milestone, including after cancellation; serialize source edits with stage
changes and test mutation attempts on already-confirmed records. Financial
corrections/refunds need distinct approved records, not overwriting verification.

Keep provider webhook authority distinct from human finance approval when
extending the quote ledger.

**Why:** The quote contract originally permits verification only by an active
human finance authority. A provider settlement must not impersonate the link
creator as that authority, and manual reconciliation must not become a way to
declare a provider payment successful.

**How to apply:** Retain attribution separately from verification authority.
Require durable authenticated provider evidence plus matching local financial
identity for provider projections, while preserving the existing human branch.
Provider refunds must reserve the same quote-policy budget as manual refunds.

Check retained-history references as well as guards when an independently
declared ORM table may already exist.

**Why:** Independent ORM history declarations can omit foreign keys to avoid
schema import cycles. `CREATE TABLE IF NOT EXISTS` then leaves that table without
the references in the reviewed SQL; successful migration execution alone does
not prove complete readiness.

**How to apply:** Inspect catalog keys/references and validate missing constraints
through an explicitly approved additive migration. Never delete orphaned
history or relax readiness merely to make activation succeed.

Compose feature-local correction exceptions with neighboring readiness contracts,
not only the trigger's runtime behavior. Avoid modifying a globally shared
append-only history function when the affected dependent rows must be empty.

**Why:** Independent deletion and lifecycle features pin shared function bodies.
A behavior-preserving exception can still disable ordinary actions at their
readiness gates. Replacing those gates with name-only checks would weaken safety.

**How to apply:** Keep globally retained history guards unchanged; when a reviewed
exception must alter a separately pinned function, re-pin only the exact audited
before/after definitions atomically and prove both features remain ready in the
same guarded database. Unknown predecessor drift must stop installation.

Installation fingerprints are not proof that the guarded business report can
execute against the deployed schema.

**Why:** A cleanup installation passed its exact function/trigger contracts but
its report still failed on a missing auxiliary approval store. PostgreSQL plans
nested relation references even when the outer target has no matching rows.
Full-schema fixtures concealed that missing deployed dependency.

**How to apply:** Verify report dependencies as well as installation contracts.
Where authorized, exercise the read-only report for the affected target (or a
schema-only replica with synthetic records) before declaring the live action
ready. Do not infer missing approval/financial stores are empty or bypass them.
