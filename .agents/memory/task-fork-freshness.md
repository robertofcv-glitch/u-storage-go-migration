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
