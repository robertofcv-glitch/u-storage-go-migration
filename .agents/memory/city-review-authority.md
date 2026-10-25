---
name: City review authority
description: Automatic origin calendars, reviewed appointment cities, and immutable timezone evidence.
---

Moving-availability calendars should infer the origin city from entered pickup
addresses or selected branches, without asking customers for a separate city.

**Why:** The user explicitly said the origin-city field troubles customers
unnecessarily and should be inferred from the addresses/destinations.

**How to apply:** Resolve reliable origin evidence against active configured
cities with valid zones. Do not substitute the destination, browser timezone,
fuzzy matches or ambiguous cities. Changing addresses must retire stale origin
evidence without rewriting selected calendar-day strings.

Keep reviewed configured-city authority for contractual appointments and
historical mappings. Calendar inference is not approval to rewrite commitments.

**Why:** Requested availability days are not agreed appointments, and historical
addresses alone do not authorize a new configured-city identity.

**How to apply:** Preserve frozen zones and instants when configuration changes;
review ambiguous historical evidence separately.

Do not fabricate a delivery appointment from duration, ETA, resource interval end
or free-text agreed hours.

**Why:** The existing commercial agreement supports one agreed pickup/start; the
owner's destination-local rule governs actual delivery appointments, not estimates.

**How to apply:** Show the destination timezone and the absence of an agreed
delivery appointment until a separately supported appointment workflow exists.
