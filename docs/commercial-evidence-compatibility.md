# Nueva: commercial-evidence compatibility repair

## Status and target separation — 2026-10-26

**Source repair and disposable upgrade are tested. Real records are not repaired
by this change. No production/development DDL, publication, backfill, provider
activation, or historical account/data copying was performed.**

| Target | Evidence | Status |
| --- | --- | --- |
| Published app, `https://u-storage-go-V2.replit.app` | Deployment metadata reports a successful autoscale build. At 15:28:08.430 UTC, `quote.read_schema` reported 88 missing identifiers. Its request ID `bc0b60f8-5389-4420-aea8-0b12f1b58ca1` matches the 15:28:08.591 UTC `GET /api/admin/quotes` response, HTTP 200. | Confirmed degraded commercial projection on that request, not a failed list request or proof of a stale backend. The owner's individual screenshot has not been independently correlated. |
| Workspace development / preserved source | Read-only catalog inspection through the configured development connection finds exactly 88 missing evidence columns and missing commercial guards. | This is **not** a production catalog inspection or permission to change the preserved source. |
| Isolated launch preview | Private manifest/rehearsal marker verified; loopback database `launch_4cd868e2692dd9c2`. Read-only source list/detail check retains four saved quotes, reads evidence successfully, and changes no retained rows. | No missing evidence columns. Catalog inspection separately finds `quote_unresolved_initialization_allowed(quotes)` absent: compatible reads do **not** prove historical claim readiness. |
| Disposable upgrade test | Fresh runner-generated database, private target manifest and matching `isolated_test_marker`; no restored data or inherited service credentials. | Reproduces all 88 gaps and rehearses the reviewed repair atomically and repeatedly, including real guarded claim commands. |

The initial production read-only catalog request was refused because an
authenticated user was required. In the subsequent owner-requested permanent
backfill work, read-only access succeeded: the managed production catalog
confirmed the **same complete 88-column gap**, plus 7 missing functions and
20 missing/disabled required triggers. Aggregate inspection found 6 total quotes,
3 submitted with unresolved saved stages. These are not yet verified eligible
backfill candidates. No alternate credentials or writes were used.
The actual primary writer identity/rollout, reference integrity and real session
verification remain pending. Published logs alone exposed only the first 38
identifiers; the complete gap is now independently verified in catalog metadata.

The owner additionally approved permanent Nueva persistence on eligible existing
quotes. See [Permanent Nueva backfill](permanent-nueva-backfill.md) for the
read-only preparation, exact-snapshot approval and tested data-only atomic batch.
**No live backfill was executed.**

Do **not** restart as a schema repair. The request above ran the readiness check
and deliberately returned unavailable evidence. Restart only if separate
evidence demonstrates a stale runtime after a separately approved repair.

## Exact observed development dependency gap and migration map

The read-only development catalog matches this bounded old-schema profile:

| Missing dependency | Count | Reviewed authority |
| --- | ---: | --- |
| `quote_offer_revisions.snapshot`, `.payment_request`, `.prepared_at` | 3 | `0018_reviewed_final_offers.sql` |
| All columns of `quote_final_offer_states` | 13 | `0018_reviewed_final_offers.sql`, `0028_final_offer_payment_binding.sql` |
| `quote_customer_decisions.delivery_key` | 1 | `0017_quote_commercial_foundation.sql` |
| `service_collections.offer_revision_id` | 1 | `0017_quote_commercial_foundation.sql` |
| All columns of `quote_payment_receipts`, including `source` | 19 | `0020_quote_finance.sql`, `0021_toku_payments.sql`, `0029_sent_quote_followup.sql` |
| All columns of `quote_finance_events` | 9 | `0020_quote_finance.sql` |
| All columns of `quote_cancellations` | 15 | `0020_quote_finance.sql` |
| All columns of `quote_additional_charge_receipts` | 13 | `0023_quote_additional_charges.sql` |
| All columns of `service_physical_completions` | 8 | `0062_service_execution.sql` |
| All columns of `quote_service_completions` | 6 | `0063_commercial_outcomes.sql` |
| **Total** | **88** | No obligation or payment evidence is fabricated. |

