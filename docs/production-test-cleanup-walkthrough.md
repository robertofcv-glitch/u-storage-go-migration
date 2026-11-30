# Test-cleanup preparation and remaining production installation

**Main-release update, November 30:** the two merged features now have a combined
installation-only package. For a fresh cleanup plus scheduled-correction rollout,
follow [Closed-quote release](closed-quote-release.md). The preparation history
below describes the earlier cleanup-only package, not a production activation.

## Approved split: normal task merge, then live installation

On 2026-11-29 the owner approved completing this task as **release preparation**:
tested source, task-development prerequisites and a reviewed installation
package, ready for Replit's normal task review and **Apply changes to main
version** flow. The owner does not need to switch to the main Agent chat or
manually edit code.

Production schema readiness, exact-target installation approval, actual guard
installation and the signed-in superadmin preview remain unfinished live work.
Completing the preparation task does **not** claim that production cleanup is
enabled and does not authorize any record deletion.

## You do not need to edit code

The agent has already changed the source files in this task's copy, including
the startup safeguard. Do not manually paste another copy of that safeguard.
The installation-package generator and its tests are also already implemented.

Changing this task's files does not itself change the main application or
production database. Apply the reviewed task changes through the normal task
merge instead of pasting code into the main editor.

## Current status

The approved seven empty prerequisite tables have been created in this
task's **managed development target** (`heliumdb`, role `postgres`).
The preparation used only their existing ORM table definitions, two indexes
and the two declared service-confirmation foreign keys. It changed no business
records, role grants, payment guard bodies or production objects.
This preparation is not proof that a separate main-workspace development
database has the same tables. Verify the actual main target after merge.

The production database is this project's **Production** environment for
`https://u-storage-go.com.mx`, reported as `neondb` / `neondb_owner`.
Do not identify it from the database name alone: use this project's database
environment switcher. A development preview is not the published app.

Production still lacks the five cleanup prerequisite tables and two personnel
supporting tables. The guard package intentionally cannot create those tables.
The owner or a trusted collaborator may perform the eventual console step.
No one is authorized to delete a record as part of this setup.

## 1. Main-source and schema-release prerequisite

This work is in a task fork. **Do not publish the task fork.**
The main application needs both:

- The reviewed source change in `server/services/serviceAllocationInstall.ts`
  that refuses to replay the wider allocation installer over a cleanup-owned
  contract.
- The normal managed schema release, which carries the seven already-prepared
  development tables and preserves existing production tables/history.

This is a real prerequisite, not an optional extra release. Without the source
change, the existing startup routine could install the wider staffing guards
or replace the cleanup receipt binding after a restart. Without the table
release, the console package fails before changing anything.

After the normal task merge, an approved main-source/schema release is the
supported sequence for carrying structural changes to production.
Do not use data overwrite, approve unrelated renames/drops, point a migration
runner at production or replay historical migration files.

Before the console step, the agent must verify the actual main-development and
production structures and the released startup safeguard. Resolve any remaining
main-development parity through a separately scoped development-only
preparation, not through production DDL. The owner does not need to run
inspection queries or move the conversation to the main Agent chat.

## 2. Review the exact production guard package

The package is generated from the same reviewed definitions and
`0090_production_test_cleanup.sql` used by the tested installer.
It restores only six guard functions and six named trigger bindings, then
installs the cleanup contract. It does not create tables, install allocation
scope guards, alter role grants, install historical-payment/API-recovery
behavior, call a provider or delete an opportunity.

It checks:

- Database name and database role, plus the reviewed receipt predecessor.
- Retained-history and current-role readiness.
- Structural prerequisites and exact guard predecessors/bindings.
- Partial or drifted cleanup installations.
- Final cleanup/history/current-role readiness before committing.

Both prerequisite restoration and cleanup installation are inside one atomic
`DO` statement. Any exception rolls them all back. The file sets bounded
session timeouts before that statement and resets them afterward; running
only an isolated final success statement is not an option.

The package is **not approved for production execution merely because it was
generated**. The owner must approve this exact target/package after step 1.
The optional future staffing rollout remains outside this approval.

Generated package SHA-256:
`aa55c45569940ce9f43d68ae3d4b34201a3e84b815b9b94cf93aea407269fa73`.
Regenerating after source changes requires rechecking the package and its hash.

## 3. One guided console step, after approval

1. In this project's Database tool, select **Production**.
2. Open **My Data**, then the **SQL console**.
3. Turn on **Enable Editing**.
4. Open the prepared file
   `generated-artifacts/test-cleanup/install-guards.sql` in the workspace Files.
5. Copy its **entire** contents into a new SQL console editor. Run the whole
   package, not a selected fragment.
6. If there is an error, stop and return the error message. Do not remove its
   checks, rerun old migrations or disable a trigger.
7. After a successful run, turn **Enable Editing** off again.
8. Tell the agent the run finished. The agent independently verifies production
   catalogs; a success notice alone is not proof of installation.

No credentials or connection strings need to be copied or shared.

## 4. Verify the preview without deleting anything

After live readiness passes, separately select and approve one known test
quote for the preview check. Sign in as an active **superadmin**, not an
impersonated account. Open its permanent cleanup dialog and choose
**Eliminar prueba de producción**.

The preview should either offer the exact-target confirmation or identify
real financial/provider/service evidence that correctly blocks removal.
Do **not** press **Eliminar prueba** during setup verification.

A real deletion remains a separate exact-target action with its own reason,
attestations and typed confirmation. A real or refunded provider transaction
must never be used as disposable test evidence.

## Reproducing the generated file

This command only creates a local SQL text file; it does not connect to a
database. The generated file is ignored by Git and deployment. The generator
and its isolated integration tests are retained as source.

```sh
node --import tsx --input-type=module -e \
  'import {mkdir,writeFile} from "node:fs/promises"; import {createTestCleanupConsolePackage} from "./server/adminDeletion/testCleanupConsolePackage.ts"; await mkdir("generated-artifacts/test-cleanup",{recursive:true}); await writeFile("generated-artifacts/test-cleanup/install-guards.sql",await createTestCleanupConsolePackage());'
```

After synchronizing with the latest main source, the complete scoped
`npm run test:production-test-cleanup` passed: **13 files / 219 reported tests**.
Typecheck and the whitespace check also passed. The stale finance fixture was
aligned with the existing preparation commands and subsection-completion SQL
guard; no production financial or staffing rules were weakened.

The passing suite includes the **40-test** console/prerequisite/cleanup
rehearsal, rollback, drift refusal and restart protection. It is not evidence
that production was installed or that a signed-in production preview was seen.
