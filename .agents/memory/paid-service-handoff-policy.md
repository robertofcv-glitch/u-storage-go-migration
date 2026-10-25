---
name: Paid service handoff policy
description: Distinguish immutable sale confirmation from mutable operational assignment and historical outbound eligibility.
---

Keep confirmation-time fleet evidence separate from current operational
assignment. Customer confirmation must not promise a mover from an old outbox
snapshot; changes between enqueue and provider acceptance are legitimate.

**Why:** A paid sale can precede dispatch, and an accepted assignment can later
be released or replaced without changing the original commercial truth.

**How to apply:** Preserve the frozen commercial terms and original handoff
outcome; show actual current reservations separately. Queued messages should
state the paid sale clearly and qualify any historical fleet evidence.

Treat a service with no individually resolved personnel as pending staffing,
even when its declared required headcount is zero and the workflow permits a
vehicle-only assignment. Do not undo the paid sale to express this uncertainty.

**Why:** Zero declared headcount permits operational planning; it does not prove
that a vehicle has a driver or that a legacy crew record represents one person.

**How to apply:** Keep commercial confirmation, current unit occupation and
personnel readiness distinct. Existing legacy resource identities need explicit
individual review, not inferred headcounts or automatic team splitting.

Bind transactional confirmation eligibility to the outbound release scope at
intent creation, and suppress rather than replay intent when that scope changes.

**Why:** Later credentials or mailbox activation do not authorize historical
customer messages. A stable provider identity alone does not grant release.

**How to apply:** Commit intent only with successful service linkage. Retain
suppressed/ambiguous history and require separate review instead of creating
another service or another send identity.
