# Closed-quote cleanup and mistaken-closure correction

## Retained-file fingerprint repair — current follow-up

After publication, all five previously missing prerequisite tables were present.
The correction contract, current-role policy, retained history and original
payment policy passed. Cleanup readiness did not: dossier startup had added the
retention-only `dossier_binary_objects` relationship, changing the registry
fingerprint without updating its pinned readiness contract. Comparing definitions
proved that this one retained relationship was the only registry difference.

The separately approved, text-only generator is:

```sh
node --import tsx scripts/prepare-cleanup-retention-repair.mjs
```

It creates `generated-artifacts/cleanup-retention-repair/repair-retention.sql`
and Spanish operator instructions. It does not connect to any database.
The original `install-guards.sql` must not be rerun.

The new package pins both the exact observed production contract definition and
the exact retained-inventory registry. It changes only one expected fingerprint
inside `quote_test_cleanup_ready()`. It verifies the correction and current-role
contracts, then verifies the whole cleanup contract after the change, atomically
rolling back on any other failure. Unknown definitions, disabled triggers,
missing retained inventory and different targets are refused. Repeating the
package verifies the same repaired state without reinstalling guards.

This function change is **not** applied by Publish. The authorized operator must
run the complete new package in this project's Production SQL console, then ask
the agent to independently verify readiness. No republish is required to repair
the currently observed production state. The source cleanup installer now
includes this retained relationship before computing its fingerprint, so future
new installations and dossier restarts agree.

No production installation or per-record deletion is performed by preparing or
testing this package. Ordinary deletion remains unchanged: even a `quote.lost`
event is protected by that mode. Production-test deletion requires a genuine test,
the actual active Superadmin, an independent no-real-money review, a reason and
the exact confirmation. A lost status alone never authorizes permanent deletion.

Validation: 41 focused tests passed across the combined installer/repair, actual
cleanup and console-installation suites, including removing a synthetic lost test
with a `quote.lost` event while retaining its binary inventory. Wrong targets,
unknown registry/readiness definitions, missing retained storage and disabled
bindings were rejected; repeated repair and dossier startup preserved readiness.
Typecheck and the platform-dropdown audit passed. Read-only evaluation against the
current production catalog confirmed that the exact one-fingerprint change makes
the whole existing readiness expression pass; the production function itself
remains unchanged. The generated SQL is 4,303 bytes, SHA-256
`10fd3a3f3c6f82052bdba12bd87907dab2bdbb5d9d2fb159063122ae42395600`.
The public preview still renders after restart; its pre-existing isolated-target
role/correction drift remains fail-closed and was not repaired or used as
production evidence. Signed-in production confirmation remains unverified.

## Follow-up: missing CRM approval storage

An independent live preview reproduced a `TEST_CLEANUP_SCHEMA_MISSING` result
after the guard installation. The report unconditionally plans a query against
`crm_release_approvals`, even when the selected quote has no CRM outbox records.
The table was declared in the managed schema but absent from both managed
development and production. Function/trigger fingerprint readiness alone did
not establish report usability.

The empty, already-declared six-column table has now been prepared in managed
development. At that inspection, the Publish diff was one additive `CREATE TABLE`,
with no data loss, removals, truncations or warnings. Publish is the production
remedy: do not rerun the guard package or create this table through production SQL.
An empty approval table grants no CRM delivery approval.

Application readiness and installation preflight now check this dependency.
The preview names a missing table/column instead of suggesting there is an
evidence record for the operator to delete. Superadmin authorization, exact
confirmation, independent financial review, retained history and the existing
exclusive-ownership rules are unchanged. Related test-owned inventory, offers,
services and resource reservations remain covered by the existing cleanup;
shared identities/assets and real financial/performed-service evidence remain
protected.

The previously generated SQL file is the package already executed by the
operator. Keep it as that installation's artifact rather than regenerating or
rerunning it for this table-only repair. The original preparation evidence below
describes that earlier installation, not the newly discovered dependency.

## Current incident inspection — November 30, 2026

### Main handoff rechecked after merge

