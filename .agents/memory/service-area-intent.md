---
name: Service-area approval boundary
description: Owner-required same-city geography and independent rollout/booking safeguards.
---

Prefer Google Maps' native polygon editing controls, not a newly invented
editing toolkit, especially for approved and excluded addresses.

**Why:** The user explicitly asked to leverage what Google already provides
and confirmed that native handling is key for approved and excluded addresses.

**How to apply:** Keep native editable polygons for vertex and midpoint
gestures. Limit application controls to the pending draw/close/cancel workflow;
do not introduce a replacement GIS toolkit without a new request.

When coverage is configured and successfully checked, both endpoints must be
inside the same active city's published service area. Intercity geography is
future-facing and must stay off unless separately approved; permitting geography
does not approve intercity operations.

**Why:** The owner explicitly separated geographic eligibility from pricing,
dispatch and operational readiness.

**How to apply:** Never infer operational boundaries from Google municipal
names, branch radius or drive time. Coverage activation, real boundary approval,
production schema changes and publication remain separate approvals.

City polygons supplement the existing branch proximity and booking restrictions;
they do not replace or relax them.

**Why:** Replacing the proximity rule requires separate owner approval.

**How to apply:** Keep geographic and branch/availability errors distinct. New
boundaries may affect editable quotes but must not retroactively rewrite frozen
offers, paid bookings, contractual city or timezone evidence.

Missing coverage configuration or errors retrieving coverage must not block
quote capture. Continue without claiming geographic verification; Commercial is
the fallback review.

**Why:** The owner explicitly instructed: "if coverage is not set then ignore it"
and "if error retrieving coverage then we don't require it", because the
commercial team is the fail-safe.

**How to apply:** Make optional coverage lookup failures non-blocking in public
and assisted capture, estimation, and quote revalidation. Preserve actual
successful outside-zone/intercity denials, mandatory branch and pricing rules,
authentication and operational approval. Administrative boundary publication
and map authorization remain separate, strict concerns.

An unavailable lookup for one endpoint must not erase an independently
established geographic denial for the other endpoint, including an official
warehouse selected by ID.

**Why:** The missing/unavailable-coverage allowance is a Commercial fallback,
not permission to select a warehouse known to be outside a valid active polygon.

**How to apply:** Keep unresolved addresses distinct from known outside points.
When valid published geometry is available but the address's city is unresolved,
retain polygon filtering of warehouse options; do not claim city verification.
