La corrección de **Cerrada – Programada** no utiliza el borrado genérico ni la
limpieza de cotizaciones de prueba. Consulta
[Corregir un cierre Programada](scheduled-closure-correction.md) para el flujo
de superadministrador y la lista de publicación y clics sin consultas.

# Production-test opportunity cleanup

This is a separate, quote-only mode in the existing permanent-cleanup dialog.
Ordinary cleanup eligibility, account/company cleanup and impersonation denial
are not relaxed. Only an active superadmin can preview or execute this mode.
There is no automatic target, bulk endpoint or generic force-delete option.

## Confirmation and retained evidence

The signed preview binds the target, mode, current evidence and related-record
counts. The operator must provide a reason, acknowledge irreversible production
effects, attest that the target is a test with no real money/invoice/performed
service, and type `ELIMINAR PRUEBA <folio> <id>`. Changing mode or evidence requires
a fresh preview and confirmation. The final action is **Eliminar prueba**.

| Evidence or relationship | Production-test policy |
| --- | --- |
| Generated manual mark-paid receipt and its exactly correlated attestation/verification events | Delete only after matching source, references, actor, amount, currency, revision and absence of external evidence. The owner's target-specific attestation is required; these records alone do not establish real payment. |
| Any Toku transaction, including failed, pending or refunded transactions | Block, showing provider reference and status. A refund does not make a real transaction disposable. |
| Other receipts, refunds, price adjustments, additional charges, tax documents or unknown finance events/references | Block for review; never silently erase. |
| Active or uncertain provider bindings, operations, recovery, orphan transaction events or reconciliation | Block. An unused, unclaimed link is not itself a transaction; retain its correlation. |
| Test offer state/revisions, windows, decisions, inventory/intake, sourcing bids/rounds/commitments and quote-owned attachments | Delete only the enumerated, exclusively owned relationships. Extra FK/soft-reference shapes and cross-opportunity links block. Stored binary files are not purged. |
| Manual-only derived collections, suppressed never-attempted confirmations, preparations and unperformed service/dispatch records | Delete atomically. Started/performed services, completion/checklist evidence, collection events or unreviewed execution records block. |
| Assignment vehicle/personnel reservations | Release only this target's reservations; retain resources and other jobs/reservations. |
| Pending unclaimed CRM/prequote work and known never-claimed delivery intents | Remove owned queue work or retire exact local delivery keys in the cleanup transaction. Approved/claimed/uncertain work blocks. |
| Support tickets/messages, delivery ledger and email logs | Retain. Pending/ambiguous associated outgoing work blocks. Ticket quote references remain as soft tombstone correlations; new delivery on a retired target is denied, and late provider IDs are retained in review. |
| Users, companies, Mover assets/personnel, other opportunities, original activity/status history, identity/tombstone and cleanup audit | Retain unchanged. Original author/date/quote attribution survives. The cleanup audit itself cannot be updated or deleted through this mode. |

The permanent operation records actor, reason, original folio, override mode,
both attestations, evidence classification/digest and the per-relationship
manifest/counts. History guards remain independent. A scoped transaction context
can authorize only the reviewed manifest's exact keys; inserting a forged audit
row or setting a session flag cannot bypass independent financial classification.
No stages are reset to evade a guard.

## Database contract and rollout boundary

Source includes `0090_production_test_cleanup.sql` and the explicitly invoked
`installProductionTestCleanup(client)` installer. They have been exercised only
against disposable, isolated databases. **Neither the shared development nor
production database received this new contract during implementation. No real
opportunity was removed and no provider transaction was created.**

The installer is atomic, advisory-locked, timeout-bounded and refuses drift. It
requires retained-history and current-role prerequisites, checks exact reviewed guard
preimages, adds narrow exceptions and pins function definitions plus enabled
trigger bindings in the `production-test-cleanup-v1` readiness contract.
Only owned immutable-evidence triggers are rebound; ordinary activity/status and
permanent cleanup-audit protections are not rebound to a deletable history guard.
Service invalidation is skipped only for an exact service already authorized
for removal, so releasing reservations cannot manufacture new execution evidence.
Allocation-command receipts use a separately scoped immutable-guard clone;
their ordinary UPDATE/DELETE protection remains, and personnel credential
decisions keep the original unconditional immutable guard. Verification installs
the real service-first allocation migration and creates a receipt through the
allocation command before cleanup.

Execution rechecks role, attestation, evidence and guard readiness under locks,
then applies every delete/release/retirement and audit in one transaction.
The rare destructive transaction takes short-lived write-conflicting locks on
public tables, including soft-reference and provider-evidence stores. It fails
on contention rather than waiting indefinitely; this can briefly contend with
other writes and is not a bulk-cleanup mechanism.

