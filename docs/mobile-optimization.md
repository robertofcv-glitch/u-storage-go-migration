# Mobile web optimization

## Scope and safety

Existing U-Storage Go responsive web application, preserving branding, roles,
pricing, guest quote limits, AI budgets, outbound guards, schema and company
context boundaries. No native app, database activation, production data changes
or publication. Tests use synthetic identities and intercepted APIs; application
authentication is not bypassed or modified.

See [the full route inventory and layout matrix](mobile-audit-matrix.md).
Layout checks do not establish that every form and every record state on a
route works. The state/interaction evidence below is tracked separately.

## Priority findings and corrections

| Priority | Finding | Correction | Evidence |
| --- | --- | --- | --- |
| High | Global dashboard clipping could conceal wide controls rather than make them reachable | Removed shell/main horizontal clipping; min-width containment and local data scrolling | Compiled route sweep, document width and semantic control bounds |
| High | Saved-address create action extended beyond 320/360px | Stacked header/actions on phones | Client route sweep; original width 367px at 320px |
| High | Mover profile verification badge widened phone page | Wrapping company-card header | Mover sweep; original width 361px at 320px |
| High | Pricing, AI save, role organization-save and inbox actions widened narrow documents | Responsive header/action/form layouts with no operations removed | Admin sweep; original pricing 495px, inbox 506px, AI 374px, roles 395px at 320px |
| High | Populated service receipt action widened the page; optional preparation actions also needed wrapping | Bounded wrapping actions within service/readiness sections; no financial or workflow behavior change | Targeted bilingual compiled service-detail recheck at all nine widths |
| High | User-detail back/edit actions competed for phone width | Wrapping action header | Membership/onboarding browser regression |
| High | Tall dialogs/popovers could strand forms on short screens | Viewport-bounded scrolling, close/title space, safe-area-aware drawers | New controls test: 18 language/width combinations; 390px-high viewport approximation |
| Medium | Public drawer did not close on navigation and lacked an accessible title | Controlled drawer, navigation close, scroll containment and named dialog | Compiled public navigation plus shared controls |
| Medium | Long company/account labels and phone headers crowded controls | Constrained logo, wrapping selector names, bounded menus and readable profile metadata | Multi-company/client workspace and membership onboarding regressions |
| Medium | Tabs/data tables could widen the document | Scrollable tab lists and keyboard-focusable local table regions | Tab keyboard navigation and final-column row action test |
| Medium | Form input zoom and data-entry friction | Legible mobile input/textarea/select text, touch targets, quote name/email/tel autocomplete and keyboard hints | Controls computed-style checks and quote capture regressions |
| Performance | Every route fetched the home hero and loaded home-page code | Home-only image preload; lazy home route | Three cold-cache runs per representative route under fixed network/CPU settings |
| Performance | Quote details entry downloaded inventory components before the inventory step | Lazy inventory picker/Clara with bilingual loading status | Quote/repeat-quote tests and compiled resource measurements |

## Role and state interaction coverage

These are real components or compiled routes with synthetic provider/data
boundaries, not a duplicate mock UI. All widths are CSS pixels.

