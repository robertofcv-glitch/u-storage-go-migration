---
name: Frozen review evidence
description: Compatibility boundary when review fingerprints acquire new evidence.
---

Version expanded review evidence rather than interpreting every historical offer
with the newest fingerprint shape.

**Why:** Adding a field to a hashed group changes its identity even when the
historical quote itself has not changed. Applying that shape retroactively
would make an immutable, successfully sent financial commitment appear stale.

**How to apply:** Preserve the historical evidence shape for unchanged frozen
offers. New reviews may adopt expanded evidence, and actual material edits must
still invalidate preparation and require a fresh reviewed revision.