Retained quote identities prevent root recreation. Owned-table guards reject
late finance/dispatch/delivery descendants, including soft references.
Toku operations cannot activate for a removed quote. A late authenticated
transaction is retained, marked `retired_opportunity_requires_review`, and routed
to reconciliation without recreating receipts, finance or services.

**A separate owner-approved database safeguard installation is still required.**
This change deliberately does not add a new startup installation grant.
Publishing alone does not install these SQL functions/triggers. Until the
approved installation succeeds, the test mode shows a specific setup blocker
and ordinary cleanup continues under its existing rules. No new ORM tables or
columns are required for this trigger/function-only contract; existing managed
schema parity does not substitute for installing it.

The rollout order is: approve the exact target database and guard installation,
perform the reviewed atomic installation without deleting records, verify
readiness, then republish the merged app and test the dialog as a non-impersonating
superadmin. An actual cleanup remains a separate exact-target action in that
dialog. The owner is not expected to run SQL queries.

Read-only rollout checks found missing structural and guard prerequisites plus
a known earlier production receipt guard. See the
[prerequisite repair proposal](production-test-cleanup-repair-proposal.md) for
the evidence, separate approval boundaries and revised two-phase release
sequence. This proposal is not an installation or deletion approval; the
production rollout remains blocked.

The owner subsequently approved isolated implementation and testing of that
proposal. The rehearsal-only helper refuses non-fixture clients, performs only
the six pinned guard restorations and six named bindings, and never installs
schema or role grants. Cleanup now supports the exact reviewed earlier
production receipt guard without adding settlement/API recovery behavior.
Partial contracts and missing required tables remain blockers. This changes
neither the production-installation approval boundary nor the ordinary financial
protections. See the proposal for the isolated evidence and remaining gates.

## Focused verification

`npm run test:production-test-cleanup` runs isolated real-guard deletion,
finance, Toku and routed/browser regressions. `npm run check` checks types and
the native-dropdown policy. Fixtures exercise current managed schema and the
older cascade-history layout upgraded through the approved history installer.
They cover manual-paid/sent tests, financial/invoice blockers, forged authority,
stale previews, new/indirect references, shared-resource survival, rollback,
concurrent writers, retained shared delivery history and late callbacks.
No live provider is called. Browser evidence uses synthetic signed-in routes;
it does not prove a real production session.

Verification on 2026-11-20: all 11 focused files passed across the bounded batch
and corrected-fixture reruns (187 reported tests), and `npm run check` passed.
The broader `server/services/finalOffers.db.test.ts` and
`server/services/serviceOperations.db.test.ts` runs respectively reported five
managed-payment and twenty allocation-readiness failures. The same failures
were reproduced from unchanged source with the same local font assets, so they
were not bypassed or repaired by this cleanup feature.

The workspace restarted and its public page rendered. Its existing history
installer reported ready; its current-role installer and dependent manual-loss
prerequisite reported failures. Those installers were not changed here. Treat
those preview prerequisites separately from the new, not-yet-approved contract;
do not claim the signed-in production journey or production safeguards were
verified from this smoke check.

Earlier isolated repair verification: the cleanup suite passed 11 of 12 files
(207 reported tests passed, three failed). All cleanup and Toku files passed.
The remaining three finance failures were reproduced exactly from unchanged
source with the same dependencies/fonts; their shared service-start fixture
still uses retired operations/CX approval commands. `npm run check` passed.
The production rollout and real signed-in preview remain unverified and blocked;
this is not a full-suite pass or production activation.

Guided rollout preparation subsequently created the seven approved empty tables
in managed development only. The console-package, prerequisite and cleanup
integration checks passed forty reported tests; typecheck passed. The reviewed
startup-isolation change must reach main before production guard installation:
otherwise the existing allocation startup routine can undo the cloned receipt
binding or activate a broader feature. See the
[hands-on walkthrough](production-test-cleanup-walkthrough.md). Production
installation, exact-target preview approval and live verification are still open.

On 2026-11-29 the owner approved a sequencing split: complete this task as
release preparation, then use the normal task merge before the remaining live
installation. A main-chat handoff or manual code edit is not required. Verify
the real main-development target after merge; task-local development table
preparation is not proof of main schema parity. Production installation and
the non-impersonating superadmin preview remain separate, unfinished work.

