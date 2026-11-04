# City pricing save recovery

## Implementation and isolated evidence

- The original general-city update still uses the default protected database.
  An isolated read-only connection reproduces PostgreSQL `25006` and the exact
  Spanish `CONFIGURATION_READ_ONLY` response from the screenshot.
- The dialog now sends general prices to
  `PUT /api/admin/cities/:id/pricing`. Truck prices continue to use
  `POST /api/admin/cities/:cityId/truck-pricing`.
- Both pricing commands independently authenticate the real caller and selected
  platform role against the existing city Settings permission. A pricing-module
  permission alone does not newly grant city access.
- The dedicated pricing pool uses the same startup-selected database. It is not
  exposed through `db`, account/quote scopes, callbacks or asynchronous request
  context. Only allowlisted price fields and the corresponding audit event are
  written, in one transaction per command. City-row locking serializes truck
  upserts without a schema migration.
- Identity, activation, coverage, scheduling, truck specifications, deletion and
  other configuration remain outside this capability. Migration, fresh-launch,
  outbound and historical commercial protections were not relaxed.
- Failed loads disable saving. Failed saves retain the editor values. A rejected
  general save stops truck requests; partial truck failures report the number
  actually saved after all requests settle. Incomplete truck drafts are not
  silently dropped. Reopening reads persisted city/truck values without cache.

Controlled fixture rates used only in disposable databases:

| General field | Value |
| --- | --- |
| Additional mover | 917.25 |
| Mover hourly rate | 321.75 |
| Complicated move multiplier | 1.47 |
| Default distance | 23.50 |

| Truck field | Value |
| --- | --- |
| Base rate | 7432.10 |
| Hourly rate | 432.50 |
| Per-km rate | 27.25 |
| Base service hours | 3.0 |
| Included movers | 2 |

The real route/provider adapter test intercepts every external request. It
captures the next Clara provider payload with these rates, checks Clara's
deterministic estimate, requests fresh public and assisted estimates, saves both
through their quote routes, reads them back, and renders their actual sales cards
and detail estimate panels. No live metered provider was called.

Two downstream defects were reproduced and fixed without changing formulas:

1. Full Spanish addresses could miss a city's Spanish alias; slicing address
   component 1 could select a neighborhood instead of the city.
2. An identical request with the same visitor identity could reuse a one-minute
   estimate from before the rate save. Reuse now fingerprints the resolved pricing
   snapshot, including changes made by another application instance.

Focused checks:

```sh
npm run check
node scripts/run-isolated-tests.mjs \
  server/cityPricing.integration.test.ts \
  client/src/lib/saveCityPricing.test.ts \
  server/services/claraContext.test.ts \
  server/estimateRecovery.integration.test.ts \
  server/quoteBudgets.integration.test.ts \
  server/cityPricing.browser.test.ts \
  server/cityPricingFlow.integration.test.ts
```

The boundary checks include unauthorized and restricted-role callers, unknown or
nonpricing fields, invalid numbers, concurrent upserts, audit attribution,
unavailable writers, rollback when auditing fails, ambient writes still failing,
and an existing protected quote remaining unchanged.

## Publication and production verification: not performed

The screenshot proves that particular save failed. It does not prove a saved
rate was ignored by AI. No deployment configuration, live database target, or
production startup setting was independently verified during this work.
The restarted preview serves successfully; its unauthenticated screenshot
redirects to the public landing page. The real signed-in preview pricing screen
was not verified. Signed-in editor behavior was exercised with controlled
authenticated browser fixtures against the actual pricing handlers.

Passing isolated tests, merging these changes, publishing, and successfully saving
on the real site are separate outcomes. No production rate was changed and
RK-000066 was not recalculated.

## Approved publish-and-browser-retest checklist

1. After merge, obtain approval for publication separately. Preserve the current
   database target, credentials, migration/fresh-launch settings and outbound
   safeguards.
2. Before any live write, confirm the actual published target, the authorized
   administrator, Mexico City record, exact intended general/truck values, and
   whether the test changes are permanent or must be restored to approved prior
   values. Do not apply the fixture table or screenshot amounts automatically.
3. Sign in with the approved pricing administrator and selected role. Open City
   Pricing, record the currently displayed values, and save the approved changes.
   Confirm there is no failed/partial-save message.
4. Close and reopen the dialog, then reload the published page and reopen again.
   Confirm both general and truck values persisted. This browser check requires no
   user-run SQL.
5. Create fresh public and assisted quote drafts using a pickup in Mexico City.
   Obtain separate approval before making a live metered Clara request; otherwise
   record that the live provider check remains unverified. Verify the applicable
   estimate, saved quote card and detail amounts after reload.
6. Leave existing sent, frozen, paid and other protected quotes unchanged. Do not
   bulk reprice, recalculate RK-000066, send messages or activate unrelated
   commercial operations as part of the test.
7. If a save is denied/unavailable or partially succeeds, retain the draft, record
   exactly which requests succeeded, and investigate without globally enabling
   writes or changing targets. Restore only explicitly approved values if needed.

Quote-stage progression remains a separate investigation unless its own request
evidence establishes the same failure. Pricing recovery does not certify stage
progression or refresh behavior.
