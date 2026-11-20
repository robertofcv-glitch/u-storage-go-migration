# Inventory estimate incident and controlled recovery

## November address-selection correction — owner-approved scope

The owner explicitly narrowed completion to ensuring the entered location is
a selected Google Maps address (or official U-Storage branch), in both
salesperson and public quoting. The address-selection correction is complete
within that scope. Do not plan or perform additional actual-routing checks,
live provider probes, or production route-and-progression verification for
this work. The earlier live-verification completion gate for this incident is retired.
Historical evidence is retained for accuracy, not as unfinished work.

This is separate from the October budget-admission incident below.

Revision-filtered production investigation found:

| Support reference | UTC response on 2026-11-20 | Result |
| --- | --- | --- |
| `4a5b077f-48a1-49ab-8817-d5799de6e594` | 22:04:18.447 | Estimate POST 502, 982 ms |
| `d5c1a45a-3809-43d3-ab1d-aca4d20ffe5a` | 20:52:06.395 | Estimate POST 502, 803 ms |

The newer request's warning at 22:04:18.440 has the same reference but no
retained routing classification. Its serving revision was
`1adac90b-867e-432a-9399-f2bfa0030810`, with build-record commit
`5331c0aa93cb77f27ebb1a4817f726512ac6e347`, successfully deployed at
21:14:37 UTC. There was no build in the newer incident window. The workspace
bundle is not evidence of the serving release.

Inspection of that source confirms Routes `computeRoutes`, the server-side
`GOOGLE_PLACES_API_KEY`, address waypoints, the distance/duration field mask,
and traffic-aware next-weekday 08:00 departure. It does **not** establish key
restrictions, billing health, actual provider output, or the cause of either
request. The service maps three different failure codes to this 502:
`REQUEST_DENIED`, `INVALID_RESPONSE`, and `PROVIDER_UNAVAILABLE`.
The old console warning's string classification was intentionally discarded
by the private console boundary. It cannot be recovered from these logs.

The owner additionally reported a typed address without selecting a Google
suggestion. Inspection of the pre-correction implementation confirmed a
selection-validation gap: the wizard recorded and cleared selected place IDs,
but did not require them before progression, and estimate routing sent text
rather than those IDs. Google can
resolve some text-only waypoints; this observation alone does not identify the
provider response that caused either historical 502.

### Diagnostic preparation, not a routing repair

`provider.routing_failed` now retains an allowlisted `routingCode`,
`routingStage`, upstream HTTP `providerStatus` when received, elapsed
milliseconds and existing safe error classifications. The async request
context supplies the server-generated UUID shown in the client. All state
about lookup progress is per call, including concurrent lookups.

Stages distinguish input/configuration, transport, JSON decoding, provider
rejection, metric validation and geometry validation. No provider body, raw
error message/stack, addresses, inventory or credentials are logged. The
deny-by-default console boundary is unchanged. Routing behavior, provider
selection, quotas, authorization and traffic policy are unchanged by this
diagnostic preparation.

### Owner-approved address-selection correction

The owner chose **both salesperson and public quoting**. Both flows now require
a selected Google suggestion or official U-Storage branch for each endpoint
before leaving Details. Typed text and inventory are retained. Editing one
address clears only its confirmation; the other selection stays valid.
Keyboard and pointer selection are supported by the existing autocomplete.

Draft saves retain place IDs bound to the exact address text in the existing
endpoint metadata. Legacy text-only drafts keep their contents but require
selection before proceeding. An old ID without matching bound text is not
treated as confirmation. No database schema change is needed.

Current wizard estimate requests include both selection fields. The estimate
route rejects missing/invalid explicit selections, resolves official branch
identities from the server catalog, and uses place-ID waypoints in Google
Routes. An explicitly missing selection never silently downgrades to text.
The address-only API contract remains available for older internal callers;
other distance-service consumers are not migrated by this bounded correction.
Calculation reuse also fingerprints the resolved endpoint identities.

This corrects the observed selection-validation gap and omitted place-ID
request construction. It does **not** establish the exact historical provider
response behind either 502. The owner removed that investigation and actual
routing verification from the completion requirements; neither is a blocker or
planned follow-up for this correction. No production/provider setting was
changed, no live metered probe or customer replay was made, and no production
routing recovery is claimed.

### Current correction verification

The latest runs of all four focused files passed:

```sh
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs \
  server/services/distanceService.test.ts \
  client/src/lib/estimateRecovery.test.ts \
  server/estimateRecovery.integration.test.ts \
  server/estimateRecovery.browser.test.ts
npm run check
```

The passing browser run covered English desktop public intake, Spanish mobile
public intake, and Spanish salesperson-mode intake. It reproduced typed-only
rejection, selection by keyboard/pointer, invalidation after editing, official
branch acceptance, public saved-draft reload, and successful retained-inventory
retry after each routing failure classification. Server integration verified
public and assisted draft persistence, one-sided invalidation, reconfirmation,
and canonical server-side branch routing. Concurrency and privacy checks
retained distinct request references without logging provider/private contents.

