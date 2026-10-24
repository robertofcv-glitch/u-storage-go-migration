# Simplified ancillary services: guarded rollout

## Current contract

The existing Finance → Additional services catalog is the only catalog. The
starting customer list is:

| Spanish | English | Stable ID |
| --- | --- | --- |
| Seguro adicional | Additional insurance | ancillary-insurance |
| Cajas | Boxes | ancillary-boxes |
| Servicio de desarmado y empaque | Disassembly and packing service | ancillary-disassembly-packing |
| Servicio de Acomodo | Arranging service | ancillary-arranging |

Authorized Settings administrators may add/edit/reorder services, configure
pricing, or remove them from new selection without deleting history. Superadmin
wildcard access and existing quote-stage/ownership rules remain unchanged.
Generated service/item identities are internal, not routine setup fields.
Names, optional descriptions and item labels are authored only in Spanish.
The Settings-authorized translation endpoint generates English automatically
before saving changed text, reusing existing English for unchanged Spanish.
The website language switch then selects the saved Spanish or English content.
Price/order-only edits do not call a translation provider. Translation failures
keep the Spanish draft and prevent partial saves; they never copy Spanish into
English as a pretend translation. No translation rewrites historical snapshots.

No rates are approved by this change. Unconfigured services remain in the admin
catalog but are inactive and excluded from new quote options. Pricing type is
blank until selected; there is no selectable "Pending" pricing type. Boxes have
Chica, Mediana, and Grande names, without prices. Activation requires authorized
configuration of:

- Fixed: positive approved decimal amount, one service charge, no quantity prompt.
- Percentage: approved rate greater than 0 and at most 100%, up to four decimals.
  Each percentage independently uses the **base service subtotal before taxes
  and every other extra**, never compounding.
- Item catalog: stable item IDs, positive decimal unit prices or pending/null
  prices, and bounded whole quantities (1–9999 for each chosen item). A draft may
  have no items yet; submission requires at least one available chosen item.
  Pending item prices prevent activation and new selection of the service.

Every active item must have a positive configured price before the service can
be activated. Incomplete legacy settings are projected as inactive without
rewriting historical records or quote snapshots. A separate Add service action
creates an inactive entry; existing entries open in edit mode with Save changes.
The admin count matches the displayed list and excludes hidden historical rows.
Drag handles support mouse, touch and keyboard sorting and atomically save
catalog order (Settings permission, audited, version-checked). Failed saves
restore the previous visible order without discarding unsaved service edits.
New quote pickers use that same order. Existing quotes/offers retain their snapshots.

All charge arithmetic is server-side integer minor-unit arithmetic. Percentage
rounding is half-up to currency cents. Currency must match the quote. Client
amounts, foreign/retired items, non-integer quantities, and manual request-only
amounts cannot authorize a new offer. Old request-only snapshots remain readable.

Quote selections and quantities live atomically in saved ancillary scope; no
required new quote column is introduced. Explicit selections, including `[]`,
override stale flags, links and old snapshots. Removing a service clears its
editable quantities; selecting it again starts empty. Missing services/items are
visible for explicit removal, not silently substituted.

## Transition and historical boundaries

`0025_ancillary_service_config.sql` creates the original optional sidecar.
`0026_simplified_ancillary_services.sql` is a separate reviewed transition after
0025. It:

- Retires **only** the known exact IDs `ancillary-packing` and
  `ancillary-unpacking` from active working selection, preserving the records.
- Adds the two expanded services with new IDs. Old Empaque/Desempaque are
  **not** aliases of the expanded services.
- Renames only the untouched default insurance labels, preserving custom labels.
- Adds unpriced box item names only if no item catalog exists.
- Preserves approved prices, availability, administrator-created services and
  existing custom item catalogs. Reapplication does not reset configuration or
  advance unchanged versions.
- Never rewrites quotes, links, prepared/sent/accepted offers, PDFs or payment
  commitments. No hard deletion, label-based classification or automatic reset.

Unclassified old catalog rows remain identifiable as historical/staff review
scope, not active defaults. They cannot reappear through fallback or startup
seeding. Reviewed exact-ID alias tooling remains available for compatibility,
but never use it to map packing/unpacking to the expanded services.

With optional setup absent, the four baseline services remain readable to staff
but are inactive in intake. Existing sidecar configurations remain readable during an incomplete
transition. Finance writes remain blocked until readiness succeeds. Database
failures are explicit errors, not a fake empty or fallback catalog.

New offer scope/pricing fingerprints include method, rate, item membership,
unit prices, quantities and labels. Catalog changes require current review and
calculation evidence before another preparation. Frozen new offers retain
bilingual labels, method, percentage rate/base, item unit prices/quantities,
currency and rounded totals. Their PDFs and customer views read frozen data.
Already sent/accepted offers retain their existing commitment even after later
catalog changes. Existing tax, fee, payment and sales-stage authority is unchanged.
Draft estimate PDFs show requested scope, not seeded sample prices or final charges.

