# Account lifecycle verification

Date: 2026-10-27. Scope: this working tree and disposable fixture databases.
No production cleanup, real invitation, live provider deletion, production schema
change, or publication was performed by this task.

## Evidence boundaries

- **Source:** traced both add paths, creation dialogs, canonical/mirrored
  memberships, identity provisioning, deletion planning/execution and cache refresh.
- **Serving preview:** restarted `Start application` after the application changes.
  Startup reports authentication and deletion-schema readiness, then serves port
  5000. An unauthenticated POST to the relationship-preview endpoint returns
  **401**, `{"message":"Authentication required"}`. The screenshot browser reaches
  the public landing page, not a signed-in administrator screen. Thus the current
  signed-in preview UI and the screenshot company's request were **not verified**.
- **Isolated DB/API:** real PostgreSQL, exported schema, explicitly installed
  reviewed migrations/triggers where identified by the tests. Credentials are
  excluded by `scripts/run-isolated-tests.mjs`; no restored data is used.
- **Routed browser + real services:** `accountLifecycle.browser.test.ts` mounts
  real admin pages, member/relationship routes, deletion router and deletion
  service against its disposable database. Authentication and provider deletion
  are synthetic. User-detail read projections and unrelated administrative
  catalogs are fixture adapters; lifecycle command responses are not canned.
  The quote route mounts the actual guarded deletion control, not the entire
  commercial quote-detail application.
- **Provider/component mocks:** other browser suites prove rendered controls,
  navigation, errors, languages and cache behavior, but do not prove Clerk's
  hosted screens, email delivery or live provider deletion.
- **Published site:** not tested by this task. Automatically supplied deployment
  logs do not identify the screenshot's root cause or verify this working tree.

## Connected contracts

1. **Members & access / Mover team:** registered account selection creates access;
   a new email creates an invitation, whose acceptance remains separate.
   Operative access requires the reviewed individual from the same Mover.
2. **Manage relationships:** superadmin-only preview and explicit confirmation of
   an existing registered account. Never sends an invitation. Core add/admin is
   independent of optional personnel setup. Operative additions must use the
   reviewed-personnel path; operative relationships cannot be moved as a way to
   transfer personnel history. Pending invitations cannot be moved into access.
3. **Ownership:** active registered identity, independent of historical directory
   visibility. Transfer requires an active existing member and protects the
   referenced owner and canonical/Mover identity.
4. **Cleanup:** quote, company and user each require a separate current signed
   preview, exact confirmation and reason. Quotes are never cascaded from a
   company/user. Companies do not delete their member accounts. User cleanup
   calls only mapped provider subjects and retains an explicit recovery ledger.
5. **Fresh registration:** a new provider subject may register after completed
   cleanup without recovering former authority. An old subject, delayed identity
   event or an interrupted deletion is not a fresh registration.

## Evidence matrix

