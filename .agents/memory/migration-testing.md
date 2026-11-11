---
name: Safe migration testing
description: Why the imported site's development setup must stay isolated from live operations.
---

(Superseded 2026-11-06: outgoing services went live; migration mode is off in deployed config — see outbound-go-live.md. The isolation rules below still apply to preview and tests.)

Keep the destination in safe migration-testing mode until a coordinated production cutover is explicitly approved. Restoring a snapshot and starting Preview does not authorize reconnecting outbound services or moving the live domain.

**Why:** The original site can continue receiving records after the export, and restored configuration can contain live service credentials. Running both sites' workers or outbound services can duplicate messages and processing.

**How to apply:** Preserve the original site and require clean-launch role/service checks before cutover. Historical customer synchronization is superseded by the fresh-launch policy. Follow the fresh-launch runbook rather than treating the restored snapshot as intended production data.

The original production backup is staged in destination development, but the current launch policy is a separate catalog/configuration-only dataset. Do not copy historical customer rows wholesale at first publish or point development at the original live database.

**Why:** The user changed the launch scope to fresh accounts and no historical quotes or partner operations; see fresh-launch-policy.md. The restored dataset remains a protected source, not the intended launch contents.

**How to apply:** Verify preserved setup in a separate clean dataset before production initialization. Later publishes are not continuous data synchronization; never overwrite a production database that has received new records without reviewing and explicitly approving the data-loss risk.

(Superseded in part: the general pool now saves normally — see live-saving-policy.md.)
Verify existing-platform account workflows in existing-platform mode, not only with fresh-launch fixtures.

**Why:** A fresh-launch transport fixture hid a durable-email write through the
read-only general pool, so approved account invitation sends could not complete
in the existing-platform deployment.

**How to apply:** Exercise the real persistence/transport chain with an injected
provider and read-only general connections. Scope approved account-operation
writes narrowly; never relax outbound safeguards to make tests pass.

Prefer an isolated test database for database-writing integration tests; the restored dataset must never be copied wholesale at first Publish.

**Why:** Temporary test records may be cleaned up while audit records, sessions, telemetry, and advanced sequences remain. Those changes can be unintentionally included in the initial production copy.

**How to apply:** Inspect tests for database writes before running them. Use isolation or transaction rollback where supported, and compare retained clean setup against its approved fingerprints before initialization.

For preparation regressions, model an already-prepared preview with an omitted
prerequisite, then reconnect and prepare again while preserving existing records.
Fresh ORM exports alone are insufficient evidence of restart readiness.

**Why:** The exported test schema contained the commercial-contact table while
the running isolated preview did not, hiding a real contact-save setup failure.

**How to apply:** Exercise the explicitly marker-verified local preparation path,
including wrong-target refusal and preserved values, instead of making startup
perform general schema synchronization.

Use a fresh local PostgreSQL cluster with separate databases for independently run test files rather than schema-only isolation or cleanup inside the staged customer database.

**Why:** Application services manage their own pooled connections and shared sequences; quote eligibility tests also mutate singleton settings and catalog entries. Row cleanup alone does not undo these side effects, and schema-only isolation can miss explicitly scoped objects.

**How to apply:** Keep synthetic fixture setup separate from application seeding and backup restoration. Treat missing role definitions as an explicit fixture scenario, not proof of a production role-policy defect.

Treat provider attachment and synthetic transport success as preparation, not approval to release copied queues or enable live services.

**Why:** Restored dry-run rows may become deliverable as soon as credentials arrive, and the original site may already have delivered the same intent. A passing fixture cannot settle that history.

**How to apply:** Require provider-specific owner approval and reconciliation of ambiguous/restored operations before coordinated activation; keep the original site's delivery ownership separate.

For signed-in launch evidence, use disposable fresh identities and real app
authorization/database-backed business decisions. With managed Clerk, keep
provider mocks explicitly separate from actual inbox verification and recovery.

**Why:** Legacy password login is no longer an accepted launch path. A rendered protected page alone does not prove session persistence,
ownership checks or commercial transitions. Restored accounts must not become
test fixtures just to obtain stronger evidence.

**How to apply:** Keep fixture identities disposable and outbound calls blocked;
label controlled-provider results separately from published-origin and real
Clerk verification. No temporary test-auth bypass belongs in application code.

Treat task-environment publishing configuration and compiled synthetic startup
as preparation, not proof that the main project's configuration is reconciled
or its production data is approved for copying.

**Why:** A task clone can have different settings, credentials and publication
state from the main project. Starting current-schema synthetic fixtures cannot
settle differences in restored customer data.

**How to apply:** Reconcile main-project settings after merge (migration mode is now off in deployed config), and require separate approval for publication, data copying, outbound
activation and domain cutover. Migration mode blocks delivery, not all writes
or public access; protected staging also needs an approved access policy.

Historical: account/company creation was exercised with the general pool
explicitly read-only (still valid as a scoped-writer robustness check).

**Why:** Administrative Mover creation passed synthetic tests but failed in
production at its owner-row lock because test mode omitted the launch pool's
read-only restriction. Self-service and administrative creation must honor the
same scoped provisioning boundary.

**How to apply:** Verify the authorized operation succeeds through its scoped
writer and a new owner's membership enables Socio without a prior role. Do not
change production data to make the test pass.
