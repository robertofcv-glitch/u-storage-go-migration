---
name: Unresolved quote first-stage policy
description: Owner-approved Nueva fallback for unverifiable historical stages, distinct from request failures.
---

If a quote's commercial stage cannot be validated from successfully loaded authoritative evidence, allocate its unresolved workflow classification to the first stage, Nueva, instead of leaving it stranded in historical review.

**Why:** The user explicitly requested and repeated this change after seeing the historical-review workspace.

**How to apply:** This supersedes the blanket historical-review-stage policy for unresolved submitted quotes. Preserve verifiable stages and original commercial/financial/service evidence; do not mistake failed API/evidence reads for a new quote or bypass obligation-specific safeguards. Keep drafts separate and make the first-stage review action work, not just the label.

Fallback initialization is a classification correction, not a new customer
submission. Keep it separate from submission/conversion evidence and retain
the original reporting cohort and employee attribution.

**Why:** Starting an old request's review today must not make it appear to have
been submitted today or earn duplicate sales credit.

**How to apply:** Apply this distinction to audit consumers, funnel reports and
future analytics whenever a saved historical request enters normal review.
Check personal sales attribution independently of funnel totals: a historical
reviewer can also be the original creator, which must not turn classification
initialization into submission credit.

The owner also requested that Nueva be saved permanently on eligible existing
quotes, not only projected when read.

**Why:** The user explicitly selected permanent persistence for eligible
historical quotes.

**How to apply:** Use a reviewed data-only backfill without skipping evidence
or schema safeguards. Preserve original dates/provenance and exclude
initialization revisions from new submission/sales credit. Confirm the actual
target and candidate snapshot before execution.
