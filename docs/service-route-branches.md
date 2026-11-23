# Sucursales in service preparation

## Open-and-click check

1. Sign in with Operations or Customer Care preparation access, then open
   `/admin/dashboard/services/8791219d-fa5c-41ce-b137-fe871f388f05`.
2. Open **Preparación → Ruta y accesos**. Each endpoint shows its linked
   official branch by name and address, or an explicit missing/loading/error/
   unresolved identity message. A retained historical branch is labelled
   **Referencia del acuerdo original** when it cannot be resolved in the catalog.
3. Click **Elegir sucursal** below either populated address. Browse or search
   the official catalog without deleting the address. Opening, searching and
   closing do not change or save anything. If the catalog fails, use
   **Reintentar**; the saved address remains intact.
4. Only if an operational replacement is intended, select the correct branch
   and click **Guardar sección**. Reload and reopen **Ruta y accesos**: its
   branch name/address should remain, and the opposite endpoint should be
   unchanged. Typing and selecting Google addresses remains available.

No SQL or technical setup is required for this check. Do not select a branch
merely because its address text looks similar: identity must come from saved
selectors, frozen storage context or an explicit staff choice.

## Evidence and boundaries

The reported ID was not found by bounded read-only checks in either available
development or production database. Its actual payload and signed-in page were
therefore **not directly verified**, and no branch was assumed for it.

Synthetic isolated tests exercise legacy move-in/move-out/transfers, older
operational route shapes, explicit clears, populated-input browsing, catalog
loading/failure/retry, unresolved identities, permission restrictions and
save/reload. Real service commands are tested only against disposable fixtures.

Validation is limited to `npm run check`, `npm run test:service-preparation`
and directly affected route/command regressions. Legacy approval test expectations
were aligned with the existing local preparation contract without restoring
retired controls. Authorized staff can still correct a completed preparation
before departure; saving the correction retires affected reviews and completion
through the existing server path.

Only the operational preparation copy changes when staff save. Accepted
commercial evidence, booked price and appointment remain unchanged. Existing
version checks, authorization and route-dependent review invalidation remain
in place. No backfill, reservation, publication or paid route lookup is involved.