The browser fixture was corrected to reload only **after Contact actually saves
the public draft**, and to preserve the existing staff-specific capacity copy.
Neither the guest contact boundary nor the internal/public allowance policy was
weakened to make these tests pass.

Typecheck and the dropdown audit passed. The restarted local preview rendered
the Spanish public quote form and new selection guidance without a page
exception. Its existing role-guard/manual-loss readiness warnings were not
changed as part of routing work. No real signed-in salesperson session,
production routing result, or live Google probe was verified.

## Evidence and limits

The production telemetry investigation confirmed the following on 2026-10-26
(UTC), in the then-serving successful autoscale release:

| Request ID | Budget unavailable event | Estimate response |
| --- | --- | --- |
| `1b72a5a9-2cb1-4400-b3bb-67051b889b73` | 15:34:02.771 | 15:34:02.781, HTTP 503, 587 ms |
| `40268258-fcde-4af0-ba9e-3257a088193a` | 15:35:25.376 | 15:35:25.384, HTTP 503, 581 ms |

Each request logged `quote.budget_unavailable`, then `quote.budget_rejected`,
then its HTTP response under the same generated request ID. The middleware
rejected these requests **before Google routing**. The previous code discarded
the exception classification, so neither an exhausted allowance (429) nor a
Google route failure explains these particular 503 responses.

**Underlying infrastructure cause: unconfirmed.** Missing migration 0066,
permissions, connection/pool failure, signing/configuration and other ledger
errors remain hypotheses. Runtime durations alone cannot distinguish them.
A successful release shortly before the failures is correlation, not proof of
a release-induced database failure.

Production catalog inspection was attempted through the read-only database
tool and denied because authenticated-user access was unavailable. A
secret-existence-only check reported `SESSION_SECRET` and runtime-managed
`DATABASE_URL` present in production scope; no values were read. This is current
existence evidence only: it does not establish the historical configuration,
correct deployed connection target, shared signing consistency, or connectivity.
No account identity is supported by these request IDs/timestamps; do not
attribute them to Miguel or modify his records.

The restarted **local rehearsal preview**, a separate database from production,
reported `quote.budget_readiness`, `not-ready`, `42P01` at the authored
`budget-readiness` stage. This confirms a current prerequisite gap in that
preview only; it does not establish the historical production cause. The
existing marker-verified, loopback-only rehearsal preparation now explicitly
includes migration 0066 alongside its reviewed migration list. This does not
add DDL to the application server or touch a managed/source/production database.
After that local-only preparation, restart at 16:36:47.222 UTC reported
`quote.budget_readiness` with `ready`. This is current rehearsal readiness, not
proof of production recovery or historical incident causation.

## Application correction

- Budget rejection remains fail-closed, without changing limits, ownership,
  signing policy, ledger durability or provider credentials.
- Configuration/signing and connect/begin/cleanup/lock/read/write/commit stages
  have authored classifications. Nested allowlisted PostgreSQL/network codes
  survive wrapping. A rollback failure is logged separately, destroys that
  connection, and does not replace the original error or 429 rejection.
- Startup performs a read-only prerequisite check using the dedicated ledger
  pool/role: columns and types, unique key, all four required table privileges,
  locking function permissions and writable transaction mode. It performs no
  startup DDL or ledger/provider/business-data mutations. A failure reports
  `quote.budget_readiness` with `not-ready`; admission still fails closed.
  This check is not a full successful write/admission test.
- Logs emit only authored stages/reasons, generated request IDs and allowlisted
  error codes. They exclude raw SQL, exception messages/stacks, identifiers,
  contact data, limiter keys, secrets and request/provider payloads.
- Inventory handles HTTP status plus stable codes. Protection 503, allowance
  429, access 401/403, input 413, actual routing failures, malformed responses
  and generic/network faults have bilingual guidance. Only invalid addresses
  or no-route results suggest reviewing addresses.
- Inventory/draft state stays mounted and stored. Old prices, truck and route
  evidence are cleared before retry; responses for inventory/addresses edited
  during a request cannot advance the wizard. Valid retry can continue.
- Retry guidance accepts delta-seconds or HTTP-date `Retry-After`, falling back
  to a valid body `retryAt`. Unknown timing is not invented. Support references
  use the server-generated UUID, with a `tel:8009660000` action.
- Estimate recovery is not covered by the generic AI/manual-entry limit notice.
  Manual inventory does not bypass an unavailable estimate budget.
- A successful endpoint estimate requires verified routing even if the quote
  has a saved distance or pricing defaults. Failed routing cannot return a
  successful default-distance estimate. The calculation replay namespace
  retires older default/stored-distance entries. Authorization remains before
  replay; replay still consumes normal admission capacity.
- Google Routes retains its future weekday 08:00 Mexico City traffic reference,
  distance, duration, departure timestamp and IANA timezone. Client validation
  rejects malformed/default evidence, invalid prices and invalid traffic metadata.

## Approval-gated production recovery

**Nothing below authorizes a production change, publication, customer replay,
impersonation, outbound activation or metered-provider call.**

1. **Confirm the target and access.** An authorized operator must establish which
   database/role the affected release actually uses, and whether it is Replit
   managed or external. Do not copy connection strings into tickets/logs.
   A preview, replica or newly healthy release is not proof of historical health.