| Journey / expected outcome | Reproduction and demonstrated cause | Repair / outcome | Evidence |
|---|---|---|---|
| Browse and search every registered account | Original source requires two characters and returns at most 20 without a continuation. Isolated fixture contains 47 matching records, including inactive and unregistered exclusions. | Initial browsing and name/email search use ID-keyset pages of 20 with a continuation. 45 eligible records are reachable once each. | `accountLifecycle.integration.test.ts`; real-service browser loads the second page of 25 accounts and adds Person 24. |
| Existing member / pending invitation is visible but not duplicable | Original search excludes both associations. A correlated projection initially exposed ORM qualification loss for user-ID associations; email-only cases did not catch it. | Explicitly qualified outer SQL identifiers; disabled results show Existing member or Pending invitation with name and email. | Integration checks both association forms; browser checks existing member and pending invitation; ordinary-add API rejects duplicates. |
| New-email verification is independent of pages and fails closed | Absence from a bounded page cannot establish a new identity. | Exact email existence uses its own query, without cursor or assignment-eligibility filtering. Failed/malformed searches never authorize invitation. | Company-team integration; organization and Mover-team browser error/retry cases; picker response validation. |
| Owner choices versus historical directory | Active historical and unclaimed rows are not registered owners. Recovery rows can still retain identity mappings. | Existing registered-owner eligibility is reused for relationship choices and server inspection. Historical directories remain intact. | `adminMoverCreation.integration.test.ts`: history, unclaimed, inactive, recovery, lost mapping and concurrent deactivation cases; both creation dialogs browser-tested. |
| Screenshot: add existing person → Administrator | Screenshot toast alone has no status or backend cause. In an isolated read-only pool, the original locking pattern yields **25006**. Selecting the absent optional team field yields **42703**. Neither establishes which error the screenshot request encountered. | Relationship transactions use the scoped account connection; compatibility reads/inserts use core columns. Valid preview/apply succeeds. Screenshot-specific diagnosis remains bounded by unavailable authorized session. | Explicit SQL-code assertions; real routed preview **200** and apply; current unauthenticated preview **401**. |
| Add/admin for client, Mover, both with missing personnel field | Full ORM compatibility-member shapes included optional personnel columns. General pool cannot take row locks on read-only launch. | All three classifications preview without writes and apply atomically on the core schema. General pool remains read-only. | `accountLifecycle.integration.test.ts`; `companyTeamCreation.integration.test.ts`; existing trigger-backed relationship/deletion suite. |
| Invalid relationship, stale preview, no partial writes | Existing source could grant Operative access without reviewed personnel; a move could promote an invited member. | Safe review reasons reach the toast; form inputs survive request errors. Unsupported personnel changes are rejected, pending moves rejected, duplicate invite email recognized, changed fingerprints rejected. | New service negatives plus organization browser error-preservation; ordinary member/personnel suites retain invitation acceptance requirements. |
| Remove, move and transfer preserve identity and owner protection | Last-owner and mirrored identity checks already existed; pending/operative movement needed tighter checks. | Existing owner checks retained; registered target required; no historical financial records rewritten; personnel transfer shortcut denied. | Ownership-transfer/dependency integration with reviewed sync triggers; organization and partner-team access suites; stale-plan assertions. Move is an API operation, not a newly exposed UI action. |
| Guarded quote cleanup and dependency navigation | A parent remains blocked while linked quotes exist. | Separate quote preview/confirmation/deletion, followed by refreshed parent preview. Shared prospects and other quotes survive. | Real-service browser follows the named quote dependency and deletes quote then company; full routed component suite covers return navigation, duplicate clicks and exact confirmation; deletion integration checks DB rows/audit. |
| Company/Mover cleanup, including blank names | Historical blank names cannot supply a usable name-based confirmation. | Existing ID-specific fallback remains guarded. Client, partner and both representations use the routed control; accounts survive. | Real-service browser plus malformed-name/service integration; Mover profile removal and retained account DB assertions. |
| Authorization, stale plans, reason, protected and unknown dependencies | Permission changes, changed row evidence and unknown references cannot authorize cascades. | Existing superadmin, protected-history and unknown-reference policy retained; relationship router explicitly requires active superadmin. | `adminDeletion.integration.test.ts` (19 passing tests), relationship dependency suite, routed denied-session/impersonation/schema and stale-preview tests. |
| Atomic rollback, duplicate/concurrent deletion and intake changes | Provider work spans durable checkpoints; intake/related evidence may change after a preview. | Existing transaction rollback and lock/revalidation protections retained. No new cascade authority. | Existing deletion suite: injected root-delete failure rolls back children/audit; changed intake rejects token; shared prospect retained; concurrent provider calls occur once; changed membership during checkpoint requires explicit recovery. The separate intake-concurrency follow-up is not duplicated or claimed completed. |
| Provider timeout, partial work, 404 and recovery | Original service awaited provider deletion without a deadline. | 15-second deadline produces review/recovery, never success or reactivation. Completed subjects remain checkpointed. 404 reconciliation remains supported. | Recovery test uses a 30ms synthetic timeout and explicit retry. Its multi-subject scenario deliberately removes the one-subject-per-user constraint **only in the disposable DB** to model historical mappings. Existing service integration covers 404, concurrent execution and interrupted checkpoints. No real provider calls. |
| Old sessions/events versus fresh registration | Original provisioning could create a new local account for a deleted old provider subject after its mapping disappeared. | Retained subject evidence rejects delayed/old identity provisioning. A new subject with the same email receives a new client account and no memberships/old grants. | `accountLifecycleRecovery.integration.test.ts`; Clerk verified-session/revocation suites use provider mocks; partner-team deletion tests prevent a new person claiming retired personnel. Retained prospect policy remains guarded and separately scoped. |
| Same-tab delay, navigation, reload and cross-tab retirement | Deletion invalidated API-shaped keys but omitted registered-account-options. | Cancel delayed queries, prune deleted accounts from paginated caches, invalidate lifecycle projections, retire authority-bearing selections immediately and signal other tabs without account data. Focus revalidates if storage signalling is unavailable. Both creation dialogs share the guarded owner cache. | Member/owner delayed-response cache tests; real-service cross-tab deletion retires a selected account; creation, directory/detail, routed navigation/reload and Mover-team browser suites. Server revalidation remains authoritative. |

