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

For moves out of a bodega, offer the customer an optional size disclosure using
the selected U-Storage branch's scraped sizes and manual m² entry. Estimated
height is optional; skipping the entire disclosure must not block the quote.

**Why:** The user requested an optional way to cross-check the existing bodega
size against the inventory to help select the right truck.

**How to apply:** Keep origin-unit measurements distinct from a new rental,
persist the information when supplied, and retire it on branch/direction
changes. Use area and height only as a review signal; truck sizing remains based
on inventory weight and volume. Never substitute a generic size catalog or
claim the scraped listing proves ownership or current availability.

**How to apply:** Verify the chosen identity against the current official catalog
and service policy. Reject unavailable or invalid selections explicitly rather
than substituting a nearby branch. Report unavailable rental listings honestly
without treating them as evidence that an otherwise valid branch is invalid.
