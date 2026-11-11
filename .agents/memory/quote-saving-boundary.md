---
name: Quote saving approval boundary
description: Why restoring quote capture must not globally release migration write or outbound protections.
---

Repair quote capture separately from authentication and full commercial launch.
Do not disable migration mode merely to restore the quote builder. (The general
read-only protection was later retired by owner decision; see live-saving-policy.md.)

**Why:** The owner approved preparing a quote-saving repair after successful
authentication repair exposed a separate contact-step blocker. That approval
preserves existing data and excludes outbound delivery, payments and background
activation; it is not approval for the full commercial/finance migration set.

**How to apply:** Keep quote writes request-scoped and revoke access for detached
work when the response ends. Preserve ownership, session-proof and audit checks.
Treat next-publish preparation, production execution and real-provider verification
as separate evidence. Inspect live schema rather than assuming a publish applied
all previously prepared migrations.

Validate saving repairs against existing-platform mode, not just a fresh-launch
preview. Narrow-writer tests that force a read-only general pool remain useful as
isolation/outage robustness checks.

**Why:** Preview and production deliberately have different write policies.
The existence of a database object does not prove that a request's connection
is authorized to write it.

**How to apply:** Verify allocation, insertion, rollback and request lifetime
under production-like restrictions. Keep synthetic test evidence separate from
real signed-in production verification.

Keep separately approved existing-bodega measurements outside base quote ORM
selection/default insertion as well as required saving readiness; check their
capability explicitly, and reject unavailable measurement persistence atomically.

**Why:** An optional rollout's two absent columns can otherwise make every saved
quote unreadable and block unrelated capture even when no measurements are used.

**How to apply:** Preserve the optional migration as schema authority; do not
allow broad schema reconciliation to delete already-installed optional metadata.
An unavailable capability is not a saved null value or approval to migrate.

Keep basic quote visibility independent from unapproved commercial/finance
schema activation. If evidence dependencies are incomplete, show saved quotes
with an explicit unavailable-evidence marker and require review; do not infer
sent/paid states, return an empty list, or auto-run the full financial migration.

Apply the same distinction to optional commercial review screens: preserve
available saved details with an explicit read-only setup state, not fabricated
empty offers or verified financial status.

**Why:** Routine review-screen reads otherwise turn a known optional-schema gap
into database exceptions and repeated health alerts. A successful partial read
must not grant preparation, editing, sending or payment authority.

**Why:** The admin list's read-only commercial projection depended on newer offer
columns even for quotes with no offers, so saved submissions became invisible
despite working quote persistence.

**How to apply:** Check read capabilities explicitly. Keep complete-schema
evidence evaluation and all mutation/payment guards strict; propagate unexpected
database failures rather than treating every failure as unavailable evidence.

New optional draft metadata must not add required columns to the fully selected
quote row before its rollout has been approved.

**Why:** Quote visibility and the scoped saving-readiness check both inspect the
complete ORM quote shape. Adding an uninstalled column would break unrelated
reads or block quote saving, even when only a new staff action needs it.

**How to apply:** Keep separately rolled-out closure/history metadata behind an
independent capability check. Install its database guards explicitly; an ORM
schema push alone is not feature readiness. Read-only safeguards still apply.

When moving optional metadata outside the base ORM table, inspect every direct
insert/update path, especially final submission. Explicitly hydrate and persist
that evidence inside the same transaction before freezing the draft.

**Why:** An ORM update can silently omit properties absent from its table mapping.
Checking draft saves alone does not prove the final submission's latest origin
was persisted.

**How to apply:** Test new evidence that arrives only at final submission and
verify the stored row, not merely a successful response. Missing prerequisites
must not acknowledge requested detailed origin evidence as saved.

Do not extend an earlier hash-approved startup repair to install newly required
capture dependencies. Reconcile new schema gaps only through a separately
approved, non-destructive supported Publish flow.

**Why:** The owner explicitly separated preparing the prospect-schema repair
from production changes and excluded new runtime/build DDL, live-data replacement
and historical backfills.

**How to apply:** Treat loopback preview, managed development and production as
different schema targets. Block capture when mandatory dependencies are missing;
do not silently omit prospect capture or infer production readiness from tests.
Publish compares managed database catalogs, not an isolated preview or the ORM
source alone. When post-merge intentionally skips the restored managed target,
preparing that target needs its own bounded approval; do not change the global
migration policy to make an already-correct schema export take effect.

Recheck the current catalogs even when an earlier handoff reports development
preparation complete. Treat the earlier report as historical, not proof that
Publish currently has the required source schema.

**Why:** A later code publish still failed quote readiness; fresh inspections
found the required additions absent from both managed query targets despite an
earlier preparation report.

**How to apply:** Reconcile current read-only catalog evidence, live readiness
and the actual deployment database association before recommending another
publish. Preserve the target-specific approval boundary.

Do not call the live quote-saving issue fixed on task merge or successful
Publish alone. Require a complete production schema recheck, live application
writer readiness, and an authorized persisted save/retry verification.

**Why:** The user explicitly asked to ensure the missing pieces are fixed after
the repair task and republish, following repeated code updates without a working
live save.

**How to apply:** Keep development preparation, publication and verified live
capture as separate outcomes. Do not replay a customer's failed submission or
lift outbound safeguards to verify saving.

Treat optional detailed origin history as independent from base quote
availability; a partial rollout can expose existing history without granting
protected-write authority.

**Why:** An origin-tracking rollout made saved quotes, assisted drafts, metrics
and saving depend on an uninstalled optional field. Installing that field merely
to suppress read failures would conflate incident recovery with feature approval.

**How to apply:** Preserve legacy origin attribution and any installed modern
history. Keep missing evidence explicit, require the complete reviewed protection
for new history writes, and separate source/build tests, actual preview reads and
real signed-in published recovery. Never promote a partial installation into
write readiness or migrate a target just to restore basic quote visibility.

Distinguish deterministic submission validation from an ambiguous save outcome.
An estimate based on a route is not evidence that the required inventory exists.

**Why:** An empty assisted inventory could reach final review, where the server
correctly rejected submission but the client reported an unconfirmed save.
That wording sent the employee toward retries rather than completing the draft.

**How to apply:** Share inventory eligibility between capture and finalization,
block progression with a specific correction, and preserve the existing draft.
Keep uncertain-outcome recovery for transport/server ambiguity; never turn a
validation failure into a successful submission or a replacement quote.
