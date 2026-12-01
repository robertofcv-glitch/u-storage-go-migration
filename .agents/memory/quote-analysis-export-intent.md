---
name: Quote analysis export intent
description: Owner's completeness requirement and the evidence boundary for download auditing
---

Quote CSVs are analytical datasets, not just exports of the visible list columns.
Retain current stage, price range, final-price evidence, loss reason codes and
their complete written explanations, even when the result is large.

**Why:** The owner explicitly prioritized having all business information for
thorough analysis over keeping the CSV small.

**How to apply:** Do not silently truncate notes or narrow the export to card
summaries. Preserve distinctions between raw and current stage, currencies and
financial evidence, and keep related records from multiplying quote totals.

Download audit collection is independent of a history screen. Server response
completion is not proof that someone saved or opened the file.

**Why:** The owner requested a record of who downloaded exports without requiring
a visible history feature.

**How to apply:** Attribute server-observed export actions to the authenticated
caller and distinguish preparation, completion and interruption honestly.
