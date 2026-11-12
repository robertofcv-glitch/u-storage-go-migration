---
name: City-local scheduling intent
description: Quotes, services, jobs and related dates should use their city's local timezone.
---

Quotes, services, job scheduling and dates related to a city should use that
city's local timezone.

**Why:** The user explicitly asked to ensure city-local time throughout the
platform, rather than rely on the timezone of whoever views or edits a record.

**How to apply:** Treat city-local scheduling as a cross-dashboard requirement,
not just a calendar display preference.

For moves between cities with different timezones, show pickup in the origin's
local time and delivery in the destination's local time, with clear labels.

**Why:** The user explicitly selected this intercity policy.

**How to apply:** Keep the location/timezone context of pickup and delivery
distinct; do not show the entire move using only the origin timezone.

Allow availability dates to be selected before either capture address is entered.
Origin, destination and valid availability are still required before continuing.
Keep the provisional date-only selection unchanged when resolving the pickup
timezone, and explain missing or invalid fields explicitly throughout capture.

**Why:** The user confirmed the pickup was blank and explicitly requested flexible
entry order, with all three requirements enforced on Continue rather than on the
calendar control.

**How to apply:** Do not invent an origin timezone for provisional dates. Once
the origin is known, validate against its local day and ask for a correction if
necessary instead of silently moving the selected dates.
