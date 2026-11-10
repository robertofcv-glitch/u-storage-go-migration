---
name: SQL console cleanup delivery
description: Safe handling of SQL-console no-op behavior and stale editor contents.
---

For owner-run quote cleanup, a single PostgreSQL DO statement is an alternative to the transaction batch, not permission to remove any approval, snapshot, locking or protected-data guard.

**Why:** The owner's Production SQL console repeatedly showed no result for the full batch, while a simple SELECT succeeded. A single-statement equivalent passed isolated cleanup, denied-approval, changed-snapshot, preservation and recovery checks. The owner confirmed execution of the single-statement version, and read-only production checks confirmed its intended result. The console's underlying batch failure is not confirmed.

**How to apply:** Keep all writes and guards inside one atomic statement; never instruct the owner to execute deletes individually. Verify production results rather than inferring execution from a button click. An editor can display an empty or stale file even when filesystem checks show saved SQL; a browser refresh resolved that display issue.

Treat the Database panel's generic “Something went wrong” screen as an unknown
execution outcome, not evidence that SQL failed or rolled back.

**Why:** During the approved protection installation, read-only catalog checks
confirmed every reviewed definition was installed and retained records were
unchanged even though the console displayed that error. Retrying on the basis
of the panel alone could overwrite an already completed operation.

**How to apply:** Stop retries and independently inspect the exact expected
objects and preservation checks before deciding whether execution is still
needed. An instruction to select multiple statements for a transaction is not
an installation-success result; distinguish it from an editor crash.