| Family | Important state/actions | Reproducible evidence |
| --- | --- | --- |
| Shared controls | ES/EN, 320–1440; last tab by keyboard; far-right table action; long select options; tall form; save; Escape/focus restoration; viewport height reduced to 390px; 200% root-font reflow at 320px | `server/mobileControls.browser.test.ts` |
| Clara attachments | ES/EN at 320/390/820; real upload controls, synthetic upload error/retry and imported audio file, resulting inventory retained, no paid requests | `server/mobileControls.browser.test.ts`; synthetic file bytes, not provider decoding or native microphone/file-picker evidence |
| Public / partner-themed / embedded / reservation quote | ES/EN, mobile/desktop; receipt, reference, repeat quote, separate drafts, contact validation, inventory, services/review, repeat budget rejection and recovery | `server/repeatQuote.browser.test.ts` |
| Public quote persistence | Setup error, entered contact retention, retry same session, inventory/services readiness | `server/publicQuoteSaving.browser.test.ts` |
| Client Personal/Empresa | ES/EN, 390/1280; explicit company switch, history/deep links, in-flight request retirement, form reset, no old-company data | `server/clientWorkspace.browser.test.ts` |
| Socio membership/onboarding | ES/EN, 390/1280; membership-driven access, create/select company, conditional switchers and operative visibility | `server/membershipOnboarding.browser.test.ts` |
| Organization directory | Companies/users/administration, populated/filter/empty state, create, two-way relationships, pending invitations, validation/mutation error, scoped permissions, mobile layout | `server/organizationManagement.browser.test.ts` |
| Mover creation | Existing owner lookup, create/edit validation, atomic partner/company identity, mobile dialog | `server/adminMoverCreation.browser.test.ts` |
| Commercial quote detail | ES/EN; 320/390/640/1440, stage workspaces/tabs, send/review/finance conditions, long summaries and short viewport, refresh/error states | `server/quoteWorkspaces.browser.test.ts` |
| Socio job/service | Assigned job, readiness/start evidence, localized service details, 402px Spanish regression, correct client/partner boundary | `server/partnerJobs.browser.test.ts` |
| Availability/calendar | Opt-in, weekly hours/exceptions, invalid input, resource conflict and edit states; 402/640/1280 | `server/vehicleAvailability.browser.test.ts` |
| Optional bodega sizing | Existing unit suggestions/manual area/height, invalid measurements, unavailable optional feature, preserved original values | `server/assistedStorage.browser.test.ts`; optional schema is not installed |
| Ancillary capture | Wizard/review add-on selection, quantities, bilingual labels and restoration | `server/ancillaryCapture.browser.test.ts` |
| Operations preparation | Quote-to-service handoff/readiness, assigned resources and scoped actions | `server/servicePreparation.browser.test.ts` |
| Every current navigable dashboard section | Empty or fixture-populated route load; no app exceptions; per-width control/document overflow; drawer last link, Escape and focus restoration; restricted staff | `NAV_MOBILE_AUDIT=1` compiled navigation test |

These suites cover selected states, not all permutations of every section.
Organization and commercial lifecycle integration suites remain authoritative
for backend permissions/business rules; no frontend reflow change replaces them.

## Repeatable commands

```sh
# Full section sweep in each language; JSON/screenshots under generated-artifacts/
NAV_MOBILE_AUDIT=1 MOBILE_AUDIT_LANGUAGE=es MOBILE_AUDIT_LABEL=after-es node --import tsx --test server/dashboardNavigation.browser.test.ts
NAV_MOBILE_AUDIT=1 MOBILE_AUDIT_LANGUAGE=en MOBILE_AUDIT_LABEL=after-en node --import tsx --test server/dashboardNavigation.browser.test.ts
NAV_MOBILE_PUBLIC=1 MOBILE_AUDIT_LANGUAGE=es MOBILE_AUDIT_LABEL=public-es node --import tsx --test server/dashboardNavigation.browser.test.ts
# Add MOBILE_AUDIT_STRICT=1 to fail on any overflow finding.
NAV_MOBILE_PERF=1 MOBILE_AUDIT_LABEL=after node --import tsx --test server/dashboardNavigation.browser.test.ts
node scripts/report-mobile-audit.mjs
```

Journey tests run through `scripts/run-isolated-tests.mjs`; each gets a fresh
synthetic database and no inherited workspace provider credentials.

## Performance evidence (three cold-cache runs, median)

The fixture loads the compiled app on a 390×844 Chromium viewport with cache
cleared before each run, 40ms round-trip latency, 1.6 Mbps downstream,
750 kbps upstream and 4× CPU slowdown. Each run waits for actual page text,
then observes two additional seconds. Raw measurements, including all three
runs, are in `generated-artifacts/mobile/performance-{before,after}/`.

