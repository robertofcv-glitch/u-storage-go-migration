---
name: Bounded validation batches
description: Completing large named validation sets without exhausting the completion polling window.
---

Validate the task at hand and its directly affected regressions, not the entire
platform for every task. Keep the wider test commands available without making
every unrelated suite a completion requirement.

**Why:** The user explicitly instructed us to stop full-platform checks, scope
review to the task, and finish efficiently so completed work can be merged.

**How to apply:** Select relevant named checks, retain valid passing results,
stop superseded full-platform runs, and provide an audited task-scoped validation
explanation when completion would otherwise restart every registered command.
Do not skip the task's own checks or its relevant regression checks.

The automatic completion validator has an approximately 30-minute polling
window. A large set of groups sharing the browser lock can exceed it even
when no individual test hangs.

**Why:** A full run exhausted that window while successful groups finished and
others were still serialized behind the lock. The unfinished named groups
subsequently passed in smaller batches.

**How to apply:** Inspect command outcomes and running processes first. Run
unfinished named checks in bounded validation batches and retain every result.
Do not remove tests, relax authorization, or remove concurrency protections to
fit the timer. If avoiding a duplicate aggregate run at completion, give an
audited explanation that identifies the successful bounded validation runs.

Restored validation workflows can start again when a task resumes and queue
behind the same browser lock, even after the earlier bounded runs finished.
Stop duplicate workflow executions before running a focused repair check;
leave the registered validation commands and their locking intact.

**Why:** A focused check exhausted its timeout waiting behind automatically
restored, already-verified suites rather than executing a test.
