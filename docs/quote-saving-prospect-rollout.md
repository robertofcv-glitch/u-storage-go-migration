# Quote saving: prospect schema compatibility and safe rollout

## Status and evidence

Code and schema-source repair only. No production writes, publication, database
copy, reset, customer-request replay or outbound activation is authorized here.

The earlier read-only production diagnosis correlated `POST /api/quotes/partial`
at 2026-10-25 03:17 UTC with HTTP 500 / PostgreSQL `42P01`, stage `draft-save`.
Catalog evidence showed `quote_number_seq` present and `quote_client_intakes`,
`client_prospects`, `quote_prospects` absent. Sanitized logs did not disclose the
failed relation, so this is evidence of a known mandatory compatibility gap, not
proof that every other dependency is installed. A subsequent read-only catalog
recheck in this session was blocked by unavailable authenticated database access;
repeat the target-specific inspection before approving rollout.

The final log snapshot also contained production authentication-readiness errors
for `partner_company_memberships` (one missing required column, not named in the
sanitized event). This is an additional release blocker, not authorization to
install the whole membership/partner feature set. Resolve the exact difference
through the same target-specific, separately approved schema review before
claiming signed-in production saves work.

## Write contract

| Dependency | Contract |
| --- | --- |
| `quotes`, `quote_number_seq` | Existing ORM quote shape, sequential allocation on the scoped writer; never reset or fill sequence gaps. |
| `quote_client_intakes` | Mandatory provenance for every new quote, even before contact exists; quote PK/FK with cascade. |
| `client_prospects` | Required normalized prospect lifecycle, user PK/FK with cascade, validated `client_prospects_lifecycle` CHECK. |
| `quote_prospects` | Non-authorizing association, quote PK/FK with cascade, user FK, validated `quote_prospects_state` CHECK. |
| Prospect indexes | Partial unique `client_prospects_claimable_email` on email for unclaimed/non-null email; email/phone lookup indexes from schema source. |
| Identity boundary | Full selected columns of `users`, `user_roles`, `auth_identities`; `user_id` probes in `admin_permissions`, `mover_profiles`, `company_memberships`, `partner_company_memberships`. |
| Budget / submission | Existing `quote_access_rate_limits`, `guest_quote_submissions` contracts, authorization and per-draft locking remain required. |
| Add-ons | Existing catalog resolution and quote/add-on links stay in the quote transaction; selected add-ons retain their own configuration/readiness checks. No blanket launch approval. |
| Storage measurements | Optional independently checked columns; unrelated captures still work without them. Requested non-null measurements must fail atomically if unavailable, never silently disappear. |
| Sourcing | Absent `sourcing_launch` means no approved direct launch, not a reason to block basic capture. Installed launch errors still propagate. Current ORM quote fields remain part of the base schema compatibility review; do not approve the full sourcing rollout just to save drafts. |

The quote insert, intake, prospect user/role, association, add-on links and entered
storage metadata remain a single business transaction. Guest prospect association
does not grant quote ownership, verified identity, staff access, or company
membership. Personal/company association still requires existing authorization.

Editing an old draft with no intake marker does not create provenance or backfill
historical users. A new no-contact storage capture records only an intake until
contact arrives. Public anonymous routes still require email or phone; this
repair does not weaken that validation.

## Schema authority and preparation

- `shared/schema.ts` exports `shared/clientProspectSchema.ts`; `drizzle.config.ts`
  uses that root. Both lifecycle CHECK constraints now live in this schema source
  alongside the tables, keys and partial unique index.
- `migrations/0030_claimable_client_profiles.sql` is the earlier reviewed additive
  definition. It is not an automatic production migration. The current prospect
  contract needs no additional trigger/function omitted by the ORM export.
- The established `npm run dev:launch` preparation exports the root schema for a
  new **loopback-only** launch database and applies reviewed additive definitions
  after checking its prepared-dataset marker. It never establishes the managed
  development database's authority over production.
- `scripts/post-merge.sh` deliberately does not migrate restored/source or
  production databases. This repair does not change that policy.
- Disposable tests now prove the exported schema alone contains the prospect
  CHECK constraints. Other features' trigger guards remain separate prerequisites;
  a successful export is not evidence of full commercial/finance readiness.

