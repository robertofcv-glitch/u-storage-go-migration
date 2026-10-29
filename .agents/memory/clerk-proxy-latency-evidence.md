---
name: Clerk proxy latency evidence
description: Separate proxy-route localization, transport overhead and provider processing when investigating slow authentication.
---

Slow Clerk proxy endpoint metrics identify the affected path, not which part
of the upstream request consumed the time. Do not attribute all latency to
Clerk processing, or claim a local transport optimization resolves the whole
latency warning, without an upstream timing breakdown.

**Why:** An investigation localized a warning to session-token proxy requests,
but telemetry had no upstream tracing. Source inspection separately established
unnecessary connection setup; these are different levels of evidence.

**How to apply:** Make bounded transport corrections without caching session
responses or automatically retrying token operations. Verify connection reuse
and caller isolation with a synthetic upstream. Preserve TLS verification and
the existing edge-compatible Content-Length handling; passing those tests does
not establish a particular reduction in aggregate response time.
