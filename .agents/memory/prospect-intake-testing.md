---
name: Prospect intake test isolation
description: Keep contact fixtures independent when newly saved leads become durable local profiles.
---

Use distinct contact data for unrelated intake test cases; reserve shared phones
and repeated emails for cases that deliberately test matching or ambiguity.
Do not weaken conservative matching just to preserve a fixture's old assumption
that saving a lead creates no local user.

**Why:** Once intake persists local profiles, reusing one synthetic phone across
unrelated leads correctly produces duplicate warnings or review-required
contacts in later cases. Older account-count expectations can also confuse a
new local profile with an authenticated account.

**How to apply:** Keep deliberate retry/concurrency fixtures identical, isolate
unrelated cases, and assert both durable local association and lack of ownership,
identity mapping, company creation or unsolicited delivery.
