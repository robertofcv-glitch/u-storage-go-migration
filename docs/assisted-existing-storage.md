# Assisted existing-unit assessment

Apply `migrations/0023_assisted_existing_storage.sql` through an explicitly
approved schema rollout **before** releasing this code. It has not been applied
to production by this task. The two nullable columns keep legacy drafts readable.
New fields do not reuse suggested or selected rental-unit measurements.

Sales operators choose a floor area from the selected branch's scraped listing
or enter square meters themselves, and enter/edit estimated height in meters.
Returned listings are a partial sample, not a complete warehouse catalog or
proof of customer ownership or availability. A returned height may prefill the
editable estimate; if only capacity is reported, height is derived as capacity
divided by area. With neither, height must be entered manually.

Fit compares current inventory volume with area × estimated height. This simple
estimate makes no allowance for gaps, aisles or occupied space and is not a
packing guarantee. Missing/nonpositive inventory volume is unknown, not empty.
An insufficient estimate does not block the moving quote or create rental intent.
Move-outs do not require destination measurements.

Isolated browser/server checks use synthetic data and do not prove completeness
or freshness of the real scraped provider, nor authenticate a real staff session.
