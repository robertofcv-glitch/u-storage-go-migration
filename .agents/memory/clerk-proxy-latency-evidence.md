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

Normalized endpoint metrics identify a route family, not necessarily a specific
HTTP method or handler. Do not carry a previous alert's attribution into a new
window without comparing the current endpoint evidence.

**Why:** A later slow-response window implicated quotes and Clara while token
proxy latency was stable; the quote route family did not distinguish reads
from writes.

**How to apply:** Correlate method-specific structured request logs when
available. Describe source-confirmed optimizations separately from measured
incident causes and aggregate improvement.

Compare request counts alongside percentiles before interpreting a warning.

**Why:** Sparse windows can be dominated by a few successful handlers. A
route-local source inefficiency is actionable without proving that it explains
the whole percentile change.

**How to apply:** Validate the exact optimization with disposable-data evidence
(for example, query counts and unchanged results). Do not turn that result into
a measured latency reduction or a single-cause attribution.

Confirm the active handler with an HTTP-level test before optimizing a route
found by source search; an earlier authentication router can shadow a legacy
compatibility handler with the same URL.

**Why:** Optimizing an unreachable duplicate removes no work from the measured
request, even when the source-level duplication is genuine.

**How to apply:** Assert storage/query call counts through the full middleware
stack. Preserve independently derived company membership when testing staff-role
revocation; those are separate authorization inputs.

Treat an upstream socket's inactivity timeout as different from an end-to-end
authentication request deadline.

**Why:** A successful session-token proxy request remained open for about 108
seconds despite a configured socket timeout. Socket queueing and a response
that keeps emitting data are not bounded by an inactivity timeout alone.

**How to apply:** Bound the whole request, including queue and response-body
waits; cancel only that caller's upstream work and never automatically replay
an uncertain token operation. Preserve length-delimited proxy responses and
test queued expiry, trickled bodies, client disconnects and concurrent callers.
