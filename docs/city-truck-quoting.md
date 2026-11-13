# Tipos de camión por ciudad

## Behavior

In **Precios → Ciudades**, each city's **Tipos de camión** menu controls which
canonical catalog types may be used for new quotations. A type needs both a city
tariff and the global catalog gate enabled. Disabling a city choice retains its
rates. Saving rates does not activate a new or explicitly disabled choice.
Unpriced types link to **Precios**; no tariff is invented.

These settings are **quoting eligibility**, not Mover inventory, a vehicle
reservation, dispatch availability, or a guarantee of service capacity.

Existing aliases and Mexico backup resolution select the applicable tariff city
first. City activation is then applied there. A resolved city with no eligible
trucks returns `CITY_TRUCKS_UNAVAILABLE`, not global rates or an AI recommendation.
Unrelated country/default resolution remains unchanged.

Existing saved estimates, sent agreements, operational assignments, and partner
vehicles are not changed. Only a new calculation or an existing recalculation
action reads current eligibility.

## Installation

The ordered migration `0083_city_truck_quoting.sql` adds the nullable
`quoting_enabled` bridge and resolves legacy NULLs to true. This preserves existing
city/tariff eligibility even when Publish adds the column before server startup.
New application tariff inserts explicitly write false. The migration also sets
the database insert default to false; repeat installation preserves all explicit
true/false selections.

The existing marker-verified loopback preview launcher prepares the same
migration, and production startup applies only this reviewed additive repair
transactionally before serving requests. Missing installation fails explicitly;
it never enables a global-truck fallback. No owner-run SQL is needed. The general
custom-migration safety restrictions stay unchanged.

Activation uses the city Settings permission contract, the selected platform
role, transaction-local actor context, city row locking, a shared catalog lock,
and an atomic audit event. It only updates activation and timestamps, never
tariff amounts. Identical repeat commands make no change or extra audit event.

## Focused verification

Run `npm run test:city-truck-quoting` and `npm run check`. The suite uses synthetic
databases, controlled providers, and the existing browser lock. Run remains
application + typecheck only.

## Owner's republish-and-click checklist

This implementation does not publish or change live settings. After merge,
when you separately choose to republish:

1. Open **Precios → Ciudades → Tipos de camión**. Confirm existing choices match
   the previous quote-eligible tariffs and the menu names the correct city.
2. In a city and truck you approve for this check, turn a choice off, save,
   close/reopen and reload. Check another city remains unchanged.
3. Open **Precios**: retained prices must still be present. Restore the original
   approved choice and verify the same prices remain.
4. Check an unpriced type cannot be activated and **Configurar precios** opens
   that city's editor. New rates require a separate explicit activation.
5. Confirm the **Camiones** explanation describes a global catalog gate.
   Do not toggle production catalog gates just to test this.
6. Check an existing saved estimate/agreement still displays its retained
   evidence. Only if you separately approve a real new calculation/provider call,
   compare a fresh public/assisted result with the city's selected types.

Do not empty a live city's fleet or modify tariff values for verification without
separate approval. The empty-fleet, global-gate, failed-save, permission, alias and
controlled-Clara paths are covered by the isolated suite.
