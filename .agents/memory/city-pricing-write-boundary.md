---
name: City pricing write boundary
description: Approval limits for restoring city price persistence and verifying live rate changes.
---

Restoring city-pricing saves is a narrow exception to general read-only
protection, not permission to enable other configuration, change formulas, or
reprice existing quotes.

**Why:** The requested recovery explicitly forbids disabling migration safety,
activating fresh launch, borrowing account/quote write authority, or automatically
applying screenshot values. Failed persistence must be distinguished from AI
ignoring a successfully saved rate.

**How to apply:** Keep implementation/tests, publication and verified production
saving separate. Before a live save, obtain confirmation of the actual target and
exact intended changes. Do not automatically recalculate historical quotes or
make unapproved live metered provider calls. Retesting should use the browser;
the user must not be asked to run SQL.

The owner confirmed that the Ciudad de México 10-ton truck base rate should
be **22,400 MXN**, not 224,000 MXN.

**Why:** The owner explicitly confirmed the intended amount after reviewing a
production estimate inflated by the saved rate.

**How to apply:** This confirms that specific rate correction, not a change to
other tariffs, fleet-selection priorities, or historical quote estimates.

For now, Estado de México pickups (including Nezahualcóyotl) use the current
Ciudad de México tariff until service-area definitions refine this boundary.

**Why:** After approving CDMX pricing for Nezahualcóyotl, the owner expanded the
interim rule: "for now state of mexico is considered part of mexico cty".

**How to apply:** Keep this pricing-only: it does not authorize metropolitan
service coverage, infer contractual/calendar cities, extend the same mapping to
other states, or reprice saved quotes. A country-only "México" does not establish
Estado de México. Read current CDMX rates rather
than maintaining a second copied tariff.

Mexico's backup rates and fees must read the current Ciudad de México tariff;
CDMX is an explicit alias for Ciudad de México, including after a postal code.
Configured tariffs for other cities and other countries remain independent.

**Why:** The owner requested the Mexico City rates as the backup after an
abbreviated CDMX pickup silently used cheaper legacy country defaults.

**How to apply:** Read current city truck rates and city fees together, rather
than copying a second price list. This is pricing authority only, not inferred
service coverage or appointment-city authority. Do not automatically reprice
historical quotations.
