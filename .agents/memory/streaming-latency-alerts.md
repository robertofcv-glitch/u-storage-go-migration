---
name: Streaming responses and latency alerts
description: Long-lived SSE connections count as request latency in deployment monitoring.
---

Keep server-sent event connections short (a few seconds) and let EventSource
reconnect, rather than holding a response open for minutes.

**Why:** Deployment p95 latency treats an open stream as one slow request; a
browser-held policy stream produced a >300 s p95 alert with no real slowness,
and open streams keep autoscale instances busy for idle tabs.

**How to apply:** Bound each stream below the 3 s alert budget, advertise a
retry delay, and on the client compare the last revision seen instead of
refreshing on every reconnect.
