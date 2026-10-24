# Add-on services: configuration and safe rollout

## Catalog management

Open **Finance → Add-on services / Finanzas → Servicios adicionales** at
`/admin/dashboard/ancillary-services`. System Settings no longer hosts the editor.
This is a placement change only: the catalog still requires `module:settings`,
not `module:payments`. Superadmin's wildcard includes this section automatically.
Saved workspace arrangements retain their existing placement and ordering; new
sections are reconciled into their default workspace.

## Commercial boundary

Insurance, boxes, packing and unpacking retain their original request meanings.
They default to **Price confirmed during review / Precio confirmado durante la
revisión**. Existing `add_ons.price` values are samples, not approved prices.
They are preserved but never read as a charge. Only a Settings-authorized
administrator's explicit fixed-price configuration authorizes a proposed charge.
Quantity is always one per quote. Request-only items require an explicit
reviewed decimal amount, including an explicit zero when appropriate.

The base moving estimate excludes all add-on charges. Reviewers explicitly
enter a base subtotal, confirm request prices and apply the proposed breakdown.
The server validates base + each selected add-on exactly once = subtotal.
Taxes, fees and final total remain independently reviewed under the existing
financial contract; no new tax policy, payment provider, collection or messaging
activation is introduced.

## Schema and migration preview

`migrations/0025_ancillary_service_config.sql` is additive and idempotent.
It creates the configuration sidecar and four stable canonical request IDs.
It does not alter existing sample amounts, quote flags, quote associations,
offers, PDFs or payments. It is **not executed automatically by application
startup**. No production or restored-source migration is approved by this work.

Before approval:

1. Inspect the migration against the actual target schema read-only. Preserve
   every existing table and all commercial/offer evidence.
2. Inventory `add_ons` IDs and existing `quote_add_ons` references. Do not infer
   identity from English/Spanish names. Example insurance/box catalog rows with
   random IDs require owner-reviewed exact-ID mapping.
3. Prepare a JSON file containing reviewed identities and exact old IDs:
   `{"insurance":["<old exact ID>"],"boxes":["<old exact ID>"]}`.
   Omit identities with no confirmed aliases. Packing/unpacking use the same
   pattern. Storage subscriptions are not aliases for these four requests.
4. Run the read-only preview:
   `npx tsx scripts/preview-ancillary-mapping.ts reviewed-id-mapping.json`.
   This emits SQL for separate review; it does not execute that SQL. Review the
   existing and proposed alias arrays together, verify no alias belongs to two
   identities, and record the approving operator in the configuration audit.
5. Obtain separate approval for the additive migration and the exact mapping.
   Run both only in the approved target maintenance procedure. No bulk quote
   or historical-offer rewrite is necessary or authorized.

Aliases canonicalize old catalog IDs and legacy flags at read/review boundaries,
not by rewriting historical records. New configuration API calls cannot change
legacy identity mappings. Existing unclassified catalog rows remain staff-only
request-priced services until an authorized administrator configures them.
Do not expose unreviewed sample services as commercially approved offerings.

## Capability readiness and activation

### Read-only preflight

Run `npx tsx scripts/check-ancillary-readiness.ts` in the explicitly identified
target environment. It starts a read-only transaction, reports missing
sidecar columns/types, canonical rows/mappings, invalid configurations,
missing backing catalog rows, duplicate flag mappings, conflicting/nonexistent
aliases, and unclassified catalog IDs. Exit codes: `0` ready, `2` setup
requirements missing, `1` check failed (readiness **unknown**, not compatible).
The authenticated Settings-only endpoint `/api/admin/addons/readiness` provides
the same diagnostics even if the catalog itself fails validation. Public
catalog responses never contain these diagnostics. A catalog failure must not
be interpreted as an empty catalog or an approved compatibility fallback.

An unclassified ID is only a **potential** duplicate requiring exact-ID review.
The check does not classify from labels, assign aliases, run migrations or
approve prices. Base-service rows and storage subscriptions are separate
catalogs, not candidates for automatic merging.

The Finance status panel reports compatibility/loading/failure separately,
lists setup blockers after a successful read, and offers a read-only recheck.
Quote reviewers get a Finance link only if their existing active role has
Settings access; otherwise they are directed to an authorized catalog
administrator. Placement remains Finance; authorization remains Settings.

### Reviewed activation procedure

1. Name the exact target, owner, approval window and rollback/backup evidence
   in the operational approval. Approval for an isolated test does not approve
   a shared, restored-source or published target.
2. Run the preflight and mapping preview read-only in that target. Preserve
   their output with the approval. A failed check leaves readiness unknown.
   Review every unclassified ID; no equivalence is established by its label.