Final preparation verification on 2026-11-29 reran the complete scoped suite
after synchronizing with the latest main source: all thirteen files passed
(219 reported tests). The finance fixture now uses the existing
subsection-preparation commands and SQL guard; its targeted rerun also passed
all 96 tests. Rebased typecheck and final whitespace checks passed. No
production logic or real records were changed to resolve those fixture failures.

# Superadmin cleanup controls

**Retained-history transition:** see
[`retained-quote-reference-rollout.md`](retained-quote-reference-rollout.md).
Ordinary quote activity/status is retained in place, not a deletable child.
The reviewed reference/guard transition is a precise schema prerequisite;
source completion does not establish managed-development or published readiness.

The owner requested permanent deletion of production test quotes, users and
companies. No production record is deleted as part of implementing this feature.

## Quote-owned intake records

Permanent quote deletion explicitly recognizes only the public, single-column
`quote_client_intakes.quote_id → quotes.id` and
`quote_prospects.quote_id → quotes.id` ownership references reviewed in
`0030_claimable_client_profiles.sql`. Their bilingual preview entries show the
affected counts and explain that only this quote's intake/link records are
removed. These descendants use the existing transactional plan, table locks,
signed preview, repeated authorization, exact confirmation and audit recording.

The client user, durable `client_prospects` profile, company, and other quotes'
links are not cleanup targets. Cancellation and assisted draft discard retain
these intake links and never invoke permanent-deletion cleanup. Unknown
references, including new columns on approved quote-child tables, remain blocked;
an approved table name is not approval for arbitrary references on that table.
Payment, finance, sent-offer, operational-service, immutable evidence and audit
protections are unchanged. A fresh preview can still expose other blockers.
The quote dialog omits the account/company cleanup-order instructions, which
remain relevant to their own deletion flows.

Isolated checks cover either intake table alone, both together, a shared client
and company with multiple quotes, retained profile/link row values, wrong-role
execution, inserted/updated stale dependencies, rollback after child cleanup,
and financial, sent-offer, service and unknown-reference blockers. Browser
fixtures render the actual server-owned intake descriptions in English and
Spanish with counts and the normal confirmation controls. Separate finance and
draft-discard tests verify retained intake links after those commands.
These are synthetic checks, not live signed-in or production confirmation.
No real records are deleted, no schema is applied outside disposable test
databases, and no deployment is performed.

Verification commands:

```sh
npm run check
node scripts/run-isolated-tests.mjs \
  server/adminDeletion.integration.test.ts \
  server/adminDeletionRelationships.integration.test.ts \
  server/adminDeletion.browser.test.ts \
  server/adminDeletionRouted.browser.test.ts \
  server/assistedDraftClosure.integration.test.ts \
  server/services/quoteFinance.db.test.ts
git diff --check
```

All six suites passed. The routed browser fixture now follows current ownership
protection (membership management does not expose the retired transfer option),
and the current organization-directory empty state. No ownership permission was
relaxed. Enlarged-text dialog titles wrap without horizontal overflow.
The running anonymous app preview loads, but does not expose signed-in cleanup;
the deletion screen was verified only through authorized synthetic fixtures.

## User-owned prospect cleanup

Explicitly confirmed **user** deletion now approves only the public single-column
`client_prospects.user_id → users.id` reference. This is not a generic table
allowlist or permission to follow additional references on the profile.
Unclaimed, claimed and review profiles follow the same guarded user deletion;
none of those states grants authentication or access. The bilingual dependency
entry identifies the account and profile state, places it under records to be
deleted, and warns that future claiming of that profile will no longer be
possible. Only the selected account's profile is included.

This uses the existing traversal, snapshot, locks, audit transaction and mapped
identity recovery. Changes to the profile or dependencies require fresh
confirmation, including changes during the provider checkpoint. Unknown nested
references and protected history still block without partial local cleanup.
Direct and indirect linked quotes retain folios/navigation and must be reviewed
and deleted separately. A quote deletion still retains the account and durable
profile; a company deletion still retains member accounts and their profiles.
There is no schema migration, force-delete control or real provider call for
this policy change. Production deletion, production readiness and real hosted
session verification remain separately approval-gated.

### Prospect cleanup verification (2026-10-27)

All seven focused files passed (98 tests including subtests), as did
`npm run check` and `git diff --check`:

```sh
node scripts/run-isolated-tests.mjs \
  server/adminDeletionProspects.integration.test.ts \
  server/adminDeletion.integration.test.ts \
  server/adminDeletionRelationships.integration.test.ts \
  server/adminDeletion.browser.test.ts \
  server/adminDeletionRouted.browser.test.ts \
  server/assistedDraftClosure.integration.test.ts \
  server/services/quoteFinance.db.test.ts
```

