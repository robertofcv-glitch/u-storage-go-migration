---
name: Bounded validation batches
description: Completing large named validation sets without exhausting the completion polling window.
---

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
