# Commercial journey verification and activation handoff

## Release decision

**Not activated. No deployment, production mutation, real customer message,
payment, refund, or provider-account verification is authorized by this report.**
The exact approved target is **none**. The owner must name the deployment,
environment, canonical origin, cohort, recipients and permitted operations in a
separate approval. A source merge or a green isolated test is not that approval.

The existing policy selection record remains authoritative:
[approved selections](quote-lifecycle-approved-policy.json),
[migration contract](quote-lifecycle-payment-migration.md),
[Toku setup](toku-integration.md), and
[stage experience](commercial-stage-experience.md).
Complete Commercial Outcome Logic is queued downstream; this verification does
not introduce its later execution/completion outcomes or new financial policies.

## Reproduce the evidence

`npm run test:commercial` uses a new disposable PostgreSQL database per file.
It never restores customer data or inherits provider credentials. The preload
checks the database run marker and denies external fetch and socket connections
(including HTTP SDKs, SMTP and TLS). Browser fixtures separately abort requests
outside their loopback server. Providers are injected synthetic transports.
The deny tests exercise Google, Toku, Gmail and Twilio hostnames without opening
connections. Synthetic approval strings must never be copied into real setup.

### Local verification result

* All **21 focused files** named by `test:commercial` have final passing results
  from isolated batches, including the connected customer/assisted journeys,
  receipt-versus-revision race and expanded rendered checks. Earlier failing
  runs are not counted as successes.
* `npm run check` and `npm run build` pass. Existing build warnings remain:
  large chunks and `import.meta` in the CJS `productionSeed` output. Browser
  tooling also reports its existing outdated compatibility dataset warning.
  No unrelated dependency/toolchain cleanup was attempted.
* The initial browser baseline failed. An outdated missing paid-handoff
  response and an exact-zero scroll-snap assertion were corrected in fixtures.
  Connected rendering then exposed two application defects: claim completion
  did not refresh editor authority, and insertion-order JSON comparison falsely
  marked unchanged preparation dirty. The claim now invalidates its workspace
  permission query; preparation compares canonical data. Browser regressions
  verify clean hydration, real claim-to-edit, own-save continuation and retained
  unsaved edits.
* No production schema, provider account, payment, refund, customer delivery or
  published-role result is included in these passing results.

### What is connected, and what is not

| Evidence | Scope and assertions |
| --- | --- |
| `server/commercialJourney.integration.test.ts` | Real public draft save/submit and assisted start/save/finalize routes → Nueva → rendered stage claim and call editor using real local APIs → stale PATCH rejection → review/checklist → current recalculation → exact base/maneuver/tax total → immutable final revision → approved synthetic Toku operation → binding → one provider-accepted offer send → exact customer acknowledgment → signed event persisted/deduplicated → authenticated synthetic transaction/fee reads (not body amount) → full verified receipt → one service and one suppressed confirmation intent → post-payment direct allocation and confirmed vehicle hold. Replayed handoffs do not duplicate anything. |
| `server/quoteIntake.integration.test.ts` | Competing claimants, same-key retry, stale conflict/current owner, original attribution, forbidden actor spoofing, minimal commercial fleet projection and no additional dispatch authority. |
| `server/services/finalOffers.db.test.ts` | Stale review and inventory, supersession, exact pricing, immutable PDF/binding, parallel preparation/send, definitive rejection versus ambiguous acceptance, managed request/binding races, frozen ancillary scope and provider configuration changes. |
| `server/services/quoteFinance.db.test.ts` | Full/partial/late/wrong-currency/duplicate/overpaid evidence; acknowledgment versus verification; expiry and distinct follow-up attempts; payment/reminder/cancellation races; resources valid/released/conflicted/insufficient/missing; existing service linkage; paid cancellation/refund protections; committed money survives failed or ambiguous confirmation and failed post-provider persistence. |
| `server/services/toku/toku.test.ts` | Signature/replay/body conflict, authenticated lookup authority, deduplicated/out-of-order facts, provider account mismatch, quarantine, receipt atomicity, refund budgets and ambiguity, configuration/migration gates. |
| `server/services/serviceOperations.db.test.ts`, `server/services/dispatchService.integration.test.ts` | Legacy linked services, idempotent handoff, multi-vehicle/crew tentative versus confirmed reservations, overlapping resources and serialized proposals. These legacy fixtures are separate from the guarded modern journey, not proof of modern guards. |
| `server/assistedDraftClosure.integration.test.ts`, `server/assistedDiscardScoped.integration.test.ts` | Creator-owned discard, stale writes/finalize races, retained history, scoped writer and payment/service obligations. |
| `server/services/ancillaryServices.db.test.ts`, `server/ancillaryServices.integration.test.ts`, `server/services/quoteFunnel.test.ts` | Frozen sent ancillary terms, configuration/edit locks, historical attribution and retained paid-cancellation revenue. |
| Workspace/sales/final-offer/finance browser suites | Actual React components, ES/EN, mobile and long labels, keyboard tabs and focus, lifecycle above tabs, details/history/finance, stage actions and unsaved call edits; browser API responses are synthetic, not real server authorization. Enlarged-text/zoom checks exercise the workspace at 32px root text and 640 CSS pixels (1280px at 200% desktop zoom), separately from normal mobile. |