The prospect suite covers all three valid states; surviving unrelated profiles;
wrong-role and impersonated execution; direct and indirect quote folios;
quote-only and company-only retention; profile mutation and inserted nested
dependencies after preview; protected operational history; additional,
composite and differently targeted references; transaction/audit rollback after
child deletion; and mapped identity uncertainty, post-provider profile mutation
and explicit recovery with no repeat of recorded provider success.

The routed suite now also uses the real deletion router, service and disposable
database for a prospect-only account in English desktop and Spanish phone
journeys. It checks the deletion group, readable profile identity, claiming-loss
warning, exact confirmation, successful account/profile removal and completed
audit. Other routed regression journeys still use synthetic API responses.
All provider work in these tests is injected synthetic behavior, not live Clerk.

`Start application` restarted successfully with deletion schema readiness and
port 5000. The anonymous homepage preview loaded; it does not verify signed-in
cleanup. No production records/schema, provider identities, outbound settings or
publication were changed. Existing published-session and production audit
readiness work remains separate.

The completion validation's first concurrent run passed typecheck,
ancillary-services, direct-allocation, organization-management and code review,
but three sourcing/bidding integration cases exceeded their one-second fixture
round deadlines. The exact configured command
`node scripts/run-isolated-tests.mjs server/sourcingBidding.integration.test.ts server/sourcingBidding.browser.test.ts`
then passed unchanged in isolation (both files). No sourcing fixture or
application deadline was changed. `npm run build` also passed, with existing
large-chunk and CommonJS `import.meta` warnings. A further completion validation
determines the final configured-check status; the isolated rerun is not claimed
as a passing concurrent run.

## Historical unnamed companies

- A null, empty or whitespace-only company name is displayed as
  **Empresa sin nombre / Unnamed company (`company ID`)**. Its exact, server-owned
  confirmation is **`DELETE COMPANY <company ID>`**. Different unnamed companies
  have different phrases; `DELETE`, an empty phrase or a generic unnamed label
  is never accepted.
- Named companies use their trimmed name for display and **`DELETE <name>`**.
  Trimming is display/confirmation only: deletion preview never rewrites stored
  names. Even a surrounding-whitespace change still invalidates the signed
  preview because the fingerprint contains the raw record.
- Apply rebuilds the same server plan and compares the exact confirmation.
  Authorization, impersonation denial, dependencies, reason, audit retention,
  locks and token expiry remain unchanged. No rename is required to delete an
  otherwise eligible historical unnamed record.
- Ownership, membership, root-company and compatibility-profile dependency
  labels use the same nonblank identity. Existing name/email enrichment and
  dialog wrapping work can extend these displays without changing confirmation
  authority.

### Name-write audit and isolated evidence

Client creation and canonical admin creation/update already reject blank names.
The compatibility company create/update routes, both Mover profile PATCH routes,
admin Mover edit, legacy partner registration/creation, and the database browser's
Mover row writes now reject explicit non-string/blank names server-side.
Storage entry points also reject blank authored Mover names. A partial update
which omits the name remains allowed, including for existing malformed records.
There is no historical-data backfill or database constraint migration.

Checks performed against disposable synthetic databases:

```sh
node scripts/run-isolated-tests.mjs \
  server/adminDeletion.integration.test.ts \
  server/adminDeletionRelationships.integration.test.ts \
  server/adminDeletion.browser.test.ts \
  server/adminDeletionRouted.browser.test.ts \
  server/companyNames.integration.test.ts \
  server/companyNameValidation.test.ts \
  server/companyAuthorization.test.ts
npm run check
```

The deletion API suite covers nullable historical names (temporarily permitted
only in its isolated schema), empty, spaces-only, normal and padded names;
distinct unnamed targets; exact/wrong/mismatched confirmations; stale snapshots;
dependency blockers; unauthorized/impersonated callers; retained member
accounts and completed audit records. The rendered dialog suite covers the same
name categories in English and Spanish, on desktop and phone, with wrong
confirmation disabled and eligible confirmation submitted exactly. Existing
deletion suites continue to exercise protected records, expiry, provider
recovery and routed dependency navigation.

The company-write API/database tests cover canonical and compatibility company
routes and storage, while the lightweight middleware test covers name guards
and database-browser dispatch. An existing onboarding test fixture was given
the active Mover role required by the real router; no authorization rule was
relaxed.

