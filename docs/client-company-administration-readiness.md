# Users, Movers and Client Companies — audit and readiness

## Identity and ownership contract

`users` identifies a person. Active/inactive client/mover profiles and platform
role assignments belong to that person. Membership roles are not platform roles.
`companies` and `company_memberships` are canonical organizations and relationships.
Mover profiles/memberships remain operational compatibility identities, not a
second business directory. Both-classified companies appear in both directories
with the same ID. No automatic reclassification or historical repair is included.

Operations partner configuration remains in the existing Operations partner
management journey. Membership/ownership maintenance never moves quotes, paid
services, vehicles, personnel, documents, accepted offers or payment history.

### Creation audit

| Reachable path | Organization writes |
| --- | --- |
| Clerk verified-identity bridge, local registration | None for clients |
| Placeholder/intake client identity | None |
| Personal quote creation, partial save/retry/finalize | None |
| Verified guest quote claim/reopen | None; personal owner remains authoritative |
| Personal saved-address create/read/edit | None |
| Administrator granting a supported person profile | None |
| Administrator attaching/moving an existing mover member | Membership only; no mover profile/company creation |
| Explicit `POST /api/client/companies` | Atomic client company + owner membership + idempotent audit |
| Deliberate new-mover onboarding/admin partner creation | Existing partner provisioning remains valid |

Client-group creation requires a verified authenticated account, a trimmed
2–200 character name, explicit confirmation and a stable request ID. Concurrent
retries serialize per creator and reuse the same committed result. Personal
records are never assigned to the new group. Invitations are explicit membership
capabilities; generating a link does not send an email or create a business.

Historical automatically created client companies are **preserved**. A client
who previously had such a company can select it as a company workspace. Its
existing company-associated records are not silently converted to Personal.

## Client capability matrix

| Action | Personal | Company owner/admin | Company member | Company viewer |
| --- | --- | --- | --- | --- |
| Read scoped quotes/moves/totals/addresses | Own unassociated records | Selected company's associated records | Same | Same |
| Create quote/address | Yes | Yes | Yes | No |
| Edit shared addresses | Own personal address | Yes, in selected company | Yes, in selected company | No |
| Invite/change/remove non-owner client members | N/A | Yes, with owner protections | No | No |
| Edit quote inventory, acceptance, payment, cancellation, ratings | Existing authorized customer only | Existing authorized customer only | Existing authorized customer only | No |
| Grant platform permissions | No | No | No | No |
| Transfer organization ownership | N/A | Superadmin reviewed operation only | No | No |

Company policy deliberately does **not** invent collective purchasing/signatory
authority. Another member can inspect safe quote information but cannot become
the quote's authorized customer merely through company membership. Operational
memberships in a both-classified organization retain their existing compatibility
policy; client team controls cannot edit mirrored operational memberships.

## Workspace boundary

Every scoped request carries `X-Client-Workspace: personal|<company ID>`.
Document/checkout links use an explicit `workspace` query value validated by the
same server policy because browser navigations cannot attach custom headers.
Personal is the fresh dashboard default. No API automatically selects the first
membership. Company association requires active membership, eligible client role,
active company and write permission where applicable. Headers/body mismatches
are denied. Data lists, totals, addresses, draft creation and detail entry points
share the same server context. Legacy identity-address reads use the same filter.

The selected scope is labeled in ES/EN and represented in the URL. URL/history
selections are revalidated, not trusted. The persistent shell stays mounted;
each workspace gets a separate query cache and remounted private section. Its
abort controller retires pending reads on switch, and form changes prompt before
switching. New dashboard drafts use a fresh, context-local quote session rather
than inheriting the public wizard's session. Company access is rechecked on
focus and periodically; an explicit access-denied response retires company
content and returns to Personal. No company is created during recovery.

## Relationship maintenance and concurrency

Non-impersonating effective superadmins with both module permissions can review
then apply add/remove/move/ownership changes. A move is not an additional
membership. The preview fingerprints current organizations, memberships,
compatibility rows, owner profiles and target account status. Apply reacquires
sorted organization locks and compares the fingerprint before writing.
Stale previews, existing destination membership, inactive targets, last-owner
removal and ambiguous owner/compatibility mappings fail with a review state.

