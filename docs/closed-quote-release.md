# Closed-quote cleanup and mistaken-closure correction

## Follow-up: missing CRM approval storage

An independent live preview reproduced a `TEST_CLEANUP_SCHEMA_MISSING` result
after the guard installation. The report unconditionally plans a query against
`crm_release_approvals`, even when the selected quote has no CRM outbox records.
The table was declared in the managed schema but absent from both managed
development and production. Function/trigger fingerprint readiness alone did
not establish report usability.

The empty, already-declared six-column table has now been prepared in managed
development. The inspected Publish diff is exactly one additive `CREATE TABLE`,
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

## Current preparation — November 30, 2026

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

## Required publishing and installation sequence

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
