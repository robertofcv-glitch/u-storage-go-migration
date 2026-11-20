---
name: Task fork freshness
description: A merged prerequisite can be available in tracking refs but absent from an already-running task's working tree.
---

Treat task status and working-tree freshness as separate facts. Before integrating
a newly merged prerequisite, compare the current head with the configured main
workspace tracking ref and inspect the actual prerequisite implementation.

**Why:** A prerequisite's merged status does not automatically refresh an
already-running task's working tree.

**How to apply:** Verify the actual prerequisite code against the current main
workspace before implementing an integration. Preserve its guards, evidence and
newer behavior when resolving overlap; task status alone is not evidence that
the integration has been built or verified.

Recheck the current source when completion validation contradicts an earlier
local pass: completion can synchronize an overlapping, newly merged prerequisite.

**Why:** City-local appointment requirements reached the task's working tree at
completion, after older offer fixtures had already passed. Earlier passing
evidence did not measure that updated contract.

**How to apply:** Inspect the merged implementation before changing a failing
assertion, adapt fixtures to its real requirements without weakening guards, and
rerun the affected integrated packet against the current tree. Do not combine
pre-merge passes with post-merge passes as if they measured one revision.

Task-local database preparation is not proof that the current main workspace's
managed development database received that preparation. Verify its actual schema
and the Publish diff independently after merge.

**Why:** A merged bodega repair reported task-local development preparation, but
the current main development and production databases still lacked the measurement
fields. Retry handling alone could not unblock saving.

**How to apply:** Inspect the actual managed development schema before promising
release readiness. Keep loopback preview, task-local, main development and
production evidence separate; only the reviewed Publish diff establishes what
managed production will receive.

## Inherited uncommitted changes

A task fork can also start with another piece of work's uncommitted edits already in the working tree. Completing the task commits everything, so unrelated code is reviewed (and rejected) as part of the task.

**Why:** a documentation-only task was rejected because inherited payment code and a migration were swept into its completion commit.

**How to apply:** run `git status` before the first edit; before completing, compare the diff against the base and restore files the task did not touch to the base version (the main project keeps its own copy).