Main managed development retained the CRM approval table, but the four correction
dependencies prepared in the task's database were still absent. The bounded
development-only candidate was applied to main after verifying that all four
were absent and checking the development database/role. Business-record counts,
role assignments and the receipt-guard body stayed unchanged.

The fresh combined Publish diff now contains exactly **five new tables, eight
indexes and four foreign keys**, with no removals, truncations, warnings or
backwards-incompatible changes. Production's installed correction, cleanup,
history and role contracts passed independent read-only checks. All five table
additions still require Publish; no further production safeguard SQL is indicated.

On the merged source, 40 focused tests passed across cleanup, correction,
installation, bounded schema preparation, combined safeguards and the correction
dialog. Typecheck and build also passed. Signed-in production previews remain
to be verified after publishing; these rehearsals did not delete or reverse
any production records. The isolated preview's separately documented drift below
was not reset or overwritten.

**The earlier “not installed” inspection below is historical, not the current
production diagnosis. Do not reinstall guards or publish unchanged source as
the remedy.**

Read-only checks of this project's currently published
`https://u-storage-go.com.mx` target (`neondb` / `neondb_owner`) found:

- The correction runtime fingerprint passes, the installation marker matches
  the reviewed correction migration source, and cleanup, retained-history and
  current-role contracts all pass.
- Four mandatory dependency tables are absent: `partner_service_evidence`,
  `quote_adjustment_refunds`, `quote_price_adjustments`, `mover_incident_events`.
  The existing plan intentionally refuses absent evidence storage rather than
  interpreting it as no payments/execution. This reproduces the generic setup
  failure independently of any selected opportunity's eligibility.
- The managed-development connection available to this task initially lacked
  the same four tables. They have now been prepared on that target from the
  **existing ORM declarations only**: four empty tables, eight
  indexes and four foreign keys. The transaction did not install functions,
  triggers or providers, replay historical feature migrations, change roles or
  change business records. Before/after quote/service/user/role/receipt counts
  and the receipt-guard body hash were identical.
- Task-local schema preparation is not proof of main-development preparation
  after merge. The final task-local catalog also still lacked
  `crm_release_approvals`, despite the parallel repair's separate preparation
  report above. Recheck the actual main managed-development target after merge;
  the agent must prepare any demonstrated missing declared structures there
  before recommending Publish. No owner-written queries are required.
- The local launch preview is a different target. Its correction marker exists
  but its runtime fingerprint fails, and it lacks two of these tables. Its
  commercial/service/confirmation predecessors no longer contain the correction
  branch. The launch script replays legacy guard migrations on restart, which
  can replace those wrappers. The repaired launcher now freezes that historical
  guard replay whenever either contract or a correction marker exists, even
  when drifted; it does not repair the already-drifted preview. This is reproduced
  in isolation and remains
  fail-closed. We have not cleared its marker, overwritten drift, or treated its
  state as evidence about production.

The original screenshot's browser URL/session was not supplied. These findings
establish the current gates on each inspected target, not which URL the screenshot
used. No signed-in production preview, production installation, correction or
provider operation was performed. The production incident remains **pending the
approved schema publication and authorized preview verification**.

### Owner checklist — publish and click, no queries

1. Merge the reviewed repair. Ask the agent to recheck **main**
   managed-development structures and current production contracts before the
   release, applying the bounded development preparation if still missing.
   Task-local preparation alone does not establish Publish readiness. A different
   target or changed fingerprint requires a new review.
2. When you approve publishing, use the normal Publish flow for this project.
   This correction repair adds the four tables, eight indexes and four foreign
   keys above. The separate CRM approval-storage repair described above adds
   one more table if it has not yet been published. Verify both against the
   current dialog. Do not approve overwrite-data, unexplained drops or
   renames. A full current Publish diff was not available through the inspection
   interface; inspect the actual dialog rather than relying on an old snapshot.
3. After publishing, ask the agent to verify the four tables, both correction
   and cleanup readiness, retained-history/current-role readiness and unchanged
   receipt policy read-only. **No additional production safeguard installation
   is indicated by the current evidence.** If that changes, stop and obtain
   approval naming this project's production target and the exact combined
   package hash; an authorized operator, not the owner, handles installation.