The connected test has deliberately **no outbound confirmation release**: the
single intent is suppressed, even after payment. The finance suite separately
injects an approved release to test one confirmation send, rejection/retry,
uncertainty, reservation changes, mailbox generation changes and persistence
failure. Do not turn the suppressed connected-test intent into a pending intent.

### Permission evidence

* The connected matrix checks Commercial, Ventas and authorized Operations/Admin
  claims, denial without quote-management authority, and account revocation
  **before** idempotent replay.
* Finance-only access does not imply quote-management or dispatch access.
  `assistedSalesAccess.integration.test.ts` checks active-role module access;
  finance tests deny sales verification, require separate Finance authority for
  settlement, and superadmin for cancellation/refund approval.
  The current Accounting workspace has no delegated verification grant:
  verification is denied there and allowed for active superadmin. The finance
  service names a verification capability that is not in the assignable module
  allowlist. Do not claim non-superadmin Finance settlement readiness or add an
  ad hoc grant; a reviewed permission decision is still needed.
* Only authenticated Toku facts can verify Toku settlement; a human declaration,
  signed arbitrary body amount, customer redirect or sales role cannot.
* These are local authorization checks with synthetic identity providers.
  Real published sessions for each active role, permission revocation and
  customer ownership must still be checked on the approved target.

## Additive prerequisites (owner-reviewed, not executed here)

Do not assume `db:push`, ORM export or compiled source installs database guards.
The guarded journey explicitly applies the relevant SQL in its disposable fixture.
Before activation, compare the actual target schema read-only and review an
additive installation plan in the existing migration order:

* Existing canonical service/dispatch, resource and review-workspace schema,
  including sequences, constraints, availability and reservation prerequisites.
* `0017_guest_quote_submissions.sql`, `0018_staff_signup_policy.sql` and
  `0019_quote_access_rate_limits.sql` for submission and identity.
* `0017_quote_commercial_foundation.sql`: commercial versions, audit/business
  action history, stage/evidence guards and append-only protections.
* `0018_reviewed_final_offers.sql`: immutable offer snapshots/PDFs, review and
  sent-scope protections; `0020_quote_finance.sql`: receipts, payment windows,
  finance events, cancellation/refund records and continuous evidence guards.
* `0021_toku_payments.sql`: operation/event/transaction/link/reconciliation
  history and immutable provider evidence.
* `0022_assisted_draft_closure.sql`, `0026_assisted_discard_creator.sql`:
  closure guards and retained creator authority.
* `0023_assisted_existing_storage.sql`, `0023_quote_additional_charges.sql`,
  `0025_ancillary_service_config.sql`, `0026_simplified_ancillary_services.sql`:
  current intake, ancillary and additional-funds compatibility prerequisites.
