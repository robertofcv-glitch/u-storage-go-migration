---
name: Task approval boundary
description: Distinguishing chat review from actual background-task acceptance.
---

Do not substitute a generic chat approval form for the platform's task execution approval or claim that showing a task link produced a launch prompt. A stored draft record alone does not prove that the user's task board displays it.

**Why:** The user repeatedly requested the standard background-build approval. Their screenshot showed only a surfaced task link, and approving a generic plan-review form left the actual task in Drafts.

**How to apply:** Check actual task state before reporting acceptance or execution. When screenshots contradict stored task state, describe the discrepancy without asserting a cache, filter, or platform defect as its cause. Background task ownership remains the user's platform choice; disclose any inability to produce the expected chat controls, avoid repeated identical link presentations, and never create duplicate tasks merely to try to trigger a prompt.

Avoid making a task's completion depend on releasing code that is still trapped
inside that same incomplete task. Task forks reach main only after completion
and application of their changes.

**Why:** A production safeguard repair needed a new startup-isolation fix before
live installation. Requiring the live result before allowing that source to
reach main created a release dependency cycle, not another missing SQL approval.

**How to apply:** Explain the dependency early. Continue through an explicitly
authorized main-workspace patch or an owner-approved scope split. Never claim
production is fixed, mark unmet live checks complete, or ask for publication of
the task fork to work around the cycle.
