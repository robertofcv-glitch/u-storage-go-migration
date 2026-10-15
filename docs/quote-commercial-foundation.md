# Guarded commercial lifecycle foundation

This is additive application/schema work. It does **not** authorize a production
cutover, backfill historical customer rows, activate financial policies, or send
anything to a customer/provider.

## Contract

Commercial state is separate from the retained workflow/dispatch fields:
`submitted_new → under_review → sent → confirmed`, with `cancelled` and `lost`
outcomes. `draft` is outside the funnel; null state is historical and requires
evidence reconciliation. Old decision stages remain readable, not required steps.

The shared payment predicate requires a positive final offer total, a verified
collection with verification timestamp, at least the full total, the same quoted
currency, and a collection pinned to the current offer revision. Acceptance,
assignment, receipt upload, a deposit, waiver or deferral cannot confirm a quote.
Sales confirmation does not require mover assignment.

The server's commercial command endpoint accepts an expected quote version and
an idempotency key. A changed request cannot reuse a key. Lost requires a reason
and no recorded funds or uncertainty. Reopening requires a reason, no unresolved
financial/operational obligations and invalidates the prior offer version.
Legacy transition endpoints require the same command version/key.

Quote and scope-table database triggers enforce the evidence gates even on
legacy/general mutation paths. Commercial scope is locked after sending.
Audit inserts share the mutation transaction; a failed audit aborts the change.
The append-only audit records safe scalar changes and changed-field markers,
never contact fields, notes, addresses, receipts, or hosted-payment links.
Request identity is transaction-local, not retained on a pooled connection.

Original operator provenance, current follow-up owner, owner at first send and
owner at confirmation remain distinct. Snapshot timestamps distinguish an
explicitly unassigned owner from a snapshot that has not happened yet.
Marketing attribution remains independent.

## Continuous confirmation invariant

Confirmation freezes the original payment's amount, currency, verified timestamp,
status, offer/service linkage, provider/evidence references and other economic
fields. The parent service cannot be deleted or relinked. The quoted financial
total, currency and revision cannot be rewritten after confirmation. Parent row
locks serialize source-evidence edits with confirmation; the quote guard also
rechecks full payment on same-stage writes, not just on entry to Confirmed.

These protections survive paid cancellation through the immutable confirmation
timestamp. Ordinary payment/outcome endpoints return an explicit 409 for changes
to confirmed evidence. Retries remain no-ops and audit-only note edits are allowed
without re-confirming a cancelled service. They do not rewrite the original
payment. The service UI disables economic edits and explains the restriction.
Refunds/corrections must use the separately approved finance workflow with their
own durable records and preserved obligations, not overwrite the original
verified collection or silently downgrade a confirmed sale.

## Paid cancellation handoff

Generic stage edits cannot cancel paid quotes. The `cancel_paid` command requires
a current immutable `quote_cancellation_authorizations` record, a pinned approved
policy version, reason code, explicit retained refund obligation, matching quote
version and super-admin actor. It never changes collection/refund facts.

The commercial endpoint exposes only a matching authorization to its approver;
the admin control applies it as a distinct action. **This foundation does not
mint financial approvals or invent refund amounts.** The planned payment/expiry/
closure workstream supplies the policy approval process and its authorization
records, as well as provider deactivation/refund execution and operational
cancellation. Until that process supplies valid approval evidence, paid
cancellation fails closed. Downstream code must not expose direct authorization
table writes to ordinary quote admins.

## Explicit development setup and historical inventory

1. Review `migrations/0017_quote_commercial_foundation.sql` with the other additive
   migrations against a disposable database first. Drizzle schema export/push
   alone does **not** install PostgreSQL functions or triggers.
2. Run `node scripts/run-isolated-tests.mjs shared/quoteLifecycle.test.ts
   shared/workflowStages.test.ts server/services/quoteLifecycle.db.test.ts`.
   The database integration test explicitly installs the migration in an
   isolated synthetic database and exercises direct-write guards, audit
   atomicity, ownership, stale/idempotent commands and paid cancellation.
3. After separately authorized development schema setup, run
   `npx tsx scripts/quote-lifecycle-dry-run.ts`. The script forces read-only
   transactions, performs no DDL/data writes and emits only quote IDs, raw stages,
   evidence-based candidate classification and ambiguity/reason counts.
4. Unknown statuses, historical completed/confirmed labels without verified
   current-offer money, missing submission evidence and conflicting cancelled
   paid records stay `needs_review`. Review the record-level report explicitly;
   there is no automatic backfill or apply mode.
5. Production inventory/migration/activation requires the separately reviewed
   rollout process. Do not run these custom migrations on production or add a
   startup hook. Historic raw statuses, attribution and financial facts must not
   be bulk rewritten.

Review/final-send validation, commercial policy settings and financial approval
workflow, stage-specific redesign, full analytics rollout and TOKU remain the
already planned downstream workstreams.
