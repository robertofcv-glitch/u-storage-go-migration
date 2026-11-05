# Allocation and final customer pricing: synthetic acceptance

## Implemented behavior versus release evidence

This is an additive integration of the existing sourcing and exact-offer systems,
not a second booking, pricing, payment or dispatch system. No production quote
(including RK-000036), account, resource, provider, outbound policy or launch flag
was changed. Synthetic names below are fixtures, not new live companies.

No new schema is needed: persisted route choice uses existing `final_review`
metadata; confirmation authority and exact job/terms identity are retained in
append-only `sourcing_commands` and administrator activity. Existing guarded
migrations `0064_direct_sourcing.sql` and `0065_sourcing_bidding.sql` remain
prerequisites. No automatic migrations, launch activation or backfill is added.

## Reproduce without SQL

Run from the project terminal:

```sh
npm run check
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs \
  server/sourcing.integration.test.ts \
  server/sourcingBidding.integration.test.ts \
  server/sourcingCompatibility.integration.test.ts \
  server/sourcing.browser.test.ts \
  server/sourcingBidding.browser.test.ts \
  client/src/components/quote/FinalQuoteReview.browser.test.ts \
  server/services/finalOffers.db.test.ts \
  server/services/quoteFinance.db.test.ts
QUOTE_COMMERCIAL_MATRIX_ONLY=true flock -x .local/state/browser-validation.lock \
  node scripts/run-isolated-tests.mjs server/quoteWorkspaces.browser.test.ts
```

The runner provisions disposable UTF-8 databases and closes them afterward;
it never reads restored/live business data. Browser checks render the real
components against synthetic HTTP fixtures. Transport success is injected, not
a real email, customer or provider call. The owner need not run these commands
or database queries to assess the behavior; they are supplied for reproducibility.
The bounded workspace check covers review/completed at 1440 and 320 pixels in
ES/EN. It does not claim the unrelated full workspace editor,
payment and accessibility matrix passed: that broader check exceeded its existing
420-second timeout after the compact-summary regressions were corrected.

### Internal direct allocation

The end-to-end fixture uses **1160 MXN customer total** (1000 subtotal, 160 tax,
0 fees) and **700 MXN separately reviewed partner compensation**. The bidding
fixture compares a **1000–1600 MXN preliminary range** with a **2100 MXN bid**.
These numbers and the fixture's tax amount are explicit synthetic inputs, not
new platform rates, markup, cost or tax policy. Future windows/expiry are generated
by the fixture; the reproducible command does not depend on reusing a live date.

1. Open a submitted synthetic dispatch quote in **En revisión / In review**.
2. Choose **Asignación directa / Direct allocation**; the recorded route survives
   a reload. The bidding editor is not another active alternative beside it.
3. Review the job, preliminary low–high range/currency and city-local window;
   select the existing eligible internal profile. Enter explicit reviewed partner
   compensation, terms and validity. No bid or round is created.
4. Save the independently entered customer total and its existing subtotal,
   ancillary, tax and fee breakdown in the preparation editor. It is labeled a
   saved draft, not a sent or agreed customer offer. This works with a pending
   Mover response and without payment instructions or payment authorization.
5. Review the exact pending internal packet, acknowledge its terms, enter a
   meaningful note and click **Confirmar términos internos / Confirm internal
   terms**. The audit identifies the actual administrator and internal company;
   membership is null. Selection alone never performs this action.
6. Review the combined readiness summary. Missing customer price, required review,
   Mover acceptance, expired/stale scope, permissions and setup are independent
   blockers. An accepted company is not a vehicle/crew reservation.
7. Save any remaining reviewed offer details and explicit payment configuration;
   prepare the exact saved price, then explicitly send that revision. PDF, email
   and payment binding use the same immutable revision. Partner compensation and
   internal confirmation notes are absent from the customer snapshot.
8. The database journey asserts one source under retries, one injected send, no
   sale/service from selection or administrator confirmation, no service from
   customer acknowledgment alone, and one service only after verified required
   full payment. Real vehicle/person assignment remains a separate Operations
   action using its existing eligibility, availability and conflict checks.

### External direct allocation

Use the same direct route and saved customer pricing. The administrator
confirmation control is absent for external profiles, and a forged API command
is rejected. The authorized active company member responds in its existing
workspace. Other companies, viewers and revoked members cannot accept.

### Bidding and reasoned direct fallback

Choose bidding, review the exact job and both preliminary endpoints, select
eligible invitees and explicitly set the local deadline. After closure, select
an actual submitted current bid. Enter reviewed partner compensation independently
of its bid amount; obtain company acceptance and separately save customer pricing.
No markup or bid-to-customer conversion is inferred.

For an open/closed unsuitable round use the reasoned fallback; `no_bids` is valid
only for a closed round without submissions. Retired invitations cannot accept
late bids, the old winner cannot act, and history remains readable. The route
becomes direct. Accepted/sent/paid obligations instead require controlled existing
Commercial/Operations resolution, not ordinary fallback.

## Race and protection checks

- Duplicate internal confirmation returns one append-only receipt; a changed
  payload with the same key conflicts. Deactivated administrator retries fail.
- Concurrent replacement and confirmation cannot both succeed.
- External profiles, missing company identity, unreviewed/ineligible participation,
  stale versions/jobs and expiry cannot acquire administrator acceptance.
- Price-only saves retain the same accepted Mover; changed inventory or schedule
  invalidates scope. Source or price changes block affected unsent offer use.
- An unsent offer's amount cannot silently follow a changed saved price. Prepare
  again explicitly; its previous immutable row remains unchanged.
- Sending races with fallback cannot replace accepted/sent obligations or create
  duplicate services. Sent payment authority survives later participation changes.
- Quote/account/selected-role changes retire forms through the existing viewing
  boundary and permission keys; language changes do not remount the editor.

## Exact-environment release prerequisites (not activated here)

- Release operator verifies the existing sourcing/commercial schema and guards,
  using the approved migration/release process rather than owner-run SQL.
- Operations reviews the existing real internal company, required documents and
  direct participation. Do not duplicate U-Storage Go or invent trucks/crew.
- Verify the intended administrator's real active role, quotes module and legacy
  management permission (or existing superadmin wildcard). Internal designation
  alone grants no permission.
- Direct launch must have its reviewed evidence; bidding is independently gated
  and may stay disabled. Missing setup is displayed as unavailable, not no Movers.
- Commercial reviews actual configured cities/timezones, preliminary calculation,
  customer pricing, ancillary configuration and explicit partner terms/validity.
- Environment-specific outbound/payment/provider setup and live delivery evidence
  require separate approval. Synthetic success does not prove published collection,
  provider acceptance or a working live payment link.
- No pre-payment holds, internal transfers/payout rules, new tax/markup/refund
  policy, automatic acceptance or operational replacement policy is authorized.