3. Review `0025_ancillary_service_config.sql`: it only creates the sidecar and
   inserts missing canonical request rows. `ON CONFLICT` preserves existing
   configurations and sample prices. It does not repair a partially incompatible
   table: resolve preflight column/type/configuration blockers explicitly first.
4. Only after target-specific approval, apply the reviewed SQL with the existing
   maintenance tooling, **not application startup**. Re-running the same
   migration is safe; verify readiness again.
5. If exact aliases are separately approved, regenerate the mapping preview
   after migration and compare the complete before/proposed arrays. The preview
   merges existing aliases without removing them, rejects cross-identity and
   configured-ID conflicts, and emits guarded SQL that aborts on a changed
   version/alias list. It never executes its output. Record the approving
   operator and mapping in the audit when applying the separately approved
   statements; repeat applications require a fresh preview.
6. Verify Finance create/edit/read-back with an authorized account and rejection
   for quotes-only and payments-only accounts. Confirm the four defaults remain
   request-only. Changing one to fixed requires an explicit approved amount;
   legacy `add_ons.price` is never the source.
7. Verify selection, deselection, draft restore and reopened reviews, including
   inactive/staff-only choices, both languages and mobile. Compare sent-offer
   snapshot bytes before and after catalog changes. Do not rewrite old quotes.
8. Keep read-only, outbound, payment, commercial-launch and background-job
   safeguards unchanged. Production publication/activation needs its own approval.

Readiness checks require the sidecar's expected columns plus all four canonical
mapping rows. When absent, public/partner/assisted intake retains the four
compatible request-only choices and saved legacy flags. Existing catalog rows
remain identifiable as staff-only, request-priced scope even when the sidecar
table is entirely absent. Existing linked rows can be retained, explicitly
reconfirmed when inactive, or removed atomically during authorized review;
their sample prices are never promoted. Canonical fallback requests are saved
as flags/scope until the migration creates their catalog IDs. Basic quote selection
does not add a required quote column. Finance → Add-on services shows readiness explicitly and
refuses configuration writes; custom selections cannot silently fall back.
Operational database errors propagate rather than being treated as an empty
catalog.

For a fresh clean-launch database, configuration is reusable setup; operator
attribution is cleared by the existing export ownership rules. Quote scope,
audit events and offer snapshots remain operational history and are not copied
into a fresh launch. Regenerate/review preparation evidence before any approved
future preview/release; do not weaken manifest or read-only guards to start it.

After separate approval and migration, verify:

- Finance → Add-on services and review catalogs report `ready:true`; public catalog contains
  active customer-visible items only.
- Four requests are still request-only, and migrated sample `price` values
  have not been promoted.
- Exact-ID aliases do not duplicate a legacy request. Preview and preserve
  old linked selections before exposing any newly configured service.
- A Settings operator can save bilingual labels/descriptions, independent
  active/visibility states, order, currency and fixed/review pricing; a
  quotes-only operator cannot alter configuration.
- Public/partner/assisted drafts restore choices. Intake cannot forge
  staff-only, unknown, inactive or wrong-currency fixed extras.
- Authorized review can select staff-only scope, remove inactive scope, or
  explicitly reconfirm only a previously selected inactive service. A stale
  review/configuration version is rejected atomically.
- New offers require current calculation and review evidence. Configuration
  changes invalidate relevant new review/preparation evidence.
- Prepared PDFs and snapshots never change. An unsent new offer made stale by
  catalog changes cannot be sent; it needs a new reviewed revision. Already
  sent offers keep their frozen scope/pricing for acknowledgment/payment.
  Old snapshots do not acquire inferred new charges or ancillary fingerprints.

Keep `MIGRATION_MODE`, read-only, outbound, commercial launch, payment and
background-job safeguards unchanged. A successful isolated test is not
production activation or proof of real provider delivery.

## Verification

Use the existing isolated test runner; it creates disposable synthetic
PostgreSQL databases, strips workspace credentials and blocks real providers:

```
node scripts/run-isolated-tests.mjs shared/ancillaryServices.test.ts \
  server/services/ancillaryServices.db.test.ts \
  server/ancillaryServices.integration.test.ts \
  server/ancillaryServices.browser.test.ts \
  server/ancillaryCapture.browser.test.ts \
  server/services/finalOffers.db.test.ts \
  server/services/quoteFinance.db.test.ts \
  server/assistedStorage.browser.test.ts \
  server/quoteWorkspaces.browser.test.ts
```

The database tests explicitly install the reviewed additive migration inside
their disposable databases. The routed compatibility regression also drops the
optional sidecar first and verifies final-review loading, old-link retention and
removal before installing it. Browser fixtures exercise real components with
controlled catalog/provider responses in both languages and desktop/mobile
viewports; they do not bypass the real application's authentication.
