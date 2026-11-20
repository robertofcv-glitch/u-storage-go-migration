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

Classify storage failures by the dispatch boundary, not SQLSTATE alone. An
unreadable prior attempt is not evidence that it never sent.

**Why:** Permission errors can happen both before provider dispatch and after
provider acceptance. Treating both as safely blocked can authorize duplicate
messages, while treating both as unknown hides actionable storage blockers.

**How to apply:** Require affirmative pre-dispatch evidence before reporting a
safe block. Preserve existing error types for shared callers, and reconcile
exact nested durable acceptance when the outer message transaction rolled back.

Internal quotation samples must retain source-cutoff policy without becoming
customer activity or commercial delivery evidence.

**Why:** Linking a self-test ticket to the customer's quote would make an
administrator-only sample look like a customer interaction; omitting all source
provenance would instead evade the mailbox's historical-source safeguards.

**How to apply:** Keep source eligibility separate from customer timeline
association whenever adding internal delivery or verification operations.

Keep exclusive provider-dispatch/switch locks separate from ordinary inbox reads.

**Why:** Concurrent staff refetches and read-only API requests can otherwise
produce transient lock errors that remain cached as an unusable conversation,
even after the successful staff action has committed.

**How to apply:** Serialize effectful dispatch, handoff, synchronization and
binding changes; allow authorized snapshot reads concurrently. Revalidate the
selected parent/recipients at the actual mutation boundary.

Payment follow-ups must avoid new payment demands while received funds or
unresolved payment evidence require Finance review, even if the balance is
not yet verified as fully paid.

**Why:** An unverified receipt is not proof of settlement, but sending a fresh
full-amount payment request during that uncertainty risks duplicate collection.

**How to apply:** Keep contact recording available while withholding payment
CTAs until the existing financial review resolves the evidence. Do not silently
subtract unverified declarations from the balance or treat them as settled.

Financial retirement decisions must use authoritative stored payment evidence,
not customer-facing readiness projections.

**Why:** A customer-safe view intentionally hid hosted payment URLs during a
readiness failure. Treating the missing visible URL as absence of an external
obligation could incorrectly permit commercial closure or reissue.

**How to apply:** When adding closure, reactivation or replacement actions, keep
display suppression separate from proof that provider links have been retired.
Missing readiness is uncertainty, not evidence that collection is impossible.

Version customer email renderers when changing presentation; retain the original
renderer for frozen revisions that already have durable delivery identities.

**Why:** Even a layout-only change changes the exact dispatch payload. Re-rendering
historical work with today's layout can invalidate a safe retry or misrepresent
what a customer previously received.

**How to apply:** Give newly prepared quotations the new renderer version without
rewriting existing snapshots. Preview, dispatch, retry and reconciliation must
agree on the renderer and exact PDF for the selected revision.
