# Confirming saved route addresses

In **Ventas → En revisión → Ruta y bodega**, review the saved origin,
destination and linked storage information. **Direcciones confirmadas** records
an explicit acknowledgement of the current route evidence. Opening the route
editor does not confirm or modify anything.

Access notes are retained and displayed when present. **Editar accesos** opens
their existing values; cancelling restores the saved notes. Unknown access
facts remain unknown. Operational floor/elevator/parking/entry documentation is
still required before preparing an offer, not before acknowledging addresses.

Valid saved configured cities are reused. Reliable, unambiguous address/branch
city resolution can be explicitly acknowledged with the route. Missing or
invalid cities require endpoint-specific recovery before estimation/scheduling;
an address acknowledgement cannot supply missing city/timezone authority.
Configuration loading failures have retry guidance and cannot be mistaken for
missing addresses.

Material address, branch, reviewed-city or access changes retire affected
confirmation/calculation evidence. An unchanged route-editor save preserves it.
Sent offers and frozen appointment evidence retain their existing protections.

## Owner's republish-and-click checklist

After this change is merged and included in an owner-approved release:

1. Open an editable **En revisión** quote with saved contact, route and inventory.
   Confirm **Cliente**, **Ruta y bodega**, and **Inventario y adicionales** without
   changing their saved values or adding a call comment.
2. Reload and move between sections. All three confirmations should remain
   checked. The last four steps must still depend on their actual actions.
3. In **Ruta y bodega**, check that the addresses and any linked bodega/notes are
   visible without blank access forms or city reselection for valid saved cities.
4. Open **Editar ruta**. Both addresses must be prefilled. Change a value and
   cancel: the saved route and check remain unchanged. Save without editing:
   confirmation also remains unchanged.
5. Make a real route correction and save. Only affected evidence should need
   renewal; customer and inventory checks should remain valid. Confirm again.
6. Open **Editar accesos**, edit and cancel, then edit and save. Cancelling must
   preserve saved notes/checks; a material saved note must retire the route check.
7. For a genuinely unresolved city, confirm addresses without inventing a city.
   Estimation/date agreement must remain unavailable until the correct configured
   city is selected and saved. An unavailable city service must show retry
   guidance, not describe a missing address.
8. Repeat at narrow width or enlarged zoom, using Tab/Space/Enter. With read-only
   permissions or a concurrent edit, look for an adjacent explanation; a failed
   save must preserve edits without displaying a new successful confirmation.

No database queries, customer communications, provider activation, or production
data repairs are needed for this checklist.