* `0028_final_offer_payment_binding.sql`, `0028_partner_participation.sql`,
  `0029_sent_quote_followup.sql`, `0058_vehicle_availability.sql`,
  `0059_paid_service_handoff.sql`: exact payment artifact binding, eligible
  resources, reminders, schedule contracts, paid terms and confirmation-intent
  protections.

Record installed function/trigger definitions, enabled status, constraints and
indexes, not just table existence or migration filenames. Review same-numbered
migrations by full filename; do not infer order from number alone. Include the
support mailbox/outbox schema and approved role/module definitions. Preserve
custom policies; do not blanket-grant new access or backfill legacy truth.
Review backups and record-level historical mapping separately.

The guard inventory to compare includes:

* Commercial: `quote_history_immutable`, `quote_has_full_payment`,
  `quote_has_current_send`, `quote_has_funds`, `guard_quote_commercial_write`,
  `guard_quote_delete`, `guard_confirmed_collection_evidence`,
  `guard_confirmed_service_link`, `guard_quote_scope_write` and
  `audit_quote_mutation`; enabled `guard_quote_commercial`, `guard_quote_delete`,
  immutable audit/action/cancellation evidence, `quote_scope_guard` and
  `quote_durable_audit` triggers on their SQL-defined relations.
* Reviewed offers/finance: `guard_final_offer_state` /
  `final_offer_state_guard`; `guard_quote_receipt` / `quote_receipt_guard`,
  `guard_quote_payment_window` / `quote_payment_window_guard`,
  `guard_quote_refund` / `quote_refund_guard`,
  `guard_quote_closure_action`, cancellation-snapshot guards and
  `quote_finance_immutable` with finance-event/follow-up immutability.
* Provider/closure/binding: `toku_evidence_guard` on every provider evidence
  relation named by its migration; assisted closure/child/history guards and
  `guard_assisted_original_creator` / `assisted_original_creator_guard`;
  `guard_final_offer_binding` / `final_offer_binding_guard`;
  `quote_receipt_source_guard`.
* Paid handoff: `protect_paid_service_terms` / `paid_service_terms_immutable`
  and `protect_service_confirmation_intent` /
  `service_confirmation_immutable`.

Compare the final definitions after all migrations, not an earlier function
with the same name: finance and Toku deliberately replace earlier guard
definitions. A count of installed triggers alone is not target readiness.

## Live readiness gates — all unverified in this task

1. Owner identifies exact deployment/environment/cohort and additive migration
   approval. Record app version and schema evidence without credentials.
2. Toku merchant organization/account, approved API version and key permissions,
   Mexico flow and every intended payment method are confirmed by the owner.
   Verify actual currency, tax/fee rounding, provider expiry/deactivation and
   authenticated fee evidence; preserve existing Stripe behavior.
3. Obtain the actual published canonical origin through the deployment tools.
   Verify redirect/hosted origin allowlists, checkout/domain/iframe eligibility,
   webhook public endpoint, signature secret and timestamp tolerance, callback
   delivery, redelivery policy and authenticated transaction/fee lookups.
4. Approve email mailbox, sender identity, recipient allowlist, environment,
   generation/cutoff and transactional release separately. Verify WhatsApp's
   intended manual versus provider channel and template/configuration; no
   WhatsApp send is implied by email readiness.
5. Test real Commercial/Ventas, authorized Operations/Admin, Finance/superadmin,
   denied/revoked staff and intended customer identities. Confirm active-role
   permissions and section navigation, not only successful login.
6. Resolve remaining financial approvals: actual fee evidence, urgent deadline
   overrides/disclosure, exceptional incoming funds and refund eligibility,
   policy version/effective cohort and legacy mapping. Ordinary cancellation
   bands are already selected; do not reopen them as undecided or invent
   delegated refund approvers. Central editable commercial policies and the
   downstream outcome extension are not enabled by this handoff. CFDI issuance
   remains disabled pending its own provider setup and approval.

