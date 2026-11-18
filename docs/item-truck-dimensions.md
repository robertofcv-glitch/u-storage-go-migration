# Medidas de artículos y camiones

## Behavior

Quotes choose trucks by total volume and weight, plus one shared size rule
(`shared/vehicleFit.ts`) that answers "does this item fit this truck?" and
"which truck types can carry every oversized item?", each with a plain reason:
too long, too wide, too tall, or does not pass the door. Partner vehicle
assignment does not use the rule yet.

- **Inventario → Categorías**: estimated length × width × height (metres) and a
  **Debe ir de pie** (must stay upright) toggle. Blank dimensions mean "no size
  limit" (for example Boxes, Chairs, Other).
- **Precios → Tipos de camión**: cargo length × width × height and an optional
  door width × height. The card shows a summary such as "Carga 3.0 × 1.8 × 1.9 m".
- Quote inventory items can store optional staff-entered real measurements
  (`measured_*`). Customers cannot set them. They take priority over the
  category estimate, per dimension, and do not change saved estimates.

Fit rule: an item fits when it passes the door opening (or the cargo
cross-section when no door is set) and fits inside the cargo area. Items may be
rotated unless upright; upright items keep their height vertical under the
cargo and door height. A missing dimension on either side means no limit.

## Size-aware truck quoting

Every truck-picking path rejects a fleet in which an oversized item has no
truck it fits in (`shared/truckSizeConstraint.ts`): the public and assisted
estimate, the server check when a quote is saved, Rukuberto's chat, the
inventory-editor **Recalcular** and En revisión **Recalcular rango**. Each path
keeps its own ranking (fewest trucks, smallest volume, lowest cost); only
size-invalid fleets are removed.

- The two recalculations now check weight, usable volume (capacity × usable
  factor, default 0.85) and size. New evidence is saved with the methodology
  `reviewed-weight-volume-size-formula-v1` (En revisión) or
  `inventory-weight-volume-size-formula-v1` (inventory editor); older evidence
  keeps its weight-only label.
- When the size rule changes the truck choice, the staff breakdown shows, for
  example, "Se requiere camión de 2.5 Ton por: Sofá grande (largo)".
- When items fit only different trucks (for example one needs a long cargo
  area and another a tall door), the quote uses a mixed fleet such as
  "1x 0.75 Ton + 1x 2.5 Ton", including in the two recalculations.
- If no active truck in the city fits an item, always provide the standard
  preliminary estimate: use the largest eligible truck as a **pricing baseline
  only**, never as confirmation the item fits. No arbitrary surcharge is added.
  New saved size evidence records `preliminary: true`. Customers see that an item
  needs review, transport is unconfirmed and the price may change. Staff also see
  **Artículo sobredimensionado: revisar**, the measurements and pricing truck.
  En revisión clears prior inventory/scope confirmations so staff must review
  the transport solution again before preparing a firm offer. Old sent offers
  and saved evidence are not relabeled or recalculated.
  Ordinary search bounds do not prevent a larger mixed fleet from being priced.
  Invalid pricing/capacity configuration still fails explicitly; a truck without
  cargo volume carries no volume. Rukuberto never substitutes its own guess.
- Staff can enter real length/width/height for an item in the inventory editor
  and in the En revisión inventory step (a decimal comma is accepted). Measured
  values appear next to the item and replace the category estimate for fit
  only (not volume or weight) in the next recalculation. Customer, chat and
  public calculations always use category estimates.
- Saved estimates, sent offers and frozen review evidence are never
  recalculated; only new calculations and explicit recalculations use the rule.

## Suggested estimates

Size-specific categories (large/medium sofas, beds by size, large appliances,
storage/wardrobes, large TVs, tables, exercise, outdoor) and the six standard
truck types start with suggested values from `shared/catalogDimensions.ts`.
Admin pages label them **Estimación sugerida**. Door sizes are not suggested.

Each row has a `dimensions_source` marker: empty (never prepared), `suggested`,
or `admin`. Suggestions only fill rows that were never prepared. Any real edit
in the admin pages, including clearing a value, marks the row `admin`, so later
republishes never overwrite or refill it. Re-saving unchanged values keeps the
suggested label.

## Installation

The reviewed, repeat-safe migration `0085_item_truck_dimensions.sql` adds the
nullable columns if missing and fills suggested values only where
`dimensions_source` is empty, keyed by category key and truck type name. The
preview launcher runs it with the other reviewed migrations. Production startup
runs the same migration in one transaction before serving requests
(`ensureItemTruckDimensions`). If installation fails, startup stops with
`ITEM_TRUCK_DIMENSIONS_UNAVAILABLE`; the fit rule is never silently disabled.
No owner-run SQL is needed.

## Partner vehicle size warnings

Partner vehicles inherit their truck type's sizes; there are no per-vehicle
overrides. The same fit rule judges a group of selected vehicles: an oversized
item is carried when at least one vehicle with known sizes fits it. The quote's
oversized items come from its current inventory (measured values first, then
category estimates).

- **Partner capacity and sourcing.** A group that cannot carry an item is
  blocked with `item_does_not_fit` and a message such as "Refrigerador no cabe
  (alto)", so it is not a capacity match. Commercial responses only see item
  names and reason codes, never vehicles.
- **Assisted capture availability.** Each candidate vehicle shows whether it
  fits. Vehicles that are too small are marked insufficient.
- **Service allocation and Operations vehicle selection.** A new vehicle
  selection where no vehicle fits an item is flagged before saving and rejected
  by the server (422) with the reason. There is no override. Validations that
  were already saved, roster confirmation and dispatch proposals are not
  re-judged, so existing assignments are not changed retroactively.
- **Sizes not confirmed.** A vehicle whose truck type has no sizes, or whose
  type is inactive or still has a pending legacy review, shows "Medidas sin
  confirmar". This is a warning, neither a pass nor a fail.

## Owner checklist after republishing

1. Republish the app.
2. Open **Precios → Tipos de camión**. Each standard truck shows a line such as
   "Carga 2.4 × 1.6 × 1.5 m" with **Estimación sugerida**.
3. Open **Inventario → Categorías**. Large sofas, beds, appliances, wardrobes,
   large TVs, tables, exercise and outdoor show sizes; Boxes, Chairs and Other
   show "Sin límite de tamaño". Large appliances and large TVs show **De pie**.
4. Edit one value (for example a truck's cargo height), save, and reload the
   page. The new value stays and the **Estimación sugerida** label disappears
   for that row.
5. Optional: republish again and confirm your edited value is unchanged.

## Checks

`npm run test:item-truck-dimensions` covers the fit rule, validation, the
migration/suggestion consistency, the startup install (fill once, keep admin
values, clean failure), the admin APIs, size-aware selection in every quoting
path, recalculation with volume, the oversized fallback, staff measurements
and the staff explanation. Partner size warnings are covered by
`server/partnerCapacity.integration.test.ts`, `server/partnerCapacity.browser.test.ts`,
`shared/quoteIntakeAvailability.test.ts`, `server/quoteIntake.integration.test.ts`,
`server/services/serviceExecution.db.test.ts` and
`client/src/components/dispatch/ServiceAllocation.browser.test.ts`.
