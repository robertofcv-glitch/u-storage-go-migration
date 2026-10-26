---
name: Unresolved quote first-stage policy
description: Owner-approved Nueva fallback for unverifiable historical stages, distinct from request failures.
---

If a submitted quote has no formal commercial stage, allocate its unresolved
workflow classification to Nueva, including when optional evidence schema is
unavailable. Evidence readiness must not force these quotes out of Nueva.

**Why:** The user repeatedly requested this after seeing historical review, and
again after the missing-evidence warning explicitly refused Nueva allocation.

**How to apply:** This supersedes the blanket historical-review-stage policy for
unresolved submitted quotes. Separate successful quote loading and workflow
placement from optional evidence readiness in list, detail, filters and Kanban.
Keep evidence warnings and strict mutation/payment/service guards; a Nueva label
is not proof of no obligations. Preserve verified formal stages, explicit
completed-stage proof requirements and drafts. A failed quote-list request is
still an error, not an empty/new record. Do not run a live backfill without its
existing target-specific approval.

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
