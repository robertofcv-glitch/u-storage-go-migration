# Connected Mover portal: action and evidence matrix

## Scope and interpretation

This packet repairs the existing portal, not a second resource/service system.
The canonical Mover, memberships, personnel, vehicles, sourcing commitments,
frozen customer offers, assignments and operational services remain shared.
No changes to the **Ventas** role or the guided En revisión UI are included.

**Working** below means executable synthetic evidence, not authenticated
production acceptance. **Repaired** identifies changes in this packet.
**Environment-blocked** means the action still needs its actual target's reviewed
prerequisites/publication. **Policy-blocked** means no product authority has
been granted for it. A passing fixture is never evidence of a repaired live DB.

All test paths below are relative to `server/` unless otherwise stated.
Actual run outcomes and separately gated release steps are in
[connected-mover-release.md](connected-mover-release.md).

## Page/action matrix

| Existing portal page | Intended actions and disposition | Administrative counterpart | Executable evidence |
| --- | --- | --- | --- |
| **Panel** `/mover/dashboard` | Repaired: hardcoded 3 jobs, 7 quotes and $12,500 removed; existing company-scoped work summary supplies real distinct opportunity/assignment/paid-service facts, with explicit failure/retry rather than false zero. Earnings are explicitly unknown; personnel links to the real directory, not declared crew size. Rating-read failures are unavailable, not invented zero. Working: normal owner/admin access without renewed onboarding; company/capability refresh and navigation. Restricted views do not gain management from activation. | `/admin/dashboard/partners/:partnerId`, shared workboard and lifecycle | `activatedMoverPortal.browser.test.ts`, `moverWork.integration.test.ts`, `moverWorkspace.browser.test.ts`, `moverOperatingAccess.integration.test.ts` |
| **Trabajos Activos** `/mover/dashboard/jobs` | Working: actual direct proposals, bid invitations, assignment responses and current/history work remain distinct; drill into the shared confirmed service. Working: partner checks, reports, evidence uploads, retries and incident history. Working: Operations review returns on the same job. No report/acknowledgement commands a canonical stage. | Partners → work; `/admin/dashboard/services/:serviceId`; Sales quote sourcing | `moverWork.integration.test.ts`, `sourcingBidding.integration.test.ts`, `partnerJobs.integration.test.ts`, `partnerJobs.browser.test.ts` |
| **Mis trabajos** `/mover/dashboard/my-jobs` and `/:assignmentId` | Working: operative sees only live explicitly staffed, confirmed jobs, not regular vehicle allocations or another person's work. Repaired: list/detail display the canonical `USG-…` number; historical missing numbers stay explicit, not UUID folios. A failed profile check also hides detail. | Same numbered Servicios record and explicit personnel roster | `partnerTeam.integration.test.ts`, `personnel.browser.test.ts` |
| **Cotizaciones** `/mover/dashboard/quotes` | Working: same company receives direct proposal or bidding invitation; respond to exact current terms, submit/update/withdraw permitted bids; historical legacy offers remain read-only. Expiry, method restrictions and stale versions are not bypassed. Selection, participation and acceptance alone create no payment/service/reservation. | `/admin/dashboard/quotes/:quoteId`, existing sourcing/selection controls | `sourcing.integration.test.ts`, `sourcingBidding.integration.test.ts`, `sourcing.browser.test.ts`, `sourcingBidding.browser.test.ts` |
| **Documentos** `/mover/dashboard/documents` | Working: company/vehicle/personnel scope; upload new versions with expiry, view/download authorized files/history, delete eligible private files, explicitly submit a review copy. Review requirements are platform-defined; private files stay private. Scope switching retires upload targets. Environment-blocked on unprepared targets: document library/history/retention prerequisites, not a reason to waive documents. | Partners → documents, resource-specific links and existing review queue | `partnerDocuments.integration.test.ts`, `partnerDocuments.browser.test.ts`, `operationsResources.integration.test.ts` |
| **Flota** `/mover/dashboard/fleet` | Working: create/edit canonical truck-linked units, safe deactivation, resource documents; explicit recurring availability preview/save and editable/removable exceptions. Reload/company switching keep saved target identity. Availability revision and booked-work conflict checks are authoritative, not dashboard counts. | Partners → vehicles/availability; Sales dispatch search; Operations calendar | `activatedMoverPortal.browser.test.ts`, `operationsResources.integration.test.ts`, `services/vehicleAvailability.db.test.ts`, `services/dispatchService.integration.test.ts`, `personnel.browser.test.ts` |
| **Personal operativo · Personal** `/mover/dashboard/drivers?tab=personal` | Repaired: load technical failures report the same cause once while independent failures remain visible. Repaired: self-service/admin commands consistently require installed personnel identity/history protections, not just columns. Working after preparation: real directory, create/edit, active state, optimistic profile conflict, retained legacy individual-review rules, documents. Retired identities cannot be recycled. Environment-blocked on the reported live target until missing columns and command protections are verified/installed. | Partners → personnel/resources | `personnelReadiness.integration.test.ts`, `personnelReadiness.test.ts`, `activatedMoverPortal.browser.test.ts`, `operationsResources.integration.test.ts`, `services/personnel.db.test.ts` |
| **Personal operativo · Disponibilidad** `?tab=availability&crewId=…` | Working: weekly hours, timed/all-day/multi-day exceptions, edits, removal/restoration, booked-work conflict rollback. Repaired: deep-linked person is restored only after resolving it in the selected company's directory; scope reset cannot lose the valid selection or carry a foreign raw ID. Working: unavailable schedules block management without concealing independent safe directory reads. | Partners → calendar/personnel; Sales roster validation | `activatedMoverPortal.browser.test.ts`, `personnel.browser.test.ts`, `services/personnel.db.test.ts`, `personnelReadiness.integration.test.ts` |
| **Personal operativo · Asignación a unidades** `?tab=allocations&crewId=…` | Working: preview/save/end/restore regular or bounded temporary allocations; declared replacement checks role and original allocation; stale form invalidates preview. Repaired: legitimate deep links/reloads retain the selected person. Frozen booked rosters are not silently rewritten. Missing allocation guard/history blocks commands explicitly. | Same allocation identities in Partners/calendar and actual Sales roster resolution | `activatedMoverPortal.browser.test.ts`, `personnel.browser.test.ts`, `services/personnel.db.test.ts`, `personnelReadiness.integration.test.ts` |
| **Calendario operativo** `/mover/dashboard/calendar` | Working: company-zone intervals, unit/person availability, closures, allocations and actual reservations; create/edit/remove company closures within current permission. Resource links retain IDs. Repaired: confirmed services carry/display the same canonical number as Servicios/operative jobs. Active company ≠ available vehicle or staffed capacity. | Partners → calendar/resources; administrative dispatch/calendar | `services/personnel.db.test.ts`, `services/vehicleAvailability.db.test.ts`, `sourcingBidding.integration.test.ts`, `personnel.browser.test.ts`, `moverWorkspace.browser.test.ts` |
| **Perfil** `/mover/dashboard/profile` | Working: authorized owner/admin edit/save existing company profile; errors keep draft, context changes retire it; profile save does not activate company or approve documents. Repaired: existing turnaround-buffer field now has an actual editable control and persists through the real API. | Partners → general/company profile | `moverSetup.browser.test.ts`, `moverWorkspace.integration.test.ts`, `activatedMoverPortal.browser.test.ts` |
| **Empresa y equipo** `/mover/dashboard/company` | Working: owner/admin email invitations and truthful delivery/copy-link outcome, pending/expired invitations, preset change, suspend/restore/revoke and explicit personnel linkage. Only owner/admin/operative are new presets; retained specialist/read-only roles keep limits. Personal operational function does not change account authority. Repaired: team installation is atomic on duplicate retained identities; no partial guard install. | Existing company/team administration and shared membership projections | `partnerTeam.integration.test.ts`, `personnelReadiness.integration.test.ts`, `moverSetup.browser.test.ts` |
| **Finanzas/historial** where currently exposed | Working: authorized visibility/reconciliation and source history. Customer payment, accepted compensation or physical completion does not become paid Mover income. Unknown earnings/due/settlement/commission/net stay unknown. New recognition formulas/payout execution are policy-blocked, not zero. | Partners → finance and existing authorized finance workspace | `moverFinance.integration.test.ts`, connected paid journey in `sourcingBidding.integration.test.ts` |

