---
name: Size-aware truck quoting rule
description: Durable rule for how item size constrains truck selection and how staff measurements apply.
---
Item size filters fleets; it never re-ranks them. A fleet is valid only if every oversized item has some truck in it that it fits. When items fit only complementary trucks, use a mixed fleet. The largest-truck fallback (plus the review flag) is only for items that fit no available truck.

The owner requires an estimate always, including when an item does not fit. They approved the standard estimate with review: largest eligible truck as the pricing baseline for a fit-nowhere item, clearly preliminary with possible price changes and unconfirmed transport. No invented surcharge. Staff review the transport solution before a firm offer. Do not treat an ordinary fleet-search limit as permission to withhold an estimate.

Staff-measured item dimensions change fit only, and only for saved inventory. Customer and chat input always uses category estimates.

**Why:** the owner wants trucks that actually fit the items and explicitly requires an estimate even when an item does not fit. Customers must not shrink trucks with self-declared sizes, and saved/sent evidence is never recalculated retroactively.

**How to apply:** any new truck-picking path must reuse the shared constraint and save a distinguishable methodology label.