Use the inspector for the complete identifier list, not this count as a readiness
certificate. It shares the runtime's authored dependency contract:

```sh
# Read-only configured DEVELOPMENT connection; never prints a connection URL.
node --import tsx scripts/inspect-commercial-schema.ts
# Separate marker-verified launch preview, also read-only.
node --import tsx scripts/inspect-commercial-schema.ts --preview
# Emit a static SELECT for the authorized production read-only database tool.
node --import tsx scripts/inspect-commercial-schema.ts --sql
```

Output contains authored catalog names and function-body digests only, not quote
contents, accounts, payments, tokens, SQL error payloads, or credentials.
`readColumnsCompatible` and `reviewGuardCatalogCompatible` are separate.
Neither certifies function correctness, reference integrity, write permissions,
or a real signed-in session. Runtime diagnostics now log each missing table's
identifiers separately; all authoritative evidence identifiers are allowlisted,
so later dependencies no longer disappear behind the private logger's array cap.

## Bounded forward-only repair specification

`scripts/commercial-compatibility-plan.ts` records the exact **ordered** reviewed
migration inputs. It is a manifest, **not a production migration runner**:

1. `0017_quote_commercial_foundation.sql`
2. `0018_reviewed_final_offers.sql`
3. `0020_quote_finance.sql`
4. `0021_toku_payments.sql`
5. `0023_quote_additional_charges.sql`
6. `0028_final_offer_payment_binding.sql`
7. `0029_sent_quote_followup.sql`
8. `0062_service_execution.sql`
9. `0063_commercial_outcomes.sql`
10. `0064_unresolved_quote_intake.sql`

These existing reviewed files already supply the missing dependencies. Do not
create a competing empty-evidence schema or redefine the Nueva rule. Reapplying
only the foundation would temporarily restore older payment/stage functions:
the entire reviewed sequence must be evaluated as a single atomic unit in a
disposable rehearsal, with final definitions verified before any activation.
`0064` refuses a changed foundation anchor rather than weakening its guard.

The sequence includes financial/provider and execution **schema** prerequisites
because their guards reference those types and evidence. It does not activate
TOKU, payment methods, sending, workers, dispatch, service execution or launch.
It is intentionally not installed in startup, HTTP routes, deployment builds,
or post-merge setup.

This repair specification applies to the verified profile (five missing fields
and seven absent evidence tables) plus the existing prerequisite schema.
It is not a generic repair for arbitrary partially defined tables. If a target
has a retained table with different/missing required columns, mismatched types,
unvalidated references, orphaned rows, custom guard bodies or absent operational
prerequisites, **stop and review an additional additive change**. Never drop a
retained table, backfill unknown evidence, or accept `CREATE IF NOT EXISTS` as
proof that its existing definition is correct.

## Target-specific approval and rollout handoff

1. **Reconfirm production metadata on rollout.** Read-only access succeeded
   during the permanent-backfill continuation. An authenticated operator must
   rerun the emitted read-only SELECT against the actual published database,
   confirm its identity/provider and correlate the affected quote-list response.
   Retain the full missing inventory and guard digests with the release evidence.
   Do not infer the production database from the preview or development URL.
2. **Preflight the whole review path.** Besides the eleven evidence tables,
   inspect users/active roles/modules/admin permissions, quote base fields,
   quote audit/actions/activity/status history, offer/payment windows, dispatch
   assignments/resource links/reservations, personnel/document evidence and
   service preparation/execution prerequisites referenced by the reviewed SQL.
   Inspect required data types, defaults, keys, unique indexes, foreign keys,
   enabled triggers, and final function definitions, not only column names.
   The manifest is not permission to install unrelated missing foundations.
3. **Review on a disposable old-schema copy.** Use only synthetic records or a
   separately authorized protected rehearsal. Compare final function bodies to
   the ordered reviewed migrations and run the behavioral upgrade test below.
   Compare retained rows, timestamps, attribution, commitments and balances
   before/after; no initialization/submission audit is allowed during DDL.
