---
name: Shutdown safety
description: Preserve accepted HTTP responses without reopening worker admission or releasing live claims.
---

Let already-admitted HTTP requests finish during shutdown, but do not reopen
background-worker admission to make those requests succeed. Keep HTTP and
worker draining concurrent under the existing total shutdown budget, and
never unlock a still-running worker merely because that budget expired.

**Why:** HTTP requests and durable workers have different lifecycles. An idle
worker set does not mean clients have finished; permitting new workers while
draining could instead introduce external side effects beyond that budget.

**How to apply:** Exercise idle-worker/active-HTTP and active-worker/finished-HTTP
cases separately. An admitted request denied new worker execution should finish
its controlled response rather than lose its connection.
