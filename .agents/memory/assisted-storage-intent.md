---
name: Assisted existing bodega sizes
description: Salesperson measurement requirements and limits of scraped warehouse sizes
---
For an existing customer bodega, show sizes from the selected warehouse's scraped
listing and let the salesperson overwrite the size. Ask for floor area in square
meters and estimated height in meters, rather than asking for cubic meters.

**Why:** The user explicitly requested selectable scraped sizes with manual area
and height entry because those are the measurements salespeople can provide.
The user requires the rented bodega's size to be recorded whether the client
selected it or the commercial team entered it; a temporary UI estimate is not enough.

**How to apply:** Keep customer-provided existing-unit measurements distinct from
suggested/new rental units. Describe returned scraped sizes as partial listings,
not a full catalog, ownership lookup, or confirmed availability.

An explicitly chosen official branch is the customer's endpoint, not a hint for
another nearest-address search. Branch eligibility and rental availability are
separate facts.

**Why:** Existing-unit assessment and scraped size choices concern that particular
warehouse; an address-search result cannot establish or change the customer's
branch identity or ownership.

**How to apply:** Verify the chosen identity against the current official catalog
and service policy. Reject unavailable or invalid selections explicitly rather
than substituting a nearby branch. Report unavailable rental listings honestly
without treating them as evidence that an otherwise valid branch is invalid.