4. Sign into the **published URL** as the actual active Superadministrador
   without impersonation. Open an eligible Cerrada – Programada opportunity and
   click **Regresar a Enviada**. A successful preview shows the quote and USG
   folios and affected/preserved records, or specific financial/execution
   blockers. A setup code instead means rollout/review is still pending.
5. During setup validation, click **Cancelar**. Do not enter a reason, the
   permanent-deletion phrase or the deletion acknowledgement. Do not click
   **Eliminar servicio**. Preview success is not permission to correct a record.
6. Reopen after an application restart and verify the same non-destructive
   preview and both safeguard contracts. Report any setup code; do not reinstall
   or alter guards to make it disappear.
7. A real correction is a separate owner decision for the exact quote/USG,
   written reason and permanent-deletion confirmation. This repair does not
   authorize correcting RK-000197 or any other real opportunity.

### Reproduce the development-only schema candidate

`node scripts/prepare-scheduled-correction-schema.mjs` exports the existing ORM
schema and selects only the four demonstrated missing tables, their indexes and
FKs. It writes an ignored `generated-artifacts/scheduled-correction-schema/`
candidate and hash; it never connects to a database. It is **not a production
migration script**. The agent applies the reviewed candidate only to managed
development after proving all four tables absent. Partial/existing tables stop
the transaction; this does not repair unrelated schema. Production receives
managed schema through normal Publish only. No startup schema DDL was added.

### Diagnostic codes

The existing authorized preview API now distinguishes `managed_schema_missing`,
`predecessor_missing`, `installation_missing`, `partial_installation`,
`fingerprint_changed`, `binding_disabled`, `dependency_schema_missing`,
`signing_unavailable` and `inspection_failed`. Authored Spanish messages explain
the next action without revealing SQL, database errors, customer details or
financial data. Server logs allow only these classifications, phase and safe
SQLSTATE metadata. Preview retry is GET-only: it does not install anything.
Financial/execution blockers remain separate from setup errors.

### Focused rehearsal

Disposable tests reproduce the four absent production tables while correction
guards are ready; authorized GET and a previously issued execution token both
fail closed, and the rendered dialog recovers through the real API after schema
availability is restored, without changing business rows during the preview.
Separate tests cover atomic development-DDL rollback/conflict refusal, combined
installation rollback, both neighboring contracts, receipt-policy preservation,
repeat startup, disabled bindings, fingerprint drift and legacy-predecessor
replay refusal. These do not establish signed-in production UI success.

## Historical preparation — November 30, 2026

The main application now has a combined **installation-only** console generator.
It installs the existing reviewed production-test cleanup contract first and the
scheduled-closure correction contract second, atomically. It does not delete or
correct business records, grant roles, change provider settings, or create/alter
managed tables. The correction installation marker is configuration metadata.

Managed development was missing seven cleanup/allocation prerequisite tables
and two correction-audit tables. These nine empty structures were prepared from
the existing managed ORM schema, including its indexes and service-confirmation
foreign keys. No historical feature migration was replayed.

An additional parity check found three existing production file-history tables
missing in managed development: `dossier_binary_objects`, `dossier_entries` and
`service_evidence_files`. Their already-declared structures were prepared in
development as well, without copying or changing production data. This prevents
those missing development structures from being mistaken for intended production
deletions. It does not activate private storage or migrate historical files.

Development quote, service, user and role-assignment counts and the existing
receipt-guard body were unchanged by schema preparation. Production was inspected
read-only: retained history and current-role readiness passed, while the cleanup
and correction contracts were not installed. Production is NOT enabled by this
preparation.

The inspected Publish diff contains fourteen additive statements: nine tables,
three unique indexes and two service-confirmation foreign keys. It reports no
table/column drops, truncation, warnings or backwards-incompatible changes.
The existing deployed service-evidence foreign-key name and cascade policy are
preserved, avoiding an unnecessary constraint replacement. Recheck the actual
Publish dialog because further changes can invalidate this snapshot.

