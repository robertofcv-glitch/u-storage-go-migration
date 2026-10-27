---
name: Drizzle correlated projections
description: Correlated subqueries in single-table selected SQL can lose outer column qualifiers.
---

Explicitly qualify outer-table identifiers inside correlated SQL projections.
Do not assume interpolating an ORM column preserves its table qualifier there.

**Why:** Drizzle's single-table selection rendering removed outer qualifiers
inside a membership-status subquery. PostgreSQL then resolved an unqualified
identifier against the inner membership row, returning plausible but wrong
association statuses. Email-only invitation cases passed while user-ID
memberships failed.

**How to apply:** Test both inner user-ID matching and invited-email matching
against an actual database. Inspect emitted SQL when correlated selected
expressions behave differently from ordinary WHERE predicates.