2. **Read catalog evidence, without ledger contents.** Start with:

   ```sql
   SELECT to_regclass('public.quote_abuse_budgets') IS NOT NULL AS ledger_present;
   SELECT column_name, data_type, character_maximum_length, is_nullable
   FROM information_schema.columns
   WHERE table_schema='public' AND table_name='quote_abuse_budgets'
   ORDER BY ordinal_position;
   SELECT indexdef FROM pg_indexes
   WHERE schemaname='public' AND tablename='quote_abuse_budgets';
   ```

   Compare with only `migrations/0066_quote_abuse_budgets.sql`: `key varchar(64)`
   primary key, non-null `state jsonb`, non-null `expires_at timestamptz`, and
   `idx_quote_abuse_expiry`. Run privilege checks as the **actual application
   ledger role**, not a replica reader/admin:

   ```sql
   SELECT
     has_table_privilege(current_user,'public.quote_abuse_budgets','SELECT') AS can_select,
     has_table_privilege(current_user,'public.quote_abuse_budgets','INSERT') AS can_insert,
     has_table_privilege(current_user,'public.quote_abuse_budgets','UPDATE') AS can_update,
     has_table_privilege(current_user,'public.quote_abuse_budgets','DELETE') AS can_delete,
     has_function_privilege(current_user,'pg_advisory_xact_lock(bigint)','EXECUTE') AS can_lock,
     has_function_privilege(current_user,'hashtextextended(text,bigint)','EXECUTE') AS can_hash,
     current_setting('transaction_read_only') AS transaction_read_only;
   ```

   A read-only replica's transaction mode is not the writer's mode. An absent
   table now proves a current prerequisite gap, not that it caused the older
   requests. Do not select ledger keys/states to diagnose schema.
3. **Validate deployed configuration privately.** Verify signing secret presence
   and stability across instances, actual connection reachability/pool behavior,
   and positive safe-integer budget overrides with authorized environment tools.
   Do not log values or rotate signing secrets to reset usage.
4. **Choose only the evidenced repair, then request separate approval.**
   - If and only if the ledger is absent, review the additive 0066 prerequisite.
     For a Replit-managed database use the supported, separately approved schema
     release/diff process. Verify the managed development source catalog first,
     and stop if the proposed diff includes unrelated changes. Do not run
     `db:push`, generic migration batches, build/startup DDL, or a custom
     production migration script. For an external database, the authorized
     operator must use its documented, approved migration process, scoped to
     the reviewed addition.
   - For denied privileges/read-only mode, approve only the ledger's required
     role/connection correction. Do not grant general business-data write access.
   - For configuration/connectivity/capacity faults, repair only the confirmed
     setting/connection issue. Do not raise allowances, fail open, discard the
     ledger, clear counters or switch to process-local enforcement.
5. **Release/readiness gate.** Before any separately approved release, run the
   isolated suite below and typecheck. After an approved release/recovery,
   inspect `quote.budget_readiness` from the actual deployed ledger connection.
   Require `ready`; check new failures by request ID, stage and reason. A
   current `ready` is not proof of the incident's historical cause or successful
   reservation/write behavior.
6. **Authorized signed-in retest is separate and pending.** Only with approved
   access and explicit consent for provider use/business-data writes, have the
   affected user retry their own inventory normally; do not impersonate, replay
   captured requests, or edit their inventory. Confirm the same inventory,
   current quote access, correct route distance/duration, weekday 08:00 reference
   and successful continuation. Correlate support UUIDs, not personal data.
   If this fails, stop and use its authored failure stage; do not broaden repair.

## Synthetic verification

```sh
npm run check
node scripts/run-isolated-tests.mjs \
  client/src/lib/estimateRecovery.test.ts \
  server/estimateRecovery.integration.test.ts \
  server/estimateRecovery.browser.test.ts \
  server/services/distanceService.test.ts \
  server/quoteBudgets.integration.test.ts \
  server/quoteSubmission.integration.test.ts \
  server/repeatQuote.browser.test.ts
```

These use disposable databases, synthetic identities/inventory and mocked Google
transport. Socket/fetch isolation blocks real providers. Coverage includes
missing-ledger 503, signing/configuration failures, rollback failure preservation,
429/provider suppression, 403 access, actual no-route/provider failures,
malformed route/JSON, successful recovery and replay, retained inventory, both
Retry-After forms, privacy-safe correlation, mobile Spanish/desktop English UI
and the weekday traffic contract. These are **not** production/customer/provider
verification. No production recovery, release, or Miguel signed-in retest was
performed as part of this work.

Verification result: `npm run check` and `git diff --check` passed. All seven
listed test files passed on their latest runs. The full regression run passed
six files; the new browser test initially lacked the room/category fixture
needed to exercise editing during a request. After completing those synthetic
responses, its isolated rerun passed both languages, all rejection/retry cases
and the in-flight inventory edit. No application guard was weakened to fix the
fixture. The public `/quote` preview also rendered successfully with no browser
exception; Miguel's real signed-in UI was not verified.
