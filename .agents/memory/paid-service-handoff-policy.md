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

Treat missing accepted-offer fields as unknown rather than filling them from a
later live quote, profile, inventory or uploaded file. Preserve historical moves
without automatically assigning numbers or manufacturing missing moves.

**Why:** The owner's move-identity scope explicitly excludes historical creation
and numbering backfill, and requires the original agreement to remain distinct
from current contact, operational assignment and approved amendments.

**How to apply:** Freeze new agreement references before acceptance; retain
explicit legacy gaps and require separate target-specific approval for optional
historical assignment. Programada proves booking, not an appointment or fleet.

Keep manual Programada closure in the normal administrator stage-changing
interaction, not a separate service-creation or Finance-only journey.

**Why:** The owner explicitly requested the same stage-moving interaction used
elsewhere, while retaining existing financial eligibility rather than changing
payment policy.

**How to apply:** Any alternate stage-control experience must still create and
link the operational service through the authoritative booking contract. Never
substitute display-only placement or require finalized dispatch as a booking
prerequisite.
