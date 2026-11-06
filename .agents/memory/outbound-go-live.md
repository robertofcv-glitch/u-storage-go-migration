---
name: Outbound go-live
description: Owner decision to run live outgoing services in production and the safety principle for anything queued before the switch.
---

Outgoing services (email, payments, messaging, CRM, workers) are live in
production. The owner asked for "whatever makes most sense for a live production
platform"; the original site is a retired relic.

- The global migration pause is preview/test-only; never put it back in deployed
  config. To stop one service, use that service's own setting, not a global pause.
- Work queued before the switch is history: retire it with a reason, never delete,
  never send, never send catch-up. Retirement is a fail-closed prerequisite for
  outbound, and retired items are terminal (later edits must not re-create them).
- Turning outbound on is not service activation: each service keeps its own
  credentials, approvals and release checks.

**Why:** a live platform must email customers, take payments and reply to
inquiries; the duplicate-message risk ended when the original site was retired.
A best-effort retirement would let old customer data leak out if it failed.

**How to apply:** the owner verifies by republish → status card → one test email
to self, never by queries.
