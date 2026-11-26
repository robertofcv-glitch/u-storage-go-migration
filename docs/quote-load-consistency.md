# Quote load consistency investigation

## Evidence and limits

The troubleshooting evidence supplied with this work distinguishes three records:

| Record | Units | Estimated weight | Estimated volume |
| --- | ---: | ---: | ---: |
| Calculation matching the RK-000196 screenshot, 2026-11-26 18:47:37 UTC | 25 | 552 kg | 7.920 m³ |
| Later calculation matching the later inventory | 28 | 612 kg | 8.355 m³ |
| Saved 28-unit inventory evaluated using current production category averages | 28 | 588 kg | 13.480 m³ |

The first two records differ by three units, 60 kg and 0.435 m³. They are
not the same inventory snapshot. The latter two differ by 24 kg and
5.125 m³ despite matching visible inventory.

These are estimates, **not measured actual load**. Current category averages
do not establish their values at either historical calculation time.
The supplied aggregate evidence does not establish the exact per-item AI
overrides or the historical catalog. No production queries or writes were
performed for this implementation; the table records the supplied investigation,
not a new independent production audit.

## Confirmed code behavior

- Clara additions and uploads could carry hidden `estimatedWeightKg` and
  `estimatedVolumeM3` properties through object spreading.
- The public/assisted calculation endpoint and draft save-time calculator
  preferred these properties over category averages. Quantity edits retained
  them. Draft inventory persistence retained the visible item fields, not those
  hidden properties; wizard restoration likewise reconstructed visible fields.
- Clara's immediate calculator ignored item overrides but used different
  guessed defaults for missing categories. Explicit recalculations also guessed
  category defaults. Shared load summaries instead marked missing values
  incomplete.
- Clara could return an AI-authored price if its configured calculation failed.
- The one-minute calculation reuse key did not include category values.

This proves a mechanism for inconsistent results. It does **not** prove the
precise historical contribution of hidden overrides versus catalog changes.

## Corrected behavior

All quote calculators now resolve positive whole quantities and exact category
keys through the shared inventory-load rules. Hidden AI/client estimates do
not supply weight or volume. Missing configured measurements prevent pricing;
the partial load evidence stays explicitly incomplete. Clara preserves its
inventory reply but returns no price, plus an unavailable reason, rather than
inventing one. A failed save-time calculation retains the saved draft but clears
an unverified caller-supplied price and returns an explicit error.

Staff-entered dimensions remain vehicle-fit evidence only. They do not replace
category-average mass or volume. No new multiplier or replacement catalog values
are introduced.

New public, save-time fallback and explicit calculation evidence records the
`configured-category-load-v2` basis. Category row snapshots retain the actual
configured values used. Public/assisted response totals use the same precision
as the load evidence. The reuse namespace excludes old-override results, and
its fingerprint includes current category data so catalog changes invalidate it.

Historical calculation records and sent agreements are unchanged. Historical
display does not relabel old results as category-only calculations. Opening a
quote does not recalculate or rewrite its price. Explicit recalculation remains
subject to existing commercial/offer/payment guards.

## Synthetic reproduction

`shared/inventoryLoad.test.ts` deliberately constructs **synthetic aggregate
rows**, not a reconstruction of the actual item list or proposed catalog:

- 25 synthetic units: configured 21.12 kg / 0.5218 m³ per unit; old hidden
  override 22.08 kg / 0.3168 m³.
- Three synthetic added units: configured and hidden 20 kg / 0.145 m³.

The old preference produces 552 kg / 7.920 m³ and then 612 kg / 8.355 m³.
Dropping the hidden fields on persistence produces 588 kg / 13.480 m³.
The corrected calculation produces 588 kg / 13.480 m³ for all three versions
of the same 28-unit inventory: AI-shaped, manual-shaped and reopened rows.
This demonstrates the mechanism without claiming these invented per-unit
figures were ever configured on the real quote.

Integration regressions exercise real calculation routes with deliberately
undersized hidden volume and inflated hidden weight, Clara additions, mixed
quantity edits, save/reopen, category-change reuse retirement, missing categories,
explicit draft/review recalculation and staff fit dimensions. The separate
customer-estimate test verifies historical read projection leaves the saved
quote unchanged.

## Verification performed in the task workspace

`npm run check` passed (TypeScript and the platform dropdown audit).
The seven focused isolated files passed: shared inventory load, estimate evidence,
truck-size constraints, customer-estimate read projection, truck-size quoting
routes, Clara capture in Chromium, and staff measurements in Chromium.
All database cases used fresh synthetic databases, not restored or production
quote data. The preview homepage rendered after restart. Preview startup also
reported role-guard/manual-loss prerequisite warnings outside this change;
these do not constitute a clean platform-wide startup verification.
Real signed-in production sessions were not exercised.

## Owner verification after merging and republishing

No queries are needed. This work does not publish anything.

1. Use a **new disposable quotation**, not RK-000196 or a sent/paid agreement.
   Choose confirmed addresses and a few configured inventory categories.
2. Capture the same named items, categories and quantities manually and with
   Clara. Confirm weight and volume match for the same visible inventory.
   Different names/categories selected by Clara are different inputs; align them
   before comparing.
3. Change several quantities, continue to save the draft, leave and reopen it.
   Explicitly calculate again. Weight and volume should remain consistent if
   category configuration has not changed.
4. In an eligible staff review, explicitly recalculate the saved inventory.
   Its configured load should agree. Different calculators may retain their
   existing pricing formulas; this fix aligns load, not every price formula.
5. If a category lacks configured mass or volume, expect a clear unavailable
   result, not a guessed price. Correct the category through authorized catalog
   administration before requesting another calculation.
6. Open existing historical quotes without choosing Recalculate. Their existing
   saved price and calculation history should remain unchanged.

Do not remove either dining-table entry from RK-000196, change its inventory,
reprice it, or alter any payment or sent offer as part of this verification.