4. **Approval must name the target and scope.** The preserved development
   database remains read-only under the launch policy. Its 88 gaps are not
   approval to run the full migration command. No repair has been applied there.
   Preview's missing unresolved-initialization function likewise requires its
   own explicit schema-preparation approval; do not silently recreate it.
5. **Managed production uses the supported Publish schema flow, not custom
   production DDL.** First obtain an approved additive development/schema
   preparation plan. Compare the actual development/production diff and reject
   unrelated renames, drops, or overwrite-data proposals. This task does not
   initiate publishing. ORM exports do not reproduce the reviewed SQL functions
   and triggers: a column-only diff is insufficient. If the supported rollout
   cannot preserve/install the reviewed guards, keep normal historical review
   blocked and obtain an approved guard-preserving rollout path from the database
   operator/platform. Do not add a deployment/startup migration workaround.
   If production is external, confirm that separately and obtain the operator's
   target-specific approved migration procedure; do not assume Publish owns it.
6. **Post-rollout verification remains pending.** Reinspect the same target,
   read authoritative evidence and verify signed-in ES/EN list, Kanban, filter
   counts, detail and eligible review on synthetic records. Confirm historical
   cohort/employee credit and all financial/service evidence are unchanged.
   Do not click a real quote's claim/send/payment command merely to test.

Keep migration/read-only/outbound controls unchanged. Task completion of the
source work must not be described as repairing the owner's real records.
Primary-writer rollout approval and real signed-in verification are explicit blockers
to claiming that result.

## Behavioral proof

```sh
node scripts/run-isolated-tests.mjs server/commercialCompatibility.integration.test.ts
```

The new upgrade test retains old quotes, offers, sent decisions, services and
pending legacy funds, then removes only newer empty schema. Before repair,
unresolved records remain unavailable. After atomic repair and reapplication:

- All 88 dependencies are present and required guard triggers are enabled.
- Missing/invalid stages project Nueva consistently in server list/detail,
  filters, shared counts and partitioning; explicit stages, drafts and sent
  evidence retain their classification.
- Eligible historical intake uses the real versioned claim command. Existing
  service/funds/send obligations still reject it. Original creation/actor/send/
  confirmation provenance remains; no submission or sales event is fabricated.
- Audit, sent evidence, frozen offer/PDF and receipt guards reject tampering.
  Pending receipts and immutable newer evidence survive repeated repair.
- A genuine evidence-read failure still rejects or reports unavailable; recovery
  rereads evidence and restores Nueva, never substitutes an empty result.

`server/quoteSalesWorkspace.browser.test.ts` additionally tests ES/EN unavailable
badges, a warning reachable even when Nueva filters hide unavailable records,
explicit retry and the same record moving into Nueva list/board/filter results.
Existing lifecycle, intake, final-offer, finance, reporting and attribution tests
provide the independent business-safeguard regression checks.

`server/commercialReadiness.browser.test.ts` renders the actual detail lifecycle
component in ES/EN: unavailable evidence hides the Nueva action, explicit retry
performs a new read, historical Nueva and its review entry appear after recovery,
and no mutation is issued. It uses synthetic provider/API fixtures, not a real
signed-in session.

Verification performed: `npm run check`, `npm run build`, the new upgrade and
detail-recovery tests, sales-workspace browser test, admin visibility and preview
HTTP compatibility tests, intake integration, lifecycle/final-offer/finance
database tests, shared lifecycle/sales-workspace rules, funnel/attribution rules
and private logging tests pass. Build retains existing bundle-size/CommonJS
`import.meta` warnings. The broad unchanged
`server/quoteWorkspaces.browser.test.ts` did not finish within the foreground
five-minute command limit; a later background attempt was stopped without a
test result. It is **not** claimed as passing. Focused rendered list/board and
detail-recovery coverage above passed independently.

The running preview restarted cleanly. Its unauthenticated screenshot reaches
the public landing page, not the changed signed-in sales workspace. Actual
signed-in preview/production UI and the owner's original screenshot remain
unverified.