## Cross-workflow acceptance

| Invariant | Status and evidence |
| --- | --- |
| Available/unavailable/unstaffed/capacity-shortfall/conflicting jobs use the actual shared resource suitability calculation | Working: `services/dispatchService.integration.test.ts`, `services/personnel.db.test.ts`, `services/vehicleAvailability.db.test.ts`. Canonical truck capacity, explicit availability, personnel hours and reservation overlap are independent checks. |
| Availability or resource changes cannot preserve an obsolete selection/booking capability | Working: sourcing version/current-fit rechecks, serialized company/resource locks, frozen booked-roster safeguards; `sourcingBidding.integration.test.ts`, `services/dispatchService.integration.test.ts`, `services/personnel.db.test.ts`, `services/serviceExecution.db.test.ts`. |
| Direct and bidding share identities and preserve cancellation/rejection/expiry history | Working: dual-eligible-company journey, bid update/selection/acceptance, concurrency and frozen historical adapter tests in sourcing suites. Deliberate launch/method restrictions stay intact. |
| Synthetic authoritative payment produces exactly one numbered shared move from the frozen accepted offer | Working: concurrent direct-review → payment → assignment journey in `sourcingBidding.integration.test.ts`; `operational_services.quote_id` uniqueness and number trigger remain authoritative. Calendar agrees on service ID/number and interval; partner/admin work facts agree. |
| Reports, checks and incidents go to Operations and acknowledgements return without partner stage authority | Working: `partnerJobs.integration.test.ts` and `.browser.test.ts`; stale revision, changed payment/assignment, retry/idempotency and concurrent reassignment cases retain authority. |
| Current membership/company/role restrictions survive company switching and stale actions | Working: personnel/team integration, persisted portal reload/switch journey, Operations resource authorization; existing `companyCommandAuthority` rechecks under row locks. No unrelated membership or Ventas policy change. |
| Absent columns, tables, SQL helper/trigger, disabled or wrong-attached guards never claim a successful write | Repaired: new personnel readiness tests plus existing fleet compatibility and Operations resource tests. Reads do not install anything. SQL function **body** parity is still a target release review, not inferred from runtime trigger-name checks. |
| Partial install, repeated install and pre-existing ambiguous identity safety | Repaired/verified: `0061_partner_team_access.sql` has a transaction; duplicate-account fixture aborts/rolls back; reviewed repair retries twice without identity inference. `0060` retained-resource compatibility rehearsal verifies IDs, windows and guards. |

## Evidence limits and pending authorization

- No live schema/data changes, publication, real payment, invitation, document
  upload, commitment or membership grant was made.
- No actual Clerk owner/admin/operative production UI was verified. The app
  preview screenshot of the protected personnel URL redirected to the public
  landing page. Authentication was not bypassed.
- Current production catalog access was rejected as unauthenticated. The
  supplied 2026-11-10 04:04:30–31 UTC log diagnosis confirms the two read failures,
  not all production command prerequisites.
- Managed development was inspected read-only and is **not** the loopback
  preview or published DB. Its observed blockers are in the release packet.
- Firefox/WebKit are explicitly skipped when their engines are absent; Chromium
  desktop/mobile-width fixtures are not real-device or production evidence.
- Required partner hard checks, canonical partner stage commands, prepayment
  fleet holds and payout formulas remain policy-blocked. These are not silently
  implemented as new rules.