## Separately approved live verification worksheet

**Do not execute with blanks.** Owner must explicitly approve:

| Required approval field | Current value |
| --- | --- |
| Deployment/environment/canonical origin and app version | NOT APPROVED |
| New test quote ID, exact revision, customer and staff identities | NOT APPROVED |
| Owner-controlled email recipient and optional WhatsApp test number | NOT APPROVED |
| Exact total/currency/taxes, payment method, fee evidence, expiry | NOT APPROVED |
| Exact one checkout-create operation/payload hash and one offer email | NOT APPROVED |
| One test payment/amount and authorized payer; refund, if any, separately | NOT APPROVED |
| Expected one confirmation email, mailbox generation/cutoff and recipient | NOT APPROVED |
| Resource IDs/time window, expected service linkage and holds | NOT APPROVED |
| Operator, supervising Finance approver, observation window, stop authority | NOT APPROVED |

Once all fields and operations are approved:

1. Use only the approved newly created quote. Complete intake, claim, call
   review, recalculation and exact revision. Confirm attribution and ES/EN
   disclosure with no customer-facing send yet.
2. Approve only the exact checkout operation. Retain provider request/session,
   account/customer/invoice refs and immutable local hash. Bind that operation
   to the reviewed revision; verify the outgoing PDF/payment request matches.
3. Send the single approved offer to the approved recipient; retain provider
   message ID/acceptance. Acceptance is not delivery or reading. Confirm actual
   recipient access and record the customer's exact-revision acknowledgment.
4. Execute only the approved payment. Expect a timestamp-valid signed event
   persisted once, followed by authenticated transaction **and fee** lookup
   matching account/session/customer, full amount, currency and effective time.
   Capture event processing and immutable receipt refs; no redirect-based paid
   assertion. Approved duplicate redelivery must not create another receipt.
5. Verify one Confirmada event, one Servicio linked to that quote/revision,
   correct reservation outcome and one confirmation-notification intent.
   Payment remains confirmed if fleet or communication needs attention.
   Confirm only the approved message actually reaches its controlled recipient.
6. Record tested evidence versus failures. Any refund, retry with a changed
   payload, new recipient/channel or second payment requires new explicit
   approval; it is not cleanup authorized by this worksheet.

**Stop immediately** on wrong target/recipient/amount/account/revision, stale
review, unknown provider acceptance, missing signature/fee evidence, duplicate
money/service/intent, unexpected outbound traffic, reservation conflict,
permission leakage, failed schema readiness or financial exception. Pause new
operations and preserve evidence; do not blindly resend, manually mark Toku
paid, reissue debt, replay historical intents or silently refund.

## Pause/rollback

Prefer pausing outbound creation/dispatch and new payable links while retaining
webhook intake/evidence and supervised reconciliation. Revert application code
only to a schema-compatible version approved by the owner. Never drop additive
financial/audit tables, delete accepted operations/events/messages/receipts,
rewrite frozen offers, undo paid service linkage or reset idempotency identities.
An externally accepted checkout/message/payment survives a code rollback.
Ambiguous operations stay in review; suppressed historical confirmation intents
remain suppressed after any later activation. Reconcile provider state before
any compensating operation, under a new exact approval.

## Existing planned work retained

Do not recreate or represent as finished:
cross-session stage refresh and stale-verification presentation; enlarged-text
quote-tab accessibility beyond the exercised fixture; full published dashboard
navigation and Commercial/Ventas assisted access; production draft-discard
rollout checks; compiled quote-loading and prepared-preview diagnostics;
general isolated-test external-transport hardening beyond these checked paths.
These remain the existing project Drafts with their original scope.

## Local preview boundary

The existing isolated launch-preview workflow starts successfully. A screenshot
of `/admin/dashboard/quotes` renders the sign-in page for an anonymous visitor.
No real signed-in UI or published session was verified through that capture.
Signed-in rendered checks above use the explicitly synthetic browser identity
fixture, without bypassing authentication in application code.