All seven test files and the type check passed. The application restarted with
deletion schema readiness reported. The anonymous preview capture showed the
sign-in page: real signed-in UI/session verification was **not** performed.
Rendered dialogs were verified with isolated synthetic sessions and API
responses, not production accounts. Production repair still awaits an approved
rollout and a user-run guarded deletion. No production record, schema,
configuration, publication or outbound setting was changed.

## Operator flow

- Quotes: **Cotizaciones** at `/admin/dashboard/quotes`: the explicitly labeled
  **Eliminar permanentemente / Delete permanently** action beside each quote's
  details action. It is also above the workspace in
  `/admin/dashboard/quotes/:quoteId`. These are the current routed screens,
  not the obsolete dashboard's embedded QuotesManagement component.
- Users/companies: **Empresas y usuarios / Companies & users** at
  `/admin/dashboard/usuarios` (users: `?tab=users`). Each row has a named trash
  action. The same workflow is in the identity summary on
  `/admin/dashboard/users/:userId` and organization summary on
  `/admin/dashboard/companies/:companyId`.
- Open the preview first. It identifies linked quote folios with detail links,
  lists owned companies, shows affected row counts, and explains blockers.
- Delete linked quotes separately before a user or company. Company ownership
  must be removed/reassigned or the company deleted before deleting its owner.
- Following a linked quote includes a **Return to record and refresh preview**
  action. Deleting that quote returns to the original user/company detail with
  a fresh preview open. Reviewing without deleting can use the same return
  action. Every record still needs its own exact confirmation and reason.
- A failed, stale, expired or ambiguous operation keeps the dialog open and
  blocks resubmission until the preview is refreshed. Do not assume a network
  failure means the provider account is intact; read any recovery warning.
  A missing preview after a lost response is not a deletion-success receipt:
  return to the list and ask an authorized operator to review audit/recovery state.
- Type the exact displayed confirmation and enter a reason of 3–240 characters.
  This is permanent; it is not cancellation, suspension, or a recycle bin.
- Company deletion does **not** delete its members' accounts.
- User deletion removes the mapped Clerk account as well as local roles,
  memberships and identity mapping, freeing the email for registration again.
  A local-only account never causes an email-based provider search/deletion.

### Dependency-based order (English / Español)

1. **Review quotes / Revisar cotizaciones.** Follow each folio to its existing
   quote workspace. Separately delete only eligible test quotes with their own
   exact confirmation and reason. A protected quote is not a request to erase
   payment, sent-offer, cancellation or operational history. Stop and obtain
   authorized review if retained history prevents deletion.
2. **Resolve remaining blockers / Resolver bloqueos restantes.** Named records
   explain the relationship (invitation author, service customer/event author,
   assigned partner, membership, etc.). Unknown populated references have an
   explicit schema-review explanation and no invented destination.
3. **Resolve ownership / Resolver la propiedad.** From an owned business link,
   use its existing **Manage relationships → Transfer ownership / Gestionar
   relaciones → Transferir propiedad** reviewed command with an eligible active
   member, or separately delete an eligible business. Transfer is not an ordinary
   member-role edit. The existing command validates canonical/mover ownership
   and updates both together. Ordinary membership never requires deleting the
   business.
4. **Return, refresh, explicitly confirm / Volver, actualizar y confirmar.**
   Quote, company and user dependency details carry an allowlisted canonical
   return destination. Returning reopens the original target's preview; successful
   separate deletion also returns there. Confirmation and reason are cleared on a
   new snapshot. Nested dependencies preserve the original return target. No
   parent deletion is automatic.

The preview separates **Must resolve first / Debe resolverse primero**,
**Will be deleted or unlinked / Se eliminará o desvinculará**, and
**Will remain / Se conservará**. Each known relationship has readable bilingual
labels/reasons, counts and safe display fields. Membership entries name the
person and canonical business, including legacy partner membership mappings.
Known service/assignment relationships link to the associated quote workspace,
where the operator can inspect its service and commercial history. There is no
new service, financial or history deletion command.

Lists initially display ten relationship groups and ten records per group.
Visible/total counters and **Show more / Ver más** reveal every remaining known
record. This is display pagination over the complete authoritative snapshot, not
a truncated server sample. Hidden pages never remove blockers. Unknown
references expose their count and review explanation but not arbitrary row
contents, guessed links, provider subjects or invitation hashes.

### Explicit dependency policy matrix

This is a presentation of the existing policy, not expanded deletion authority.
Only `referenceAction` in `server/adminDeletion/policy.ts` decides automatic
effects; every other populated foreign key remains blocked.

