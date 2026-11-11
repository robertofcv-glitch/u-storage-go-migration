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

## Interactive saved driving route

Opening **Ruta y bodega** loads a native Google Map beneath the saved endpoint
cards. It draws the Google Routes driving polyline, fits the whole route, and
distinguishes **O / Origen** from **D / Destino** (including saved warehouse
names). The Google map remains interactive and retains Google's attribution.
Distance and driving time come from the same Routes response as the geometry.

**Salida de referencia** shows the actual date, time and IANA timezone used by
the existing future weekday 08:00 traffic baseline. Before 08:00 on a weekday,
this can be today. The timezone is the existing `America/Mexico_City` baseline,
not an inferred appointment timezone. This is estimated driving time only:
not loading/unloading time, coverage approval, a truck-specific route or a
promised service appointment. Viewing or retrying never recalculates a price.

The authenticated read uses only saved quote endpoints; client-supplied
waypoints are rejected. It enforces the existing staff quote-viewing checks,
including draft/discard protections, independently of management actions.
Google work runs outside the review read/save paths with a 10-second provider
timeout, a bounded in-flight pool, identical-request coalescing, an IP request
limit, and a five-second hash-only provider cooldown. No route geometry is
stored in the database or server response cache. Browser memory retains matched
outcomes for reuse while reopening the step, with five-minute inactive-query
garbage collection. Both failed and successful outcomes require explicit retry
instead of polling. Refreshing the page can perform a new lookup.

A saved material route change immediately hides the old map and metrics while
the saved review catches up; old responses cannot replace the current quote's
route. Draft and cancelled address edits do not change it. Route geometry is
never copied into frozen offers or historical estimates.

Missing saved endpoints, no driving route, quota limits, provider failure,
server configuration and browser Maps loading/authorization are separate
states. The separate browser key is `VITE_GOOGLE_MAPS_API_KEY`; the server uses
its existing Routes credential. Never put the server key into browser code.
Missing or restricted browser configuration uses the shared map loader's
Secrets/configuration guidance. Browser-map retry does not repeat Routes work;
quota failures explicitly advise waiting before retry.

### Owner's republish-and-click map checklist

After merge and a separately approved release:

1. Sign in with an authorized staff account and open a saved **En revisión**
   quote. Expand **Ruta y bodega**. Check a real street-following route, distinct
   O/D markers, warehouse names where applicable, Google attribution, and
   distance/driving-time summary.
2. Check the reference date, **08:00** and displayed timezone. Pan/zoom the map.
   Confirm no appointment or loading/unloading duration is implied.
3. Close and reopen the step. Keep **Editar notas**, **Ajustar direcciones** and
   **Direcciones confirmadas** independently usable; viewing the map must not
   change saved confirmations, price, quote version or offer history.
4. Draft an address correction, then cancel. The saved route must stay the same.
   Save a real address correction: the old map/metrics should disappear and
   then be replaced. Quickly switch quotes or steps during loading; no earlier
   route should reappear on the current quote.
5. Repeat on a narrow phone viewport and with keyboard navigation. The summary
   must be readable and focusable; controls and attribution must remain usable.
6. If browser Maps configuration fails, read its separate configuration message
   and retry the map only after the approved configuration is repaired. No
   route/metrics should be fabricated for a Routes failure. A quota message
   requires waiting before manually retrying the route.

No production publishing, Google Cloud changes or live customer messages were
performed for this implementation. Automated tests use synthetic Routes
responses, native Maps constructor mocks, isolated PostgreSQL and paused
outbound services. They prove polyline/marker construction, complete bounds,
cleanup, stale-result rejection, duplicate suppression, explicit failure retry,
responsive sizing and commercial non-mutation; they do **not** prove real
Google tiles, attribution rendering, HTTP-referrer approval or live quota.
