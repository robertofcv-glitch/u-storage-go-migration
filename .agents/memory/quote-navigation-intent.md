---
name: Quote navigation intent
description: Why the commercial quote sections use separate sidebar destinations.
---

Keep Venta asistida, Cotizaciones and Etapas de cotización as separate sidebar
destinations, not renamed tabs or vertically stacked versions of the old panels.
Keep the assisted capture wizard's existing address independent of its landing page.

**Why:** The user explicitly chose separate sidebar entries rather than renaming
tabs or stacking their contents. This is navigation work, not approval to change
quote lifecycle or commercial rules.

**How to apply:** Preserve this separation during future sales-workspace changes.
Share data projections and existing permissions rather than copying workflows.

Place Resumen comercial in its own first section under Ventas, rather than
embedding the commercial overview in the operational Sales pages.

**Why:** The user asked to move the summary to a new top Sales section and
"leave the rest of the workspaces for work and not summaries."

**How to apply:** Keep commercial summaries together and retain working actions,
lists and filters on the other Sales pages. This does not request a redesign of
other workspace families or changes to commercial calculations.

Visual refreshes are Sales-first, not approval to redesign every internal
workspace or the quote capture/detail workflows.

**Why:** The user explicitly chose Sales first and excluded other dashboards.

**How to apply:** Keep Sales presentation changes scoped to its destinations;
do not generalize them across the shared dashboard shell without separate scope.

Venta asistida is only for starting a new assisted quote and displaying the
capture flow after starting. Do not restore draft/started-quote management,
discard-availability checks or diagnostics to that section.

**Why:** The user said that functionality was replaced by Cotizaciones under
Iniciada and asked to "loose the rest" from Venta asistida.

**How to apply:** Keep existing quote management and continuation in
Cotizaciones → Iniciada. Removing the duplicate interface does not mean
deleting saved quotes or disabling capture persistence.

Back controls should return to the actual previous in-app URL, preserving its
query/filter state, rather than always navigating to a hard-coded section.
Destination shortcuts should not be presented as back controls.

**Why:** The user corrected the assisted capture button that always opened
Cotizaciones and explicitly requested a "true back button url based as all
back buttons should be."

**How to apply:** Preserve the originating in-app destination across capture
route changes and browser Back/Forward restoration. A section visited after
leaving capture is not a new launch origin for that existing capture session.
Handle direct entries with a safe contextual fallback and do
not accept arbitrary external return URLs. Keep wizard step-back distinct
from leaving a page.