| Relationship | Must resolve first | Permitted automatic effect | Will remain |
| --- | --- | --- | --- |
| User → directly linked quotes (customer, assisting employee, lead, creator, follow-up/at-send/confirmation owner, price author) | Review each folio; separately delete only eligible quotes | None | Protected quote history |
| User/business/mover → quote invitation, bid, attachment, offer, dispatch or service references | Known direct/indirect folio links, including service timeline/checklist → service → quote, collection event → collection → quote and assigned resource → dispatch → quote | None through account/business deletion | Financial, sent-offer and operational evidence |
| User → canonical company owner or compatibility mover owner | Transfer ownership using existing reviewed command, or separately delete eligible business | None | Business and other members until separately authorized action |
| User → ordinary canonical/partner membership | Not a business-deletion prerequisite | Delete that user's allowed membership rows | Business and all other member accounts |
| User → invitation issuer/accepted user; other membership inviter/updater; role grantor | Any separate protected reference still blocks | Unlink only explicitly nullable, allowlisted attribution columns | Invitation evidence, other people's memberships/roles |
| User → owned role, admin permission, identity mapping, reset token, access request, saved address or signup exemption | Other blockers must be resolved | Delete only the explicitly allowlisted owner column's rows | Retained audit; other people's grants |
| User → mapped Clerk subject | Real active non-impersonating superadmin plus fresh exact confirmation | Existing checkpointed mapped-subject recovery only | Deletion audit; no email search or background retry |
| Business → canonical/partner memberships | Not member-account deletion | Remove associations | Named member accounts and sign-in, access to other businesses |
| Business → documents, vehicles, crews, schedules, exceptions, availability, status history, saved addresses | Any protected descendants or resource assignment block first | Delete only existing allowlisted owned records | External blobs are not erased |
| Business → participation review, document events, vehicle schedule events or assignment/reservation history | Keep blocked unless an existing approved policy explicitly allows the reference | No new cascade | Protected/review-required evidence; use canonical business/quote detail when known |
| User/mover → ratings, rating requests, document-requirement events or payment configuration | Existing retention/review blockers remain; known quote-linked evaluations lead to their folio | None | Evaluations, requirement history and payment configuration |
| Both-classified business + compatibility mover profile | One canonical target, same ownership prerequisites | Existing company deletion applies to both client and partner capabilities and linked profile | Member accounts; protected history |
| Eligible quote → inventory, quote services/add-ons, invitations/bids, intake attachments, guest capture, calculations/documents | Any financial/operational, installed bid-history guard or unknown descendants block first | Existing owned-record deletion | Immutable audit/idempotency history |
| Eligible quote → status/activity | Verified retained-reference schema required, not a generic ordinary-history hold | None; history rows are never deleted, nulled or rewritten | Original rows, IDs, timestamps, attribution, quote IDs and stable original identity |
| Quote → pending notifications / unapproved pending, held or dry_run CRM, settled CRM (sent, failed) | In-flight/ambiguous email; CRM rows the worker can select (active release approval on pending/dry_run), any attempted pending/dry_run row, or an unknown status block | Remove eligible pending work and settled CRM logs with the quote | Uncertain deliveries require review, not retry/erasure |
| Quote → receipts, finance events, payment windows, offers, charges, cancellation/refund or operational services; confirmed commercial commitment | Always blocks deletion | None | Financial, sent-offer and operational history |
| Allowlisted nullable conversations, WhatsApp/support links or user-attribution configuration/history | Other blockers still apply | Unlink only the approved nullable column | Historical record/content |
| Unknown schema/table/column or unsupported composite reference | Honest count and schema-review explanation, no fabricated destination | None, even if database FK says CASCADE | All such records |

New dependency names, membership/business labels, linked quote eligibility and
known indirect relationships are included in the signed digest. Execution locks
the reviewed evidence tables and recomputes the full snapshot. A rename,
membership/ownership update or changed quote/history invalidates the token, even
if the root record did not change. The same check runs again after the provider
checkpoint; a new dependency then leaves an inactive account and retained
associations for explicit recovery review rather than silently deleting them.

## Safety boundaries

- The server authorizes the real, active superadmin in the superadmin workspace,
  not `canManageUsers`, an arbitrary wildcard role, or client-submitted identity.
  Impersonation is denied. Self, superadmin and initial-admin accounts are protected.
- All permission checks are repeated at the write boundary. Preview tokens are
  signed, target/operator-bound, expire in 15 minutes, and bind a dependency
  snapshot. Changed rows require a refreshed preview and new confirmation.
- Financial, offer, payment, cancellation/refund and operational history block
  deletion. Unknown populated reference tables also block rather than silently
  following PostgreSQL cascades.
