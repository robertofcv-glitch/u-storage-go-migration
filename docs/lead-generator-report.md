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

## Earlier summary implementation and safe partial reads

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

Consequently that inspected inherited source could not provide a verified live
cohort/ranking at that time. Those prerequisites could produce the same generic
unavailable branch; they do **not** identify the dependency, request or target
behind the owner's screenshot. The running task preview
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

## Commercial report incident verification (2026-11-03)

### Current evidence, not a historical diagnosis

- The configured `Start application` workflow runs `npm run dev:launch`.
  That launcher chooses the loopback rehearsal only after checking its prepared
  dataset/rehearsal digests and `fresh_launch_state` marker. All application pools
  retain that startup-selected target; the inherited URL is not used by this
  running preview. This is not production verification.
- The report-specific read-only catalog/SELECT check on that marker-verified
  preview returned `ready`, with no authored missing/unreadable dependencies.
  Prior investigation also successfully called the actual report service there
  with a synthetic viewer, with attribution, finance and outcomes available.
  A synthetic viewer is **not** an authenticated owner session.
- The currently available preview application logs had no matching real
  report failure. An unauthenticated report request returns 401; the screenshot
  browser redirects the protected page to the public landing page. Neither
  provides access to the owner's session or active role.
- Isolated authenticated route tests use synthetic provider identities, real
  application authorization and a disposable database, not the owner's account.
  They verify a permitted selected role, request audit context, healthy and
  genuine-zero metrics, schema failures, refresh recovery and role revocation.
  Browser fixtures verify bilingual rendering and in-flight session retirement.

No current query/runtime blocker was demonstrated on the preview, so no schema,
grants, history, metrics or transaction authority were changed as an alleged
incident fix. Real owner-session recovery must not be claimed from the synthetic
checks.

### Deployed-request evidence and approved development repair

Later in the investigation, newly received deployment logs established two
actual requests to `/api/admin/quotes/lead-generator-report` returning 503:

| UTC time, 2026-11-03 | Generated request reference | Database category |
| --- | --- | --- |
| 19:53:01.938 | `cfd59be7-91a3-4d31-be18-902653ef638a` | `42P01` |
| 19:56:50.789 | `7b8cbac9-9406-45c8-a114-f94a960c0634` | `42P01` |

The handler is behind authentication, admin and selected-role authorization.
Reaching its report-error catch establishes that those requests passed those
guards, but does not identify the account or prove either request produced the
original screenshot. The old logger omitted the authored report stage, so these
records do not name the missing table. In the current authored service, a
missing-table error escaping the report corresponds to mandatory evidence (the
cohort/attribution projection); optional table errors return partial coverage.
The deployed source revision and exact failed query were not independently
source-matched. Do not present that inference as a recorded query-stage trace.

Deployment metadata confirmed a successful, public autoscale build. Its startup
logs show `accountMode: existing-platform`, unlike the local marker-verified
preview's `fresh-launch` mode. This confirms a different runtime context, not
the physical database identity. Production catalog access was initially refused.
On the next authenticated interaction, read-only inspection became available:
the agent completed it without asking the owner to execute SQL.

The managed production catalog showed that **`quote_audit_events` was absent**.
All other authored mandatory report columns were present and readable. Together
with the correlated route's `42P01`, this establishes a concrete mandatory
prerequisite failure consistent with the authored attribution query, rather
than a hypothesis based on an unrelated source database. It still does not
identify which account produced the original screenshot, source-match the
deployed build, or constitute a successful real owner-session retest.

The same schema-only inspection of development found that table absent there
as well. An unchanged release therefore could not be claimed to repair the
schema mismatch. Both targets also lack the optional `quote_payment_receipts`,
`quote_finance_events`, `quote_service_completions` and
`service_physical_completions` tables, `quote_offer_revisions.snapshot`, and
`service_collections.offer_revision_id`. Those remain separately approval-gated.

The owner explicitly approved a **development-only audit-table addition**:

- Added only `public.quote_audit_events` and its `quote_audit_quote_time` index
  to the managed development database, matching the existing reviewed
  `shared/quoteLifecycleSchema.ts` declaration and the table/index portion of
  `0017_quote_commercial_foundation.sql`.
- No existing tables or records were modified, removed, copied or backfilled.
  No finance/completion prerequisites, grants, functions, triggers or feature
  activations were installed. The general read-only/outbound safeguards remain.
- The actual report service then succeeded on that development target under
  request audit context with a synthetic viewer. Attribution was available;
  finance and outcomes were unavailable, confirmation/performance stayed null,
  and rankings were suppressed. No customer records or business counts were
  printed. This was not an authenticated owner-session UI test.
- A subsequent read-only catalog check confirmed the audit table present in
  development and still absent in production. Production was not modified or
  published by this task.

This task prepares the existing supported schema-diff release path; it does not
install production schema using a build/startup hook or a custom production
migration script. Only the approved additive table/index change is intended.
Do not accept unrelated rename/drop suggestions or overwrite production data.
After a separately controlled release, the agent should verify production
catalog readiness and the permitted live report request, without requiring the
owner to execute queries. Do not claim live recovery before that verification.

`scripts/inspect-commercial-report-mandatory.sql` remains a schema-only
diagnostic for the agent, not an owner action. It returns authored names and
availability/SELECT booleans only. Missing dependencies still require
target-specific approval; the owner approval above does not authorize further
development changes or any direct production mutation.

### Safe support workflow

Every report service invocation receives a server-generated opaque support
reference. A mandatory failure returns it with 503; a partial report includes it
under `coverage.supportReference`. Both error and partial-coverage UI show it as
“Referencia de soporte” / “Support reference”. A healthy retry retires it.
The incorrect Relok kicker is removed in both languages; the existing page
title, focus target, full-width Sales layout and U-Storage Go shell remain.

`lead_report.failed` logs include:

- support reference and the independently generated HTTP request ID, when
  invoked through a request;
- an authored stage for the clock, attribution projection, individual finance
  or completion read, savepoint setup, or outer transaction;
- the stage's **candidate** authored table dependencies (`reportDependencies`),
  not a claim that every listed table is missing;
- bounded allowlisted nested error classifications and account mode;
- an opaque `databaseTargetReference`, shared with `server.started` for that
  process's startup-selected database. This is randomly generated, not a URL
  hash or database/host name. It groups one runtime's evidence but cannot prove
  that two restarts used the same physical database.

Errors are recorded at the failed read, before rollback can replace their
classification. Optional savepoint failures retain healthy sections and use null
for unavailable evidence; mandatory attribution failure stays explicitly
unavailable. If both optional sections fail, a schema/access reason is not
overwritten by a generic dependency reason. Logs never include SQL, parameters,
database messages, error-provided identifiers, account/customer/session IDs,
credentials or business metrics.

To investigate a new incident, first match the UI support reference to its
request ID, stage and runtime startup reference. Verify the actual running
workflow's target selection. Then run the authored readiness checker **only on
that approved target**, comparing its column/SELECT evidence with the stage's
candidate dependencies. Do not infer a particular missing column from a code,
apply blanket migrations, grant privileges, or substitute zeros. A target that
needs schema/privilege repair still requires target-specific approval.

Focused checks additionally cover diagnostic privacy, nested classifications,
original-error preservation, missing mandatory tables/columns, optional finance
and outcomes, correlated references, healthy retries, bilingual heading removal,
mobile widths and account/role/session isolation.
