---
name: SQL console cleanup delivery
description: Safe handling of SQL-console no-op behavior and stale editor contents.
---

For owner-run quote cleanup, a single PostgreSQL DO statement is an alternative to the transaction batch, not permission to remove any approval, snapshot, locking or protected-data guard.

**Why:** The owner's Production SQL console repeatedly showed no result for the full batch, while a simple SELECT succeeded. A single-statement equivalent passed isolated cleanup, denied-approval, changed-snapshot, preservation and recovery checks. The owner confirmed execution of the single-statement version, and read-only production checks confirmed its intended result. The console's underlying batch failure is not confirmed.

**How to apply:** Keep all writes and guards inside one atomic statement; never instruct the owner to execute deletes individually. Verify production results rather than inferring execution from a button click. An editor can display an empty or stale file even when filesystem checks show saved SQL; a browser refresh resolved that display issue.
