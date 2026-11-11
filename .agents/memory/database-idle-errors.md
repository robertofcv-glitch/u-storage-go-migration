---
name: Database idle connection errors
description: How to keep PostgreSQL idle transport failures from terminating unrelated requests.
---

PostgreSQL connection pools emit errors for idle connections outside the query promise. Every long-lived pool needs an `error` listener; the driver discards the broken idle client, so the listener should classify and report the event rather than retry a potentially non-idempotent operation.

**Why:** Without a listener, EventEmitter promotes an idle connection reset to an uncaught exception, which terminates the whole process and interrupts unrelated requests. The available incident logs showed a connection-reset crash but did not identify the peer, so this is a bounded hardening decision rather than proof that PostgreSQL caused that incident.

**How to apply:** Attach a safe structured listener when adding a long-lived pool, including feature-specific pools. Never include database error messages or connection details in logs. Preserve fail-fast behavior for other unexpected process errors; distinguish a reproduced idle-pool event from unproven historical provider attribution.