- Unattempted pending CRM work and pending pre-quote notifications are removed
  with their quote, so they cannot be delivered later. Terminal CRM outcomes
  (`sent`/`failed`, never reselected) and unapproved `dry_run` rows are local
  delivery logs and are removed with the quote. The CRM worker only selects
  pending/dry_run rows with an active release approval, so those rows, a retry
  after an attempt, an unknown CRM status and in-flight/uncertain email remain
  blockers: deleting them could still send the deleted quote's lead. Before any
  provider call the worker durably claims the row (increments `attempts` only if
  it is unchanged and still approved), so an in-flight delivery stays blocked
  even if its approval is revoked, and a row deleted first is never sent.
- Quote audit/idempotency history, deletion audit, and existing conversation/
  message history are retained. Eligible conversation foreign keys are unlinked;
  deleting accounts is not a historical-message or file-blob privacy erasure.
- The application-wide pool remains read-only. A private writer is used only
  after authorization, current preview validation and confirmation. Request
  fields are never used as SQL identifiers. Migration mode and global outbound
  email/payment safeguards remain unchanged.

## Interrupted identity deletion

The provider and local database cannot share a transaction. Before calling
Clerk, persist a recovery operation and deactivate the local account. After
provider deletion, recheck the dependency snapshot before deleting local data.
If either boundary fails, retain the inactive account and a review state.
Never report success or automatically reactivate/retry an uncertain operation.

To resume, a superadmin opens a fresh preview, reviews the recovery warning and
current blockers, and explicitly confirms again. Previously recorded successful
provider deletions are not repeated; a mapped subject already absent at Clerk
is safe to reconcile as absent. No real Clerk account was removed during tests.

## Schema and publishing

The original cleanup table is `admin_deletion_operations`, with soft references and a
unique `(kind, target_id)` index for audit/recovery. It is excluded from reusable
launch exports. The additive migration is
`migrations/admin_deletion_operations.sql`.
The isolated local launch rehearsal initializes the same empty table.

Startup performs a read-only readiness check. Missing storage disables deletion,
not authentication or quote reads. The one exception, owner-approved on
2026-11-05, is the retained quote-history safeguard
(`migrations/0076_retained_quote_references.sql`): when its readiness check
fails, startup installs it once under an advisory lock with short lock/statement
timeouts, keeping every history row (see
[`retained-quote-reference-rollout.md`](retained-quote-reference-rollout.md)).
A failed install rolls back, logs `admin.history_retention_install` and leaves
quote deletion blocked with its explicit message.

**Production rollout is still unverified and requires separate approval.**
Before enabling cleanup, an authorized operator must read-only check the
published database for all nine expected columns (`id`, `kind`, `target_id`,
`actor_id`, `state`, `reason`, `details`, `created_at`, `updated_at`) and the
unique `(kind, target_id)` index on `public.admin_deletion_operations`.
If absent, separately approve only the additive SQL in
`migrations/admin_deletion_operations.sql`, review the resulting schema diff,
and arrange the approved rollout/restart so readiness is rechecked.
Do not approve unrelated financial migrations or development-data replacement.
No production schema change, publication, or production deletion is part of this
implementation. An absent table/index must continue to disable deletion.

## Verification

Run the isolated deletion integration/browser tests along with the existing quote
visibility, persistence and clean-launch dataset tests. Integration tests use a
synthetic database, the real router/service, read-only application pool, and
reviewed quote guard migration. Browser tests render the real dialog and canonical
list/detail pages using the real query hooks, Wouter routing and layouts with
browser-only synthetic API responses and a test-only provider alias. They do not
bypass application authentication.

### Cleanup integration verification (2026-10-22)

- `server/adminDeletion.browser.test.ts`: shared dialog confirmation, blocked
  links, unavailable/denied capabilities and Spanish/English phone layouts.
- `server/adminDeletionRouted.browser.test.ts`: actual current quotes list and
  details, both canonical organization tabs and details, separate linked-quote
  cleanup then parent deletion, fresh lists/counts, double click, failed
  refresh, stale preview, uncertain provider result, recovery warning, browser
  back, same-session impersonation change with an in-flight preview, unauthorized
  controls and missing schema.
- `server/adminDeletion.integration.test.ts`: actual router/service on a fresh
  synthetic database; repeated authorization, protected targets, expiry,
  target-bound tokens, financial/unknown-reference blockers, audit retention,
  concurrent requests and mocked Clerk recovery/404 handling.
- Also run quote-workspace browser, quote visibility, quote persistence repair,
  clean-launch dataset tests, `npm run check` and `npm run build`. Results and
  any remaining workspace-wide check blockers are recorded in the task handoff.