## Target-specific approval procedure — no automatic application

### Isolated workspace preview

The launch preview has a separate, marker-verified loopback database. If the owner
asks to enable editing there, first run:

```
node --import tsx scripts/activate-preview-ancillary.mjs
```

With explicit approval for that preview, add `--apply`. This helper accepts no
database URL and never uses the inherited source connection. It verifies the
prepared dataset/rehearsal marker, creates a private backup and receipt, applies
0025 and 0026 atomically, checks readiness and verifies that quote/offer/payment
history is unchanged. It does not approve prices, activate production, or run
during startup or publishing. Existing preview configuration survives restarts.

### Shared, restored-source and production targets

No shared/restored-source/production target is approved by this task.
Do not apply migrations or reset catalogs at startup, during readiness checks,
or merely because isolated tests passed.

1. Record the exact target, approving owner/operator, approval window, backup
   evidence and rollback procedure in the operational approval. Keep credentials
   out of evidence files. Approval for one target does not cover another.
2. Run read-only preflight against that explicitly identified target:
   ```
   npx tsx scripts/check-ancillary-readiness.ts
   npx tsx scripts/preview-ancillary-transition.ts approved-target-label
   ```
   The transition preview opens a read-only transaction and outputs current
   configurations, proposed configurations, the exact retirement set and link
   counts by ID, without customer details. Its label is an operator reference,
   not connection configuration. Preserve output securely with the approval;
   do not check live configuration exports into Git.
3. Review every unclassified ID separately. If exact-ID aliases are approved,
   use `scripts/preview-ancillary-mapping.ts reviewed-id-mapping.json`. It emits
   guarded SQL only, merges existing aliases and rejects conflicts. No translated
   name establishes equivalence.
4. Compare before/proposed lists, prices and historical-reference counts.
   Review SQL 0025/0026 and any separately approved alias statements. Only then
   apply using the existing maintenance process, with target-specific approval.
   Record the operator, approved before/after evidence and SQL in the audit.
5. Re-run readiness and transition preview. A second transition application
   should leave configurations and versions unchanged. Readiness exit codes:
   0 ready, 2 requirements missing, 1 check failed (unknown, not safe fallback).
   Inspect column/type, baseline identity, backing row, duplicate flag and
   alias-conflict diagnostics. Public catalog never exposes these diagnostics.
6. Verify authorized Finance create/edit/read-back and stale-version rejection;
   quotes-only, payments-only and unauthenticated callers cannot change pricing.
   Confirm no rate was inferred from old `add_ons.price`.
7. Check Spanish/English mobile/desktop capture, partner embedding and assisted
   sales, plus draft reload/edit/deselection and authorized review item edits.
   Compare prepared/sent snapshot and PDF bytes across catalog changes. Confirm
   service totals occur once before the existing tax/fee review.
8. Keep migration read-only, outbound, commercial launch, payment and worker
   safeguards unchanged. No production publication or new outbound activity.

Fresh-launch preparation treats sidecar/catalog configuration as reusable setup;
quote scope, offers, payment commitments and audits remain operational history.
Regenerate preparation evidence through the existing approved process rather
than weakening a manifest or launch guard.

## Isolated verification

The existing runner creates disposable synthetic PostgreSQL databases, strips
workspace provider credentials, and never uses restored/customer data:

```
node scripts/run-isolated-tests.mjs shared/ancillaryServices.test.ts \
  server/services/ancillaryServices.db.test.ts \
  server/ancillaryServices.integration.test.ts \
  server/ancillaryServices.browser.test.ts \
  server/ancillaryCapture.browser.test.ts \
  server/services/finalOffers.db.test.ts \
  server/services/quoteFinance.db.test.ts
npm run check
npm run build
```

Database fixtures explicitly apply reviewed SQL only to disposable targets.
After building, run `npm run test:staging` to check the actual compiled publishing
artifact. Its disposable, marker-verified database exercises missing optional
setup, the old 0025-only catalog, custom labels/prices, and explicit fixture-only
0026 activation. Each state must exclude unconfigured and historical choices,
respect configured order, and leave saved legacy rows/configuration unchanged
by reads. Admin catalog routes must still reject anonymous access.
This does not activate configuration or approve prices on preview or production;
those remain subject to the target-specific procedure above.

Coverage includes fixed/percentage/item arithmetic and rounding, pending prices,
invalid quantities and items, currency mismatches, explicit empty precedence,
retired services/items, permissions, version races, quantity retention/removal,
and immutable sent offers after rate/unit-price edits. Browser fixtures exercise
real components with synthetic authenticated API responses; they are not proof
of a real signed-in session on a published target or real provider delivery.
