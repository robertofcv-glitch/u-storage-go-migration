# Activated Mover release acceptance

## Safety and evidence boundary

This is verification, not a new activation/permissions implementation. All
automated writes use marker-verified disposable PostgreSQL databases, unrelated
synthetic accounts and companies. The runner strips workspace credentials,
starts with outbound paused, and denies external Node network connections.
The persisted portal test also denies external browser requests. Delivery tests
use injected synthetic transports, never providers.

No real partner is deactivated, no production commitments or invitations are
created, no production data or schemas are changed, and no publication occurs.
Browser component fixtures replace authentication/layout context, not resource
APIs or persistence. They are **not real Clerk sessions or proof of production
portal access**.

## Reproducible batches

Use the minimum relevant check for the changed behavior. Do not automatically
run the whole matrix or repeat successful checks. At the owner's request,
cross-browser expansion and further broad reruns were stopped.

The optional bounded batches below remain available for future onboarding
changes; they are not automatic validation workflows:

```sh
node scripts/validate-activated-mover.mjs portal
node scripts/validate-activated-mover.mjs authority
node scripts/validate-activated-mover.mjs sourcing
node scripts/validate-activated-mover.mjs operations
```

For an isolated sourcing-only change, use just
`node scripts/run-isolated-tests.mjs server/sourcingBidding.integration.test.ts`.

The batches retain the shared browser lock and the existing isolated runner.
The runner creates a fresh database per test file, so the acceptance matrix is
cross-layer coverage, not a claim that all files share a single browser session.
Within the connected portal and sourcing journeys, the original company,
account and membership identities are retained.

## Acceptance matrix

| Requirement | Executable evidence |
| --- | --- |
| Authorized administrative activation of an existing unfinished company, missing company documents; retained identities and no fabricated completion/approval | `activatedMoverPortal.browser.test.ts`, `moverOperatingAccess.integration.test.ts`, connected journeys in `sourcingBidding.integration.test.ts` |
| Owner and existing company admin reload normal fleet/personnel/calendar/team pages, without obsolete onboarding advice | `activatedMoverPortal.browser.test.ts`, bilingual/mobile `moverSetup.browser.test.ts` |
| Actual vehicle/personnel create and edit; explicit availability publication, persisted pattern and blocked exception after reload and company switch | `activatedMoverPortal.browser.test.ts` (real company/dispatch routers); recurrence, revisions and conflicts in `vehicleAvailability.db.test.ts` and `vehicleAvailability.integration.test.ts` |
| Company/role context changes retire drafts and stale capabilities | `partnerCapabilityRefresh.browser.test.ts`, `moverSetup.browser.test.ts`, `moverWorkspace.browser.test.ts` |
| Active admin exception discoverable for both methods; same company and membership receive direct proposal and bidding invitation, submit bid, Commercial selects, partner separately accepts | Connected dual-method journey in `sourcingBidding.integration.test.ts`; `sourcing.integration.test.ts`; sourcing browser suites |
| Invitation, submitted bid, selection and acceptance do not create assignment, hold, payment or service | Connected dual-method assertions; `sourcing.integration.test.ts`, `moverWork.integration.test.ts` |
| Exact terms, expiry, stale job/review and company safeguards; explicit disabled methods remain disabled | Sourcing suites and `activeMoverAuthority.integration.test.ts` |
| Activated incomplete internal/external company proceeds through reviewed direct terms, synthetic customer offer/payment evidence, staffed accepted assignment and partner jobs | Connected review-to-paid journey in `sourcingBidding.integration.test.ts`; `moverWork.browser.test.ts` |
| Company bypass permits service preparation but not missing independent Operations/CX approvals or execution evidence | `serviceExecution.db.test.ts` |
| Unavailable, conflicting, inactive, cross-company or insufficient resources rejected | `dispatchService.integration.test.ts`, `vehicleAvailability.db.test.ts`, `vehicleAvailability.integration.test.ts`, `serviceExecution.db.test.ts` |
| Read-only, specialist and operative scope; foreign IDs, revoked account/role/membership, deactivation during open transaction | `activeMoverAuthority.integration.test.ts`, `partnerTeam.integration.test.ts`, `partnerCapabilityRefresh.browser.test.ts` |
| Missing technical schema and failed activation/audit/participation transactions never claim success or partial activation | `moverOperatingAccess.integration.test.ts`, `activeMoverAuthority.integration.test.ts`, setup/workspace browser suites |
| Admin/partner agree on lifecycle, method eligibility and job facts | Connected sourcing assertions; `moverWork.integration.test.ts`, `moverWorkspace.integration.test.ts` |
| Activation/customer payment is not earnings, settlement or payout authority; restricted finance remains restricted | Connected paid journey; `moverFinance.integration.test.ts`, `moverFinance.browser.test.ts`, workspace browser finance section |

## Environment results

