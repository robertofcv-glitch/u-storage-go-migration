# Platform dropdowns

## Scope and inventory

“Native” in the product request means the application's own UX, **not** a
browser/operating-system picker. All 90 literal native selectors in 33 client
files were migrated. Date, time, file inputs and calendars' day buttons are not
selects and were not replaced.

| Route family / feature | Migrated controls | Important retained behavior |
| --- | ---: | --- |
| Public reservation (`MudanzaReserva`) | 1 | City ID, rental timezone lookup, empty city, calendar feedback |
| Client company | 2 | Invite role, immediate membership role edits, scope-keyed form retirement |
| Admin companies/users/company/user details | 10 | URL filters/page resets, account names and emails, eligibility, confirmed relationship preview/apply, existing roles |
| Admin inventory/U-Storage/partners | 8 | Category/room/language values, search/filter state, numeric conversions |
| Admin preparation/Toku/invitations/staff/reports/quotes | 9 | Permission gates, policy actions, disabled states, explicit submission |
| Analytics | 3 | Owner/all values, attribution/source filtering, read-only requests |
| Dispatch | 1 | Fleet choice, staffing preview invalidation |
| Mover personnel/team | 11 | Operational/access separation, required personnel, confirmation, company retirement |
| Mover fleet/agenda/weekly hours/jobs | 16 | Numeric block/day conversion, disabled options, preview/save, recoverable conflicts, correction targets |
| Commercial/finance/sourcing/follow-up/review | 29 | Original empty/all values, repeated-hour choices, disabled channels, provider values, explicit confirmations, draft resets |

The initial source count was 90 controls in 32 files; the complete inventory
found 33 files with the same total of 90 controls.

### Other selection surfaces

- Existing `Select` users (including the quotation wizard) continue using Radix.
  They share responsive content sizing, portaling, focus and option styling.
- Calendar month/year captions use a custom DayPicker `Dropdown` backed by
  `PlatformSelect`, not DayPicker's invisible native-select overlay. Calendar
  navigation remains navigation, not date selection. The navigation container
  does not intercept caption clicks.
- `RegisteredAccountPicker` retains paginated, server-verified account search,
  names plus emails, disabled existing associations, retry and invitation
  availability rules. Its results now use the shared portaled Popover so that
  scrolling containers and dialogs cannot clip the list.
- `CreateMoverDialog` retains its existing Command/Popover owner search and
  lifecycle verification. No new owner eligibility or permissions are added.
- Sidebar company/workspace switches, profile/language controls, table actions,
  and other action menus retain DropdownMenu/menu semantics. They are **not**
  converted to form selects. Menu and Command items share wrapping, focus and
  scroll treatment.
- Google address suggestions and provider-controlled authentication/payment
  interfaces remain provider-owned. Clerk-hosted UI, Google/identity-provider
  pages, Toku/Stripe checkout and external U-Storage pages are not claimed
  migrated. Any internal provider/method selector remains application-owned and
  was included above.

## Shared contracts

`PlatformSelect` accepts existing single-value option declarations and HTML
select change handlers. This is a compatibility boundary, not a second design
system: it composes the existing Select, Command and Popover primitives.

- Small lists use Radix Select, including keyboard typeahead. Lists over 12
  options use searchable Command/Popover automatically; callers can explicitly
  choose with `searchable`. Adjacent existing account search remains available.
- Every string value (including `""`) has a reversible internal encoding.
  Empty/reset/all items remain selectable without leaking an internal value to
  requests, confirmations or form data.
- Selection dispatches a real bubbling change through a private native form
  bridge. Ancestor dirty-form tracking, string-to-number conversions, declined
  confirmations and action-only selectors retain their existing behavior.
  Opening, focusing, rendering options and closing never dispatch a change.
- The bridge is noninteractive (`aria-hidden`, negative tab order, transparent,
  one-pixel size and pointer-events disabled). It alone carries form name,
  required constraints and disabled submission semantics. Invalid submission
  focuses and marks the visible trigger. Uncontrolled form reset is supported.
  Radix can additionally render its own unnamed accessibility/form bridge.
- Existing labels/IDs, descriptions, disabled and invalid states are carried to
  the visible trigger. Wrapping or preceding label captions label formerly
  unassociated controls without using selected option text as the field name.
- Option panels are portaled, viewport-constrained, scrollable and wrap long
  option labels. Select content is above dialog and Popover layers.

## Regression commands

- `npm run check` includes `npm run check:dropdowns`.
- The AST source audit rejects direct JSX and `createElement`/JSX-runtime native
  selects across application source. It allows exactly the explicitly marked
  private bridge, not arbitrary selects marked hidden.
- `server/platformDropdowns.audit.test.ts` proves both the rejection and the
  exception with synthetic sources.
- `server/platformDropdowns.browser.test.ts` exercises actual styled controls:
  keyboard navigation, disabled skipping, Escape/focus restoration, empty
  selection, required validation, FormData, uncontrolled reset, ancestor dirty
  tracking, dependent reset, repeated action selection, error recovery,
  searching, dialog layering, 200% root text, touch interaction and calendar
  month/year navigation.
- `npm run test:dropdowns` runs the core and representative workflow fixtures
  against isolated synthetic databases, with external transports disabled.
- Workflow browser tests select visible options, not hidden bridge options.
  Payload and business assertions remain in place.

Screenshots from synthetic fixtures are saved under
`generated-artifacts/dropdowns/`, which is excluded from Git and deployment.
They include the actual administrative Existing user field, client company,
Mover personnel, public reservation and analytics, plus desktop/mobile dialog
controls with enlarged text. Chromium emulation is not physical-device,
screen-reader, Firefox or WebKit verification.

## Recorded verification

- TypeScript, the source audit and the production client/server build passed.
  Existing build warnings remain for large bundles, dependency PURE annotations
  and the CommonJS `import.meta` check in the production seed entry point.
- The shared contract fixture passed on desktop English and mobile Spanish,
  including keyboard selection, real touch opening/selection, enlarged text,
  validation and the legacy `block`-class chevron regression.
- Organization relationships, account identity, the real account lifecycle,
  personnel, Mover team, fleet availability, direct sourcing, commercial
  bidding, finance, analytics, follow-up, client workspaces, public repeat quotes,
  service preparation, final review and the full commercial workspace browser
  suites passed using synthetic data.
- Isolated database/integration suites for organization management, partner
  team, personnel, fleet availability, sourcing, dispatch, quote finance, quote
  funnel and final offers passed (11 files, no restored data).
- The first broad browser run found an 8-pixel fleet overflow. The shared
  adapter now uses automatic width unless the caller explicitly requests full
  width; the fleet mobile/zoom test passed after the fix. The first aggregate
  log's one failure is superseded by that focused successful rerun.
- The older account-identity fixture expected retired move/owner-transfer
  controls. Its selector assertions now verify the current add/remove contract,
  protected owner exclusion, account identity evidence and exact submitted IDs;
  no business authority was restored to satisfy the stale fixture.
- The running public reservation preview was visually checked on mobile.
  Signed-in routes were rendered and exercised with isolated provider/data
  fixtures, not a live signed-in customer or staff session.
