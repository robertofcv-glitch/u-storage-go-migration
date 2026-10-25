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