Results are recorded below only after the corresponding run finishes. Raw local
logs belong in ignored `generated-artifacts/activated-mover/`, not Git history.

Local acceptance recorded on 2026-11-10 UTC:

| Completed evidence | Files | Passing tests | Skips |
| --- | ---: | ---: | ---: |
| Portal batch (`portal.log`) | 5 | 6 | 2 unavailable engines |
| Authority batch (`authority.log`) | 6 | 24 | 0 |
| Operations/readiness/finance batch (`operations.log`) | 9 | 24 | 0 |
| Final focused bidding/connected journeys (`sourcing-focused.log`) | 1 | 19 | 0 |
| Other completed sourcing files, retained without rerunning | 3 | 19 | 0 |
| **Distinct file coverage** | **24** | **92** | **2** |

Node counts include parent/subtests. The other sourcing evidence is the
successful `server/sourcing.integration.test.ts` result in `sourcing.log` and
the successful individual direct/bidding browser results in
`sourcing-operations-final.log`. The earlier connected-file failures in those
diagnostic runs are superseded by `sourcing-focused.log`; those earlier
aggregate batches are **not** claimed as passing. Each file had its own fresh
database. `npm run check` passed (`typecheck.log`).

These runs precede the final sync with the main project. That sync retained its
new explicit `confirm_booking` step alongside the activated-company assertions.
Per the owner's minimum-check instruction, the merged state was not subjected
to another automated test run; the counts above do not claim post-sync coverage.

After the owner narrowed checking, the queued broad sourcing rerun was stopped,
the newly registered automatic acceptance workflows were removed, and only
the final changed sourcing test file was executed. Existing successful checks
were retained rather than repeated. The optional scripts do not run by default.

- Production signed-in acceptance: **not performed**; publication and account
  access require separate approval.
- Firefox and WebKit: the portal test probes executable availability and reports
  explicit skips when absent; an unavailable engine is not passing coverage.
- Chromium: system executable is used when available. Desktop English and
  mobile-width Spanish are layout emulation, not real-device evidence.
- Firefox/WebKit did not run. The owner subsequently requested the absolute
  minimum necessary checking and no cross-browser follow-up; no installation,
  engine download or further cross-browser work is part of this acceptance.
- The existing preview restarted and served on port 5000. The unauthenticated
  `/mover/dashboard/fleet` screenshot rendered the public landing page, not the
  protected portal. Startup also reported existing platform role-guard
  installation warnings (`P0001`). This preview is not signed-in acceptance or
  proof that its authentication/guard installation is ready; isolated fixtures
  and managed preview schema are distinct environments.

## Regression found during acceptance

The persisted multi-vehicle portal check found that a deep link could lose its
vehicle selection when readiness refreshed, then edit the first vehicle instead.
The bounded repair restores the requested ID only when it exists in the current
company's fetched fleet. It does not grant access to foreign vehicles or
preserve unsaved drafts. Assertions now inspect the actual target's persisted
pattern after publication, reload and company switching, not just calendar labels.
The connected sourcing/readiness fixtures explicitly install the reviewed
lifecycle guard migration before exercising the administrative command; ORM
table creation alone is not proof that guarded activation is available.

## Bounded signed-in production checklist (after separate approval)

1. Confirm the reviewed release is published and identify the intended existing
   company/account/membership. Record time, release, browser and role without
   cookies, tokens, customer data or private documents.
2. Sign in separately as its owner and company admin. Reload overview, fleet,
   personnel, calendar, company/team and jobs. Confirm expected company-wide
   access and absence of obsolete onboarding/operating-tools notices. Do not
   toggle the real company's activation merely to test it.
3. Compare admin and partner read-only lifecycle/method views. Preserve explicit
   method restrictions; missing legacy participation requires target-specific
   review, not a reactivation or unapproved backfill.
4. Inspect **existing** authorized vehicles/personnel and published availability.
   Reload, switch to another legitimately accessible company and back, and
   confirm the same IDs and calendar state. Creating/editing resources or
   publishing availability needs separate exact-target write approval.
5. Inspect existing direct/bidding opportunities and accepted assigned work
   without responding, sending, selecting, confirming or creating test quotes.
   Record unavailable evidence as unverified. Any transactional rehearsal needs
   separate approval in a safe environment with outbound controls.
6. Verify existing least-privilege accounts see only permitted company/job and
   finance views. Do not revoke real accounts or deactivate resources/company
   to repeat destructive negative tests.
7. Confirm finance labels do not imply earnings or payouts from activation or
   customer payment. Do not approve or execute any payout.
8. Use the browser approved for the signed-in check. Additional browser-engine
   or device coverage needs a separate request; it is not a release blocker here.
9. Stop on inconsistent company state, stale access, misleading setup advice or
   technical failure. Capture the permitted route/status and safe evidence; do
   not broaden permissions, repair live data or send invitations as a workaround.
