# Lead-generator overview: contract and rollout

## Report contract

`GET /api/admin/quotes/lead-generator-report` requires an authenticated, active
staff caller with the selected-role `module:quotes` permission (or wildcard).
The caller comes from the authenticated operator, including under impersonation.
Arbitrary employee, customer, owner and timezone query parameters are rejected.
The report contains aggregate metrics and necessary employee IDs/names, not
emails, customer contacts, quote IDs, raw histories or broader drilldown grants.
Responses are `no-store`; browser queries are scoped to session, account,
impersonation, selected role and permissions. Refresh/error states retire the
old report rather than presenting stale data as current.

The default is this calendar month in **America/Mexico_City**; last month and
inclusive custom calendar dates use the same zone. The database supplies one
observation time in a read-only repeatable-read transaction. Date boundaries are
local midnight converted to UTC, end-exclusive at the next day's midnight.
This is a submission-date cohort observed through that time, not confirmations
that happened within the selected period.

One moving request is one lead. Drafts, inventories, storage rentals, repeated
submission events, resends and reopens do not add leads. Distinct genuine
requests from the same customer remain separate. The earliest durable
submission establishes the cohort; creation time is **not** substituted for a
missing submission date. Undated submitted records are disclosed outside the
cohort, never silently inserted into the current month.

### Independent identities

- Generation: immutable assisted creator, or the earliest verified event-time
  staff submission. A role-typed submission event may resolve its generic
  database audit only with an exact quote/revision match.
- Booking salesperson: original owner-at-confirmation snapshot, **not** the
  payment verifier, payment recorder, processor or current follow-up owner.
  Newly successful payment commands also retain this independent identity and
  offer binding in the existing finance event payload.
- Unknown evidence stays unknown. Current roles/ownership/contact matches are
  never used to backfill history. Staff display identity missing a usable name
  remains a distinct unresolved-staff segment instead of exposing an email.

The internal evidence contract retains both identities; this page displays and
ranks **only the generator**. No closer leaderboard or financial formula is
introduced. The existing funnel and its approved UTC/history semantics are
unchanged.

### Verified conversion and outcomes

Confirmation reuses the full-payment/acceptance contract: successful durable
`payment.confirmed` command evidence, or reconstructible reviewed-offer or
legacy collection evidence using the existing shared payment predicates.
Labels, uploads, deposits and unverified timestamps alone cannot earn a
conversion. Unknown historical confirmation evidence is counted for review.

Historical verified confirmation survives a later cancellation or refund.
Current confirmed, verified successful performance, and cancellation after
confirmation are disclosed separately. Successful performance must match both
commercial completion and immutable physical service evidence. `Cerrada`
does not add another conversion. No cancellation revenue, commissions,
net-sales calculation or rewards/penalties are introduced.

### Reconciliation examples

Ana generates two requests, one later confirmed by Beatriz and cancelled:
Ana has 2 leads, 1 verified confirmation, 50% conversion and 1 subsequent
cancellation. Beatriz receives **no generation credit** from closing it.
Another generator with 1 confirmed request shares Ana's rank even if their
lead count or conversion differs. Name/ID ordering only makes ties stable.

If employees generate 7 dated requests and unattributed/non-staff segments add
2 more, overall team leads are **9**, not 7 and not 11. Employee confirmed
counts plus excluded-segment confirmed counts equal overall confirmations.
The personal section is a subset, never added to team totals. Unresolved
staff is an additional mutually exclusive segment.

A successfully read person with no generated requests has 0 leads, 0
confirmations, **0% · No leads yet**, and no fabricated rank. Team results and
peer ranking remain visible. The first-lead action uses the existing assisted
capture URL and a server create-access check matching its actual authorization
and persistence-readiness rules.

## Diagnosed summary error and safe partial reads

The old personal summary downloaded `/api/admin/quotes` plus all-history
attribution and depended on broad optional quote projections. Its sales-result
read also applied transaction settings after the request's initial audit query.
The new overview uses a dedicated minimal projection and BEGIN-time snapshot
options. It does not download customer quote history, drafts or closer results.

If financial evidence fails, readable lead counts remain visible, confirmation
metrics are null, and no complete ranking is displayed. Completion evidence
can fail separately while confirmed counts remain useful. Missing cohort or
attribution dependencies fail the report explicitly with 503; authorization
failures remain 403. A failed dependency never becomes an empty personal count
or a complete-looking ranking.

### Target-specific prerequisites

A **read-only** check on the inherited source target on 2026-10-29
(America/Mexico_City) found missing or unreadable attribution, finance and
completion dependencies, including:

- `quote_audit_events`
- `quote_payment_receipts`
- `quote_finance_events`
- `quote_service_completions`
- `service_physical_completions`
- `quote_offer_revisions.snapshot`
- `service_collections.offer_revision_id`

Consequently the inherited source cannot yet provide a verified live
cohort/ranking. This is a prerequisite failure that can cause the screenshot's
unavailable state, not a verified zero-history person. The running task preview
uses a separate marker-verified local database; its readiness must not be
inferred from the inherited source. A separate read-only schema/privilege check
of that isolated preview passed with no missing report dependencies. No
production target was queried, no new
migration was applied, and no data repair or historical attribution backfill
was done.

Use `node --import tsx scripts/check-lead-generator-readiness.ts` against an
explicitly approved target to list only authored missing/unreadable schema
identifiers. It reads schema/SELECT privileges, not customer data.
Use its `--isolated-preview` option to check the separately prepared loopback
preview after verifying the same dataset/rehearsal marker used by startup,
without inheriting the source URL or changing configured environment variables.
A ready schema alone does not prove its historical evidence coverage or trigger
installation. A separately approved rollout must review the relevant existing
commercial/final-offer/finance/service migrations and guards, including
`0017`, `0018`, `0020`, `0062`, and `0063`, rather than applying all migrations
blindly. Existing source-read-only and outbound controls remain in place.

## Verification

The isolated synthetic checks cover generator/closer separation, repeated
events, immutable assignment credit, ties, customer-repeat requests, local
date boundaries, cancellation/completion, payment predicates, unknown history,
reconciliation, genuine zero/empty data, selected-role revocation, schema
failures, optional-column independence, bilingual mobile/keyboard navigation,
date controls, in-flight account changes, stale-refetch retirement and gated
first-lead navigation. Hosted real-user sessions and production evidence
coverage require separately authorized target checks.
