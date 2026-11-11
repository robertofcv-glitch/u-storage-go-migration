---
name: Metered read retries
description: Explicit-retry policy for route lookups and other paid read operations when switching query keys.
---

Keep completed failures as explicit outcomes when a metered read promises
manual retry, not just as error-only query state.

**Why:** TanStack Query can refetch an error-only query on key changes even
with infinite stale time, disabled focus/reconnect refetch, and disabled
mount retry. Switching away and back is not owner authorization to spend
another provider call.

**How to apply:** Cache an explicit failure result under the saved input
identity, expose manual retry, and test failed-key → another-key → failed-key.
Never treat the retained failure as successful data or fabricate metrics.