## Verification commands and results

Each test below runs through `node scripts/run-isolated-tests.mjs <files...>`.
No test file was skipped in the passing packets.

- **Service packet: 6 files passed:** `server/accountLifecycle.integration.test.ts`,
  `server/accountLifecycleRecovery.integration.test.ts`,
  `server/companyTeamCreation.integration.test.ts`,
  `server/organizationManagement.integration.test.ts`,
  `server/adminDeletionRelationships.integration.test.ts`,
  `client/src/lib/adminDeletion.test.ts`.
- **Extended packet: 8 files passed:** `server/adminMoverCreation.integration.test.ts`,
  `server/adminMoverCreation.browser.test.ts`, `server/partnerTeam.integration.test.ts`,
  `server/companyAuthorization.test.ts`, `server/clerkExistingPlatform.integration.test.ts`,
  `server/clerkIdentity.test.ts`, `server/adminDeletion.integration.test.ts`,
  `server/dashboardCache.test.ts`.
- **Authentication bridge:** `server/clerkAuth.integration.test.ts` passed.
- The expanded service test also passes valid move/remove with mirrored identity,
  pending-move/last-owner rejection and injected relationship-audit rollback.
- Final compatibility packet: 5 files passed after adding compatibility-only
  invitation status/revalidation: lifecycle service, ordinary company-team
  service, organization management, deletion relationships and real-service
  lifecycle browser. Compatibility-only invitations are identified by discovery
  and rejected as duplicate relationship additions without automatically merging
  their historical records.
- **Deletion controls:** `server/adminDeletion.browser.test.ts` passed.
- **Final rendered packet: 5 files passed:** real-service lifecycle, organization management,
  routed deletion, both creation dialogs, and
  `client/src/pages/mover/MoverTeam.browser.test.ts`. The expanded real-service
  lifecycle browser also passed separately with pending-invitation results and
  blank-name partner/both cleanup assertions.
- `npm run check`: passed. `git diff --check`: passed.

Earlier failures were retained as diagnosis, not counted as passes: old tests
expected hidden existing members, unreviewed Operative allocation, or historical
records as transferable owners. Fixtures were corrected to the approved
registered-identity/personnel contract. A browser fixture missing the new
eligible-account response crashed; the product now rejects malformed choice
payloads safely and the fixture supplies the explicit response. A guessed
nonexistent browser test path was rejected by the runner before any test ran;
the corrected mover-page path is used above.

## Checks requiring separate authorization / remaining separate work

- To diagnose the exact screenshot request: use an approved signed-in
  superadmin session on the named environment; capture the preview response
  status, allowlisted reason and request reference, and inspect only approved
  schema metadata. Do not infer deletion from display names or retained rows.
- Published-session authorization, real invitation delivery and live provider
  deletion require their existing target-specific approval tasks. This report
  is not approval to delete the screenshot account or company.
- Production audit readiness, schema rollout, unknown-reference review,
  large-cleanup-preview performance, future-schema contracts and owner-search
  scaling remain separate existing work. No schema rollout is required or
  proposed merely to compensate for a stale serving backend.
- Allowing cleanup of durable prospect profiles remains separately scoped.
  This task retains current blockers; quote-owned intake cleanup is not durable
  prospect deletion or full privacy erasure.
- Newly proposed optional work: scale the sign-in retirement lookup as the
  audit ledger grows, and give superadmins a discovery view for interrupted
  cleanups. Neither changes this task's explicit recovery protocol.