Recorded results:

- All seven listed isolated test files passed (24 tests including integration
  subtests). The routed suite also checks leaving a detail while deletion is
  pending: late success refreshes the list without redirecting the operator.
- `npm run build` passed. Existing bundle-size and CommonJS `import.meta`
  warnings remain.
- `git diff --check` passed.
- Completion review identified two previously deleted but still referenced
  runtime assets: `brand/v1/logos/official-reverse.svg` and
  `brand/qr-truck-cartoon.webp`. Both were restored unchanged from project
  history. `server/quotePdfAssets.integration.test.ts` verifies image decoding
  and real legacy quote PDF generation in Spanish and English with a synthetic
  quote; no email delivery is invoked.
- `npm run check` passed after synchronization with the main project's completed
  database-audit fix. Before synchronization it reported that unrelated logging
  event-type error; the incoming main version fixes it. Both
  `server/adminDatabase.browser.test.ts` and `server/adminDatabaseAudit.test.ts`
  also passed after conflict resolution (four additional tests).
- Restarting `Start application` failed its existing clean-launch preparation
  guard: the private setup-only dataset/rehearsal is unavailable in this fork.
  The app-preview screenshot therefore failed with connection refused. No
  launch safeguard was bypassed, restored data used, or private dataset generated
  to work around it. A Spanish mobile screenshot of the actual routed deletion
  dialog was captured and visually inspected within the synthetic browser suite.

**Not verified by synthetic evidence:** a real active superadmin session and
ordinary/impersonated sessions at the published origin, hosted Clerk deletion/
re-registration, and published database readiness. Those checks require a
separately approved disposable account/quote plan; never test with existing
production records. The signed-in production UI is not verified by an anonymous
preview screenshot.

### Actionable dependency verification (2026-10-24)

- Seven isolated test files passed (29 tests including integration subtests):
  `server/adminDeletion.integration.test.ts`,
  `server/adminDeletionRelationships.integration.test.ts`,
  `server/adminDeletion.browser.test.ts`,
  `server/adminDeletionRouted.browser.test.ts`,
  `server/adminQuoteVisibility.integration.test.ts`,
  `server/quotePersistenceRepair.integration.test.ts`, and
  `server/freshLaunchDataset.test.ts`.
- The added relationship suite invokes the real existing reviewed ownership
  transfer command for client and both-classified businesses. It verifies stale
  deletion tokens after transfer, named ordinary memberships, surviving
  businesses/member accounts, changed display evidence, hidden invitation hashes,
  service-timeline → service → quote links and assigned-vehicle → dispatch →
  quote links. Its synthetic database permits the existing account-management
  command; the original deletion suite separately retains its read-only general
  application pool assertion.
- The router/service suite also verifies that a new membership inserted during
  the mapped-provider checkpoint is **not** silently deleted: execution stops,
  the account stays inactive, associations survive, and recovery needs explicit
  fresh review. Clerk calls remain mocked throughout.
- The routed browser suite uses the actual user/company/quote pages and existing
  ownership-transfer editor, with synthetic browser API responses. It covers
  transferring ownership without deleting the business, separately deleting an
  eligible owned business without deleting its owner, returning to a freshly
  opened empty confirmation, all three dependency groups, both capabilities,
  named paginated records, protected/unknown blockers, direct/indirect folio
  navigation, and existing authorization/recovery paths in English and Spanish.
- `npm run check`, `npm run build` and `git diff --check` passed. Existing bundle
  size and CommonJS `import.meta` build warnings remain.
- **Broader regression not passing:** `server/quoteWorkspaces.browser.test.ts`
  reaches a final-review version-conflict warning, then times out filling the
  disabled **Customer contact outcome** field at line 323. No quote-workspace or
  final-review source was changed in this task. An unchanged tracked-HEAD archive
  baseline attempt stopped earlier because the ignored
  `client/src/components/brand/UsgIcon` source was absent from the archive, so an
  identical baseline failure was **not** established. This is not represented as
  passing evidence and the existing conflict safeguard was not bypassed.
- `Start application` restarted successfully with authentication, notification
  schema and deletion schema ready, and the server listening on port 5000.
  The anonymous app-preview capture displayed the real sign-in page, not the
  signed-in deletion UI. A synthetic Spanish phone capture of the actual routed
  dependency dialog was inspected separately. Auth was not bypassed.

No production records, production schema, outbound activation, real provider
deletion/re-registration or publication were performed. The separately tracked
published-session and production audit-storage checks remain outstanding; local
startup readiness does not establish published readiness.
