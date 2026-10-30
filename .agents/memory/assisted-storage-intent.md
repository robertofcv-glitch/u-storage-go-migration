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

Apply the existing-destination measurement and qualified fit experience to
public guests, signed-in customers and embedded/partner customer capture as
well as assisted sales. Require positive area and estimated height at submission,
while keeping old drafts readable so missing evidence can be supplied.

**Why:** The user now explicitly authorizes customer-facing parity, superseding
the earlier decision to preserve public capture behavior during assisted work.

**How to apply:** Share capture and persistence, not staff permissions,
allowance exemptions, creator identity or assisted acquisition tags. An
unfavorable fit remains guidance, never a moving-quote prohibition.

Existing-bodega completion must be fixed in production; development-only
readiness is not the requested outcome.

**Why:** The user corrected the development-preparation framing: “i just
ewant this to be fixed in propduciton”.

**How to apply:** Keep production recovery as the completion criterion. Explain
release/access blockers directly rather than asking the user to choose a
development-only outcome. This does not override target-specific schema,
production-release or task-fork safeguards.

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

Apply the same optional move-out disclosure to assisted operators, using
operator-appropriate language. Compare the declared moving inventory for
consistency, not destination fit or an assumption that the origin must be full.
A low comparison may mean a partly empty bodega, partial removal, or missing
items; ask for review without treating it as an error or increasing the truck.

**Why:** The user explicitly distinguished move-out inventory review from
move-in estimated fit, including partial occupancy and partial removal.

**How to apply:** Treat any numeric caution threshold as disclosed display
guidance, not a commercial rule or a truck-sizing input. Keep current inventory
evidence separate from stale or operational capacity requirements.

**How to apply:** Verify the chosen identity against the current official catalog
and service policy. Reject unavailable or invalid selections explicitly rather
than substituting a nearby branch. Report unavailable rental listings honestly
without treating them as evidence that an otherwise valid branch is invalid.

Support bodega-to-bodega moves, including rental of a destination bodega, and
compare origin and destination sizes within that experience. Ask for both sizes
only on the screen where the client chooses whether they want a bodega or
already have one, not earlier.

**Why:** The user explicitly requested transfers, size comparison and this
placement of the measurement questions.

**How to apply:** Keep each endpoint's identity and measurements independent;
the earlier move-out-only rental restriction must not prevent renting a
destination unit in a two-bodega journey. Preserve optional origin disclosure
and the post-submission boundary for external rental actions.

For transfers, preserve the historical meaning of single-branch records rather
than reinterpreting them as two-unit moves. New endpoint evidence may extend the
existing nullable snapshot; it does not authorize installing destination
measurement columns or rewriting historical commitments.

**Why:** Transfer support was approved with nullable compatibility and an explicit
ban on unapproved production schema changes. Existing destination measurements
still have their separately approved rollout boundary.

**How to apply:** Keep receipt rental authority tied to the independently saved
destination. Treat the legacy direction/branch as a compatibility projection,
not proof that an unchanged origin's evidence should be discarded.

When an endpoint changes, retire inherited facts but preserve valid replacement
measurements and rental choices explicitly supplied in that same save.

**Why:** Assisted and public drafts can save endpoint selection and its details
atomically; treating all supplied evidence as stale silently loses the new
branch's data and its optional rental handoff.

**How to apply:** Test changing the endpoint and entering its evidence in one
request as well as changing the endpoint without supplying replacement facts.
