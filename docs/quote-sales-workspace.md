# Commercial quote landing workspace

The quotes landing page separates **Assisted sales & drafts**, **Received
quotes** (default), and a **read-only commercial stage reference**. English and
Spanish labels use the fixed commercial lifecycle, not the historical dispatch
catalog. The standalone historical settings route and its Settings authorization
are unchanged.

## Collections and navigation

- Received quotes include submitted public, partner and assisted requests.
  Verified read-projection stages take precedence over stale partial flags.
  True partial/draft records stay in capture. Historical labels never establish
  successful sending or payment.
- Accessible partial records remain reachable by their existing quote-detail
  route. Only records returned by the authorized assisted-drafts endpoint get
  the assisted resume/discard presentation. IDs are deduplicated; a submitted
  list record takes precedence over a stale draft response.
- List and Kanban consume the same filtered array. Kanban is not an editor.
  Unverified historical and unavailable-evidence records have a separate review
  bucket, never a guessed commercial stage.
- Search, submission attribution, current follow-up owner and stage filters
  survive presentation changes. Dashboard drilldowns set personal attribution,
  clear search/current-owner restrictions and select the corresponding stage
  subset. “Back to all quotes” clears these restrictions.
- CSV exports all accessible operations, including drafts, and explicitly does
  **not** apply this page's search, attribution, owner or stage selections.

## Personal summary contract

`GET /api/admin/quotes/sales-attribution` requires the existing active Quotes
module and staff authorization, not Analytics or Settings permission. It returns
only distinct current-caller `mine` IDs, `unknown` IDs and
`scope: "all_available_history"`. Under impersonation, staff submission credit
uses the caller/operator, consistent with assisted creation and staff commands.
It accepts no arbitrary employee filter.

This is a narrow read projection, not a new analytics report. It reuses the
funnel's immutable creator provenance and the opportunity timeline's event-time
actor classification. For submitted assisted sales, original `createdByAdminId`
establishes credit even after reassignment or a different employee finalizes.
Other submissions require the earliest recorded staff submission: activity,
commercial submission history, or a submission audit whose recorded actor is
provably staff. A generic audit `user` is staff only when it matches immutable
staff-creator provenance. Current staff roles, customer `userId`, current owner,
resends and later duplicate submission events never establish or rewrite credit.
Unknown actors and unattributed audit `system` defaults remain explicit unknowns.
No backfill or history mutation is performed.

The summary intersects personal IDs with the current submitted list:

- **Active** = New + In review + Sent to customer.
- **Won** = Confirmed.
- **Closed without win** = Cancelled + Lost.
- **Needs review** = unverified historical/unavailable commercial evidence.
- Total = Active + Won + Closed without win + Needs review.

Drafts are excluded. These are disjoint current-state counts over all available
history, not a conversion funnel or cumulative payment report. A paid
cancellation is currently closed without win; existing historical funnel and
revenue reporting remain untouched. Unknown attribution is disclosed separately,
not inferred as personal ownership. Read failures hide totals rather than
substituting zero. A successful empty response displays real zero totals.

The chart has numeric labels, tooltips and equivalent keyboard-accessible
stage-count buttons. Submission, discard and controlled commercial actions
invalidate relevant queries. Remounting the landing page refetches list and
attribution even with the application's infinite default query freshness.

## Verification and rollout boundary

Isolated tests cover data partitioning and attribution, database read failure,
active-role permissions, both languages at 1440/390/320px, list/board parity,
personal-vs-owner filters, chart/metric drilldowns, unknown/zero/loading/error
states, duplicate drafts and discard refresh. Existing assisted access,
discard, quote-detail and historical funnel regressions remain covered.

The normal preview remains authenticated. Rendered workspace verification uses
the isolated test-only identity/API harness; it is not evidence of a real Clerk
staff session or production rollout. No migration, outbound service, payment
command, role grant, guard release or production activation is part of this
change.
