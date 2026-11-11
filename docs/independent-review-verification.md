# Independent review approvals: click-through checklist

Use an editable **En revisión** dispatch quote in the isolated preview.
Do not send customer messages for this check.

1. In **Cliente**, change the contact email without saving. Its confirmation
   must be unavailable, but the draft must remain when visiting other sections.
   If contact preview fails, the same section-local restriction applies.
2. Open **Inventario y adicionales** and confirm the saved inventory. Open
   **Ruta y bodega** and confirm the saved addresses. Repeat in the opposite
   order on another eligible quote; neither requires approving Cliente.
3. For a reliably classified same-city saved route, there must be no
   **Guardar ciudades** barrier or compulsory city selection. In **Estimación**,
   recalculate from saved addresses/inventory without approving other sections.
4. In **Precio y fecha**, enter an eligible total and future appointment in the
   origin city's timezone. Save the agreement without first approving Cliente
   or Estimación. Original requested dates must remain unchanged.
5. Return to edited sections: unsaved contact, access notes and inventory
   must still be present and must not have been submitted by another action.
   A draft whose version became stale must retain its explicit conflict guard.
6. Visit **Vista previa y envío** and **Finanzas** advanced review: preparation
   and sending stay blocked by unsaved contact edits or incomplete required
   approvals. The advanced review's independent checkboxes and calculation
   remain usable from valid saved data.
7. Reload deliberately: saved approvals and the agreement must persist;
   unsaved drafts must not have been silently stored. Actual pending saves
   temporarily exclude conflicting writes. Genuine conflicts preserve edits
   and require explicit recovery.

Ambiguous/intercity routes still require applicable city review. A local route
does not waive configured pricing, timezones, appointment validity, operational
access, contractual terms, sourcing or final-send completeness.

## Evidence and environment boundaries

- **Existing merged source:** same-city classification and automatic local city
  context were already present. This change repairs parent-level eligibility
  and false preparation conflicts; it does not invent city mappings or change
  the commercial-contact database prerequisite.
- **Task branch:** the real parent regression covers unsaved/failed contact
  previews, both approval orders, preserved parent inventory/access drafts,
  calculation, agreement save, reload, conflicts, pending contact writes and
  advanced review. Database and route integration regressions exercise actual
  saved-city behavior and final-offer protections on disposable synthetic data.
- **Running preview:** application workflow restarted once with current source;
  city configuration returned HTTP 200. A read-only transaction against the
  launcher's explicit isolated loopback target classified both saved review
  quotes as local. The protected review endpoint returned HTTP 401 without
  a session; the screenshot showed the public landing page, not the signed-in
  review UI. Therefore the owner's particular signed-in quote response and the
  original stale-server hypothesis are **not proven** by this check.
- **Production:** not investigated or changed. No publication, production
  schema/data changes, replayed customer writes or customer messages.
