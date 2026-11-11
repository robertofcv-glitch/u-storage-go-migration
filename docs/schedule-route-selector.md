# Schedule context and route choice

## Contract

`shared/sourcingSchema.ts` defines the strict `manual | direct | bidding`
route command: command key, expected sourcing/review/commercial versions, route
and reason. Initial intent does not require a reason; changing existing intent
does. Receipts retain exact-payload replay, current staff authority is checked
before replay, and quote locking serializes competing administrators.

Choosing `manual` is **not** audited deferred-sourcing approval, partner
acceptance, offer-preparation authority or send authority. The separate manual
confirmation flow remains responsible for those business rules. This change
does not activate sourcing, send messages, install production schema or create
services, payments or resource holds.

Protected customer/financial/operational evidence and unresolved partner terms
still block route changes. Current bidding rounds require the existing explicit
fallback; the selector is not an invitation-retirement command. Accepted terms
remain protected even after expiry. Declined/cancelled history is retained.

## Read boundaries

The sourcing summary exposes the saved customer request, saved final appointment
when evidenced, authoritative route, versions and route-specific blockers.
Customer preferences are read-only and distinct from the Mover's proposed
interval and the single appointment editor in Precio y fecha. Calendar-only
dates are formatted without timezone conversion; missing clocks are unknown,
not midnight. City resolution uses the same source as the final review.

Missing/partial optional participation or launch configuration disables the
corresponding supply routes, not clean Manual intent. Missing obligation
tables/columns, unavailable protection reads or absent database guards never
prove there is no existing work. Commands fail closed; the UI either shows the
specific blocker or a retryable unavailable-read state.

## Recovery

The selector displays the authoritative saved route separately from a local
choice. Quote-scoped session drafts preserve edits when switching quotes and
reloading. Definitive version conflicts preserve the choice/reason and require
comparison before rebasing. Network errors, HTTP timeouts and server errors
retain the exact command key and payload; another route cannot be chosen while
that result is uncertain. A local discard action is available only when no
uncertain command remains.

## Focused verification

- `server/sourcing.integration.test.ts`
- `server/sourcing.browser.test.ts`
- `server/sourcingReadAvailability.integration.test.ts`
- `server/sourcingCompatibility.integration.test.ts`
- `server/sourcingBidding.browser.test.ts`
- `client/src/components/quote/FinalQuoteReview.browser.test.ts`
- `client/src/components/quote/GuidedReviewFlow.browser.test.ts`
- `server/services/finalOffers.db.test.ts`
- `shared/reviewPreparation.test.ts`
- `npm run check`

Run database/browser checks through the isolated test runner and browser lock.
These checks do not establish real-account, production or cross-browser
activation evidence. No separate review step or appointment editor was added.