Transfer promotes a different active existing member, demotes the selected old
owner to admin, and updates canonical and mover owner references atomically.
Membership changes and audit evidence commit together. No uniqueness conflict
causes an automatic merge or a reassignment of another mover.

Local account-email changes are rejected: a local edit cannot change the
provider-verified sign-in identity. Profile grants do not provision movers.
Existing guarded permanent deletion remains authoritative: non-impersonating
superadmin, protected identities, separate linked-quote deletion, dependency
review, reason/confirmation, provider identity recovery and retained audit.
Organization deletion does not delete member accounts.

## Read-only hygiene and separately approved cleanup

The administration reconciliation report identifies missing compatibility rows,
ambiguous mover mappings, owner-reference conflicts, orphaned relationships,
parity discrepancies and pending/expired invitations, with record links.
Client memberships intentionally without operational counterparts are not
reported as missing mover access. A finding is not permission to merge.

Before any historical cleanup:
1. Obtain separate approval for a private, read-only inventory of candidate IDs.
2. Prepare per-record before/after owner and membership mappings plus quote,
   address, invitation, payment/service and operational dependencies.
3. Identify ambiguous records as unresolved; do not guess matches.
4. Have the owner approve the exact correction set, backup/recovery plan and
   environment. Apply only in a separately approved task, with new evidence.

No production records were inspected, repaired, merged or deleted for this work.

## Evidence and deployment prerequisites

Isolated evidence:
- `server/clientWorkspace.integration.test.ts`: real routes/auth bridge with
  controlled Clerk, disposable PostgreSQL, explicitly installed compatibility
  trigger definitions (without backfill); optional companies, concurrent create
  retry, workspace reads/counts/details/addresses, viewer/cross-company denial,
  invitations, revocation, stale/concurrent relationship changes and existing
  mover owner transfer.
- `server/clientWorkspace.browser.test.ts`: production-compiled actual app,
  routes, shell and hooks with synthetic Clerk/API responses; ES/EN desktop and
  mobile, explicit creation, workspace switching, refresh/direct URLs, retired
  delayed responses, private form reset, unsaved-work warning, viewer controls
  and revoked-scope recovery.
- Existing quote submission/claim, company authorization and guarded deletion
  integration suites remain regression checks.

The pre-existing `server/launchJourneys.integration.test.ts` cannot execute:
its fixture has duplicate `context` declarations, missing loop/test boundaries
and unrelated out-of-scope substitutions in provider-session setup. This is
not a successful launch check. The isolated workspace and submission suites
provide the client evidence above; broad launch-journey fixture restoration
remains separately tracked rather than rewriting unrelated provider/media,
inbox and commercial journeys here.

Before an approved rollout, verify the canonical tables, indexes and reviewed
compatibility trigger definitions from `migrations/0003_generalized_companies.sql`
are already installed. Do **not** rerun its historical company/quote/address
backfill as a setup step; review missing trigger installation separately.
No new schema migration, publication, outbound activation, billing activation,
production cleanup or commercial-launch approval is included.

Synthetic provider tests do not prove real Clerk email verification, provider
email changes/recovery, invitation delivery or published-origin cookies.
Real verified client/owner/member/viewer and superadmin sessions, two companies,
refresh/back/revocation and production-origin authorization still require an
approved rollout verification. Anonymous preview inspection cannot verify a
signed-in page. Existing launch, read-only and outbound safeguards remain enabled.

### Final local verification

- TypeScript check and production build passed (existing bundle-size and CJS
  `import.meta` warnings remain).
- Workspace persistence suite, quote submission/claim suite, company
  authorization suite and guarded deletion integration suite passed.
- Workspace ES/EN desktop/mobile browser suite and dashboard cache tests passed.
- Guarded deletion routed-browser suite passed after updating its stale
  empty-state and quote-open locators to the current submitted-quotes UI.
- The configured seven-file ancillary-services regression workflow passed.
- Preview restarted on port 5000 with clean startup logs. Anonymous inspection
  of `/dashboard/company` correctly displayed Clerk sign-in, not protected data.
- Broad launch fixture remains blocked as described above; it was attempted,
  not skipped or represented as passing.
