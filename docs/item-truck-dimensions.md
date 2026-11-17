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
values, clean failure) and the admin APIs.