## Reproduce the operator package

```sh
npm run prepare:closed-quote-release
```

This text-only command imports no database module and never connects to a
database. It writes ignored, non-deployed files:

- `generated-artifacts/closed-quote-release/install-guards.sql`
- `generated-artifacts/closed-quote-release/README.md`
- `generated-artifacts/closed-quote-release/manifest.json`

The manifest identifies the exact SQL SHA-256. Regenerate and recheck if any
reviewed guard source changes. This combined package supersedes the earlier
cleanup-only console package for a fresh installation of both merged features.
Do not use old `quote-cleanup-APPROVED.sql` or `cleanup-LOCKED.sql` deletion files.

## Historical fresh-installation operator sequence

This sequence applies only when a **new target-specific inspection** demonstrates
that installation is absent and the owner approves the exact target/package.
It is not the current production remedy. The owner is not asked to run SQL;
the authorized operator performs installation after separate approval.

1. Publish the prepared MAIN application normally. The managed database release
   carries tables, columns, constraints and indexes. Do not choose overwrite-data,
   approve unexplained renames/drops, or execute old structural migrations in the
   production SQL console.
2. Before the console step, the agent checks the actual released source and
   production structure, retained-history/current-role contracts, and original
   receipt policy. A successful Publish is not proof that the SQL guards exist.
3. After exact-target/package approval, the authorized operator opens THIS
   project's Database tool, selects Production for `u-storage-go.com.mx`, opens
   My Data → SQL console, and enables editing. The intended database/role are
   `neondb` / `neondb_owner`; names alone are not unique target identification.
4. Paste the ENTIRE generated `install-guards.sql` into a new editor and run it
   once, without selecting a fragment. Both installations share one atomic
   statement, advisory locks and bounded timeouts. No opportunities are deleted.
5. On any error, stop and share the message. Do not disable guards, remove checks,
   change ownership, replay migrations or edit opportunity statuses directly.
6. Turn editing off. The agent independently verifies BOTH readiness contracts,
   history/role readiness and the enabled trigger bindings. A success message
   alone does not prove the installation.
7. Inspect the actual signed-in superadmin UI without executing a real removal
   during setup. Each later deletion/correction requires its own exact target
   review, written reason and confirmation.

Tables belong to the managed schema. The correction startup installer now refuses
missing audit tables instead of creating them. Its existing narrow function/
trigger installation remains drift-stopping and never fixes live records.
The combined console package uses the same runtime fingerprint/readiness query,
so restarts recognize it without overwriting the cleanup-owned bindings.

## The two different admin actions

**Deleting a production TEST quote:** open the permanent-cleanup dialog and
choose **Eliminar prueba de producción**. Ordinary cleanup remains separate.
Real provider/payment/refund/execution evidence is not disposable test data.

**Correcting a mistaken Cerrada – Programada:** sign in as the actual active
Superadministrador without impersonation, open the quote, and select **Regresar a
Enviada**. The dialog identifies the quote and USG, affected operational records,
preserved evidence and specific blockers. Confirming retains the quote/customer/
commercial history but permanently removes the eligible mistaken USG service
and its owned operational records. It is not a refund or ordinary cancellation.
Never delete the quote just to return it to Enviada.

The old USG folio stays reserved by immutable correction evidence. A legitimate
later booking creates a new service/folio. Real financial or performed-service
obligations still require individual review.

## Verification scope

The focused combined-installation rehearsal covers wrong target, missing audit
tables, absence of table DDL, rollback after late failure, both readiness
contracts, original receipt-policy preservation, unchanged business rows/roles,
repeat installation, restart isolation and drift refusal. Existing scoped
cleanup and correction tests exercise the separate business actions using only
synthetic disposable databases. No real record/provider operation or signed-in
production UI verification is claimed.

The anonymous preview starts and serves the public site. Its isolated launch
database still reports the previously documented current-role/manual-loss
installation warnings; those do not establish production readiness or authorize
changing role guards. Production's independently inspected role/history contracts
passed. The signed-in production correction/cleanup UI remains unverified.
