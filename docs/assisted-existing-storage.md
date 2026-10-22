# Assisted existing-unit assessment

Persisted measurements require `migrations/0023_assisted_existing_storage.sql`
through a separately approved schema rollout. The quote-loading compatibility
repair does not apply or authorize that rollout. Base quote reads and capture
readiness do not require these columns. Measurement detail/resume reads expose
`storageExistingMeasurementsAvailable: false` and omit the measurements when
either column is absent; they do not fabricate saved nulls or zeroes.
Entered measurements are rejected with `STORAGE_MEASUREMENTS_UNAVAILABLE`
(503) before saving other fields. Internal null resets remain safe without the
metadata schema. With both columns installed, values are read and written
explicitly in the quote transaction, preserving the migration's constraints.
New fields do not reuse suggested or selected rental-unit measurements.

The optional columns intentionally are not part of the base ORM quote table.
Do not use a broad schema push/diff to delete existing optional columns: retain
the reviewed migration as their schema authority. No database/schema changes
are required for the loading repair. See `docs/quote-loading-release-handoff.md`.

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