## Owner-approved release checklist — not executed

1. Confirm the published deployment and production database association through
   Publishing/Database settings. Separately identify the managed development
   database and the loopback launch preview. Never substitute one for another or
   expose connection strings in logs.
2. Obtain fresh read-only catalogs for both managed targets: tables, columns,
   types/defaults/nullability, primary/foreign keys, validated checks, partial
   unique index and sequence privileges. Confirm all current base quote columns
   and selected-contact identity dependencies as well as the three prospect
   tables. Preserve existing optional columns and native guards.
3. Review the supported development/schema preparation and proposed Publish
   schema changes **before applying them**. The intended prospect difference is
   additive: these three tables with their keys, checks and indexes. Stop on
   drops, inferred renames, truncation, sequence recreation, unrelated feature
   activation, historical normalization/merges, or any request to replace live
   data. Resolve differing target inventories before proceeding.
4. Keep production data intact. Do **not** choose overwrite-from-development,
   import the clean launch dataset, recreate the database, bulk backfill intake
   markers or reset the sequence. Confirm backup/recovery evidence as part of
   the separate release approval.
5. Only after explicit target-specific approval, use the supported Publish schema
   flow, with the reviewed development/schema source, to install compatible
   additive prerequisites and publish this code. If the flow cannot express the
   required keys/checks/index, stop for approval rather than improvising direct
   production SQL or build/startup migration hooks. Code publication by itself
   is **not** evidence that a missing relation was installed.
6. Preserve existing migration, outbound, worker, read-only and commercial
   controls. The old exact-digest quote repair payload is unchanged and is not
   prospect-schema authority. This work adds no startup/build/request DDL.
7. Reinspect production catalogs read-only and confirm `quote.schema_checked`
   reports ready, including the writable quote connection. Missing prerequisites
   should leave saving blocked with `QUOTE_SAVING_UNAVAILABLE`, HTTP 503,
   `outcome: not_saved` and a safe support reference, rather than a raw DB error.

## Post-rollout verification — separate approval required

With real authorized sessions and an explicitly approved synthetic contact:

- Public and embedded guest: email-only and phone-only capture; retain form
  contents on a blocked save; retry the same session without duplicate drafts.
- Signed-in Personal and client-company: preserve user/company context; deny an
  outsider or revoked membership. Never infer authority from a matching contact.
- Assisted: start, edit, retry/recover, finalize; preserve actor attribution and
  the same account identity. A historical draft edit must not create intake
  provenance or retroactively grant reference access.
- Inspect saved quote/intake/association and contact privacy; finalize twice and
  receive the same reference, one submission, no duplicate quote. Do not replay
  failed customer submissions automatically.
- Confirm receipts obey existing delivery suppression. Saving does not authorize
  email/CRM delivery, payments, holds, background activation, or direct sourcing.
- Confirm safe logs contain classification/support references, not contacts,
  SQL parameters or authentication material.

If verification fails, stop further writes and preserve evidence. Do not drop
additive tables or delete newly captured data to revert code. Review any app
rollback against the additive schema and keep the quote-write approval boundary
closed until compatibility is established.

## Local verification

Isolated synthetic PostgreSQL tests cover each missing prospect relation,
startup and stale runtime readiness, missing lifecycle/index guards, unchanged
sequence on preflight rejection, injected prospect failure with full rollback,
successful retry and stable receipt, absent optional sourcing, no-contact
provenance, historical draft edits, identity races, Personal/company and assisted
scoped writers, and unrelated write/outbound denial. They do not prove a live
provider sign-in or a real post-publish save.

`npm run check` and `npm run build` passed; the local `/quote` preview starts and
renders. Two additional browser checks are not green: the account-detail review
contact expectation in `server/clientProspects.browser.test.ts`, and the
post-recovery “New assisted sale” navigation in
`server/assistedQuoteStart.browser.test.ts`. The former reproduces on unchanged
HEAD. Comparing the latter on an archived HEAD was inconclusive because that
snapshot lacks an ignored brand component needed to boot its browser fixture.
The current assisted suite's other twelve scenarios, including Spanish/English
input retention after known saving failures, passed. These failures remain
explicit follow-up work; do not interpret integration success as full browser
or real-session approval.
