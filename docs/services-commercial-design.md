# Servicios / Comercial visual parity

## Presentation contract

The reference is the implemented administrative Commercial record, particularly
`AdminQuoteDetails`, `QuoteLifecycleSummary`, and `GuidedReviewSteps`. This is
not a new lifecycle or a new service approval system.

| Surface | Commercial pattern reused | Service-specific boundary |
| --- | --- | --- |
| Resumen | Compact eyebrow/title, restrained metrics, bordered sections, consistent icon containers | Counts remain scoped to the active account's returned services |
| Lista / Kanban | Dense toolbar, table header, cards, badges, workspace-height results | URL filters and return context retained; each board column scrolls independently |
| Record identity | Small bold reference, record-kind badge, customer/appointment summary | Service number and originating quote remain distinct; historical numbers are not invented |
| Four spaces | Same two-column mobile / four-column desktop card navigation | Stage, all details, activity/history, offers/payments keep existing permissions |
| CX | Existing Commercial `GuidedReviewSteps`, six numbered reviews, evidence attribution | Existing editors, operational copies, returns and explicit submission retained |
| Operations | Matching numbered disclosures, saved-state text, review count and progress | Review CX's saved information, not a second mandatory capture form |
| Ready | Compact waiting header, current appointment/resources, approval currency | No automatic departure, payment inference or fabricated historical approval |
| Execution | Current-task header, grouped evidence fields, clear primary command | Only existing departure/start/performed commands; blockers remain authoritative |
| Performed / closed | Outcome, outstanding items, incidents and follow-up before reference links | Administrative closure remains independent; no new closure command |
| Hold / cancellation / unknown | Explicit state and next-task explanation, not color alone | No inferred transition for unclassified records; governed cancellation stays in Finance |
| Supporting spaces | Consistent section heading, icon and explanatory framing | Original agreement, historical trucks, shared dossier, full handoff history and finance stay separate |

Lucide icons use 16px strokes in 32px containers for equivalent section/stage
concepts, with small inline metadata icons. Primary and secondary actions use
the existing platform buttons. Destructive actions are separate. Progression is
outside collapsed sections; the Operations footer is in normal document flow
so it cannot cover controls at high zoom.

Disclosure keeps mounted editors; service/account/role changes reset their
identity-scoped drafts. Recoverable command failures retain drafts. The
independently delivered physical-completion repair's localized codes, refresh
requirement and support-reference controls are preserved, with matching visual
framing. Refresh targets the active service/account query.

## Screenshots

All evidence uses the real service components and dashboard shell with
synthetic browser-only API responses. No production customer data or live
provider calls are used. These are not published-site acceptance screenshots.

Before/after pairs (same fixture scenarios):

- [Overview before](evidence/services-commercial/before/services-overview.jpg) /
  [after](evidence/services-commercial/after/services-overview.jpg)
- [Preparation record before](evidence/services-commercial/before/services-detail.jpg) /
  [after](evidence/services-commercial/after/services-detail.jpg)
- [Operations reviews before](evidence/services-commercial/before/service-operations-checklist.jpg) /
  [after](evidence/services-commercial/after/service-operations-checklist.jpg)
- [Ready waiting before](evidence/services-commercial/before/service-ready-waiting.jpg) /
  [after](evidence/services-commercial/after/service-ready-waiting.jpg)
- [Board before](evidence/services-commercial/before/services-board-desktop.png) /
  [after](evidence/services-commercial/after/services-board-desktop.jpg)
- [Mobile record before](evidence/services-commercial/before/services-mobile.jpg) /
  [after](evidence/services-commercial/after/services-mobile.jpg)

Additional after examples: [confirmed](evidence/services-commercial/after/confirmed.jpg),
[CX preparation](evidence/services-commercial/after/preparing.jpg),
[in service](evidence/services-commercial/after/in_progress.jpg),
[performed](evidence/services-commercial/after/service_performed.jpg),
[hold](evidence/services-commercial/after/on_hold.jpg),
[mobile execution](evidence/services-commercial/after/execution-mobile.jpg).

## Browser-only owner review

After these changes are merged, use your normal republish process if you want
to review them on the published site. This task does not publish.

1. Open **Operaciones → Resumen**, then **Servicios**. Compare Lista and Kanban,
   search and filter, open a record and return. Check that your filters remain.
2. Open the same service from **Experiencia del Cliente**. Confirm the compact
   service reference, distinct quote reference and four supporting spaces.
3. On a preparation record, open/close a section and switch spaces. Confirm that
   a local draft remains. Saving or submitting is optional and has real effects;
   use only an approved test service for those actions.
4. On an Operations review, check numbered sections, reviewer/time, pending or
   stale status, notes and blockers. The next action remains outside disclosures.
5. Open existing ready, en-route, in-service, performed, closed and paused
   records. Check that waiting, execution and outcome views differ intentionally.
   Do not record real departure or completion merely to inspect the design.
6. Inspect all details, history/files and finance with your usual access. Confirm
   original agreements and payment evidence remain distinct from operational edits.
7. Narrow the browser to about **390px**, then try desktop **200% zoom**. Use
   Tab/Shift+Tab and arrow keys on the workspace navigation. Check wrapped
   controls, visible focus and no page-wide sideways scrolling.

No SQL, schema intervention, role grants, provider activation or historical
backfill is required from the owner for this presentation work.

## Focused verification

Passed against the merged physical-completion repair:

- `npm run check` (TypeScript and platform dropdown audit).
- Browser checks: `serviceJourneyDesign`, `serviceSequentialWorkspaces`,
  `serviceWorkspace`, `serviceBoardScroll`, `serviceListStates`,
  `servicePreparationWorkspace`, `servicePreparation`, `GuidedReviewSteps`,
  and `quoteScroll` (their corresponding `.browser.test.ts` files).
- Contract checks: `shared/serviceLifecycle.test.ts` and
  `client/src/lib/serviceWorkspaceNavigation.test.ts`.

These are 11 focused test files / 15 test cases, run in bounded isolated batches
under the browser lock. The board test now checks both full-height surfaces and
keyboard scrolling in the list, rather than asserting the old document-height
list design. A sticky table heading that could cover the first row was removed;
the toolbar remains outside the scrollable results.

The stage matrix covers confirmed, CX preparation, en-route, in-service,
performed, closed, hold, cancellation, unknown and historical states, at 390px
and 200% zoom-equivalent layouts. Existing sequential tests cover Operations and
ready states, both team destinations, stale reviews, permission boundaries and
return cycles. The execution screenshot deliberately shows a **simulated**
recoverable failure to demonstrate retained draft evidence, not a claim about
the environment's installation status.

The preview server was restarted and served successfully. The anonymous preview
capture showed the public landing page, not an authenticated staff session.
Signed-in UI evidence comes from provider-isolated browser fixtures with the real
dashboard/components; real identity-provider sessions and published-site
acceptance were not verified. Existing preview startup safeguard warnings were
not treated as proof of a service-design failure or repaired in this task.

`npm run test:service-design` collects the directly affected browser packet for
future use. Tests write transient captures to `generated-artifacts`; the retained
review evidence above is copied deliberately. Rebuild the self-contained owner
sheet with `node scripts/build-services-design-review.mjs`.
