---
name: Durable delivery policy
description: Recovery tradeoffs and approval boundaries for migrated provider operations
---

Treat timeout, missing provider identity, stale messaging claims and
provider-accepted/local-persistence failures as ambiguous acceptance, not evidence
that another send is safe. Do not claim exactly-once Gmail or Twilio delivery
without a reliable provider idempotency/lookup contract.

**Why:** Retrying an accepted but locally unrecorded request can duplicate real
customer messages; metered provider probes cannot reconstruct copied history
from counts. Conservatively parking uncertainty is safer than blind resend.

**How to apply:** Keep stable intent identity through client errors/reloads.
Reconcile ambiguous operations with authorized provider evidence before changing
their eligibility. Include provider target/mapping scope in CRM identity, require
a reviewed unique External ID, and bind release approval to exact payloads.
Credentials, new creation dates and successful synthetic transports are not
release authorization. Retain durable operation/callback evidence on rollback.

Keep exclusive provider-dispatch/switch locks separate from ordinary inbox reads.

**Why:** Concurrent staff refetches and read-only API requests can otherwise
produce transient lock errors that remain cached as an unusable conversation,
even after the successful staff action has committed.

**How to apply:** Serialize effectful dispatch, handoff, synchronization and
binding changes; allow authorized snapshot reads concurrently. Revalidate the
selected parent/recipients at the actual mutation boundary.
