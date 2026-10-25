---
name: City review authority
description: Why configured-city selection is explicit and historical timezone evidence must remain frozen.
---

Use an explicit, reviewed configured-city selection when an address has no
authoritative relationship to a configured city. Do not silently substitute
fuzzy city-name matching or a geolocation lookup.

**Why:** Quote addresses do not establish a trustworthy configured-city identity,
and the approved scope excludes inferred historical mappings or a new API.

**How to apply:** City-local appointments need active, valid configured zones.
Calendar-day requests are not agreed appointments. Preserve frozen zones and
instants when today's configuration changes; review ambiguous historical evidence.

Do not fabricate a delivery appointment from duration, ETA, resource interval end
or free-text agreed hours.

**Why:** The existing commercial agreement supports one agreed pickup/start; the
owner's destination-local rule governs actual delivery appointments, not estimates.

**How to apply:** Show the destination timezone and the absence of an agreed
delivery appointment until a separately supported appointment workflow exists.