| Route | JS response bytes before → after | Image response bytes before → after | Synthetic API reads before → after | Median DOMContentLoaded before → after |
| --- | ---: | ---: | ---: | ---: |
| `/` | 985,028 → 989,116 | 178,479 → 178,479 | 3 → 2 | 7,160ms → 6,371ms |
| `/quote` | 1,531,600 → 1,482,166 | 172,801 → 6,605 | 4 → 4 | 7,146ms → 5,475ms |
| `/dashboard/quotes` | 1,038,865 → 869,640 | 173,728 → 7,532 | 5 → 5 | 7,204ms → 5,477ms |
| `/admin/dashboard/quotes` | 1,505,757 → 1,341,090 | 172,801 → 6,605 | 8 → 8 | 7,304ms → 5,533ms |

The home route still fetches the 166,196-byte hero; non-home routes now
fetch **zero** home-hero bytes. Its own JS rises by about 4 KB after route
splitting; do not call that route's JS an improvement. The dynamic inventory
chunk is intentionally downloaded upon entering inventory, not removed from
the quote workflow. Long-task medians in the same raw JSON fluctuate with
shared runner load, so they do not establish a reliable CPU improvement.
The reductions in transferred assets and steady API counts are the bounded
evidence-backed improvements; the DOMContentLoaded differences are lab
observations, not a prediction of production speed.

## Verification limits

- Chromium browser emulation only. No real iPhone/iPad Safari, Android hardware,
  native keyboard, VoiceOver or TalkBack testing. A 390px-high viewport models
  reduced space; it is not evidence about native keyboard overlays or visualViewport.
- Real Clerk sign-in, Google OAuth/OTP, payment checkout, outbound invitations,
  AI/media transcription and external routing/storage providers are not invoked.
  Synthetic provider widgets cannot prove the provider-hosted UI fits.
- Token-bound detail/invitation/payment pages are exercised only in existing
  synthetic fixtures or error states, not with live customer data.
- Layout sweep uses empty or minimal complete API-shaped synthetic records.
  Detailed populated/validation/error coverage comes from the named suites,
  not from the layout sweep alone.
- Presentation decks, host demos and compatibility redirect aliases are listed
  separately; no claim that every demonstration slide was redesigned.
- Resource bytes are production-compiled fixture response-body bytes under
  controlled conditions, not production CDN/wire compression metrics.
  CPU/long-task timings are noisy on shared infrastructure. Report medians;
  do not infer field Core Web Vitals from this fixture.

## Final evidence and provenance

- Latest matrix combines **1,044** route/role/language/viewport checks across
  **56 exact rendered routes**, plus the full **84-pattern** source inventory.
  Public routes have 306 checks; dashboards and restricted staff have 738.
  Parameterized fixtures and source-only/redirect/demo routes are identified.
- Full dashboard sweeps found the populated service-detail action overflow.
  Those raw findings are retained. After correction, focused service/blog/
  roles/quotes and restricted-staff sweeps passed in ES and EN; the matrix
  supersedes only matching route/role/language/width records. All latest
  matrix records have zero document/control-overflow findings.
- Thirteen isolated interaction suite files were run: twelve passed initially;
  membership/onboarding exposed the user-card grid's min-content overflow.
  Its focused corrective rerun passed. No claim that every suite was rerun
  after that isolated user-card fix.
- The expanded shared-controls test passed separately: 18 language/width
  combinations, two 200% root-font reflow checks and six real-component
  synthetic upload/error/retry/audio-import cases.
- `npm run check`, `npm run build` and `git diff --check` were run. The build
  retains existing chunk-size and server import-meta/CJS warnings; they are
  not reported as new mobile functionality.
- Running preview was restarted and its startup logs inspected. A 390×844
  visitor screenshot of `/quote` verified the real public layout. Signed-in
  screens were checked in synthetic browser fixtures, not with a real
  authenticated Clerk session.
- Raw screenshots/JSON are intentionally ignored generated files under
  `generated-artifacts/mobile/`. `before/` screenshots are an early diagnostic
  baseline captured while some shared fixes were already underway, **not**
  a pristine pre-change image set. Performance before/after is a separate
  controlled compiled-build comparison. Committed summaries are this report
  and the generated route matrix.
