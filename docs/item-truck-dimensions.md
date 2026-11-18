# Medidas de artículos y camiones

## Behavior

Quotes still choose trucks by total volume and weight. This feature adds the
size data and one shared rule (`shared/vehicleFit.ts`) that answers "does this
item fit this truck?" and "which truck types can carry every oversized item?",
each with a plain reason: too long, too wide, too tall, or does not pass the door.
Using the rule in quoting and partner vehicle assignment is follow-up work; no
quote, offer or assignment changes because of this feature.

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
values, clean failure) and the admin APIs. Partner size warnings are covered by
`server/partnerCapacity.integration.test.ts`, `server/partnerCapacity.browser.test.ts`,
`shared/quoteIntakeAvailability.test.ts`, `server/quoteIntake.integration.test.ts`,
`server/services/serviceExecution.db.test.ts` and
`client/src/components/dispatch/ServiceAllocation.browser.test.ts`.
