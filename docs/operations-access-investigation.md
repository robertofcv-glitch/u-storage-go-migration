# Operations access investigation

## Read-only published-environment evidence

Inspected on 2026-10-30 UTC against the production database for
`https://u-storage-go.com.mx`, after the owner supplied the exact account email.
No account identifiers, provider subjects, session contents or tokens are included
in this report. These findings are **not** from the workspace's launch dataset.

| Check | Observed result |
| --- | --- |
| Local account identity | Exactly one case-insensitive email match; account active |
| Saved identity binding | One binding; its initial verified email matches the account email |
| Active assignments | `client`, `admin`, `operations` |
| Deleted duplicate assignment | `operaciones` inactive |
| Canonical definition | `operations`, stored name `Operations`, active, not retired |
| Duplicate definition | `operaciones`, stored name `Operaciones`, inactive, retired |
| Retirement evidence | Duplicate retirement at 2026-10-30 00:39:38 UTC |
| Legacy action flags inspected | Super Admin, manage users and manage quotes are false |
| Current selected role | **Unknown**: no authenticated affected-browser context available |
| Current browser identity response | **Unknown**: no attributable request/reference available |
| Effective policy if explicitly selecting `operations` | The 12 stored module grants below; not a union of assignments |

The canonical stored policy contains `module:activity`, `module:ai_agent`,
`module:analytics`, `module:communications`, `module:companies`,
`module:dashboard`, `module:inventory`, `module:quotes`, `module:ratings`,
`module:users`, `module:ustorage` and `module:whatsapp`.
It contains no service preparation/execution capabilities. Existing service-read
compatibility through quotes does not confer service writes. Legacy action flags
remain independent of page/module read permission.

This rules out a currently missing Operations assignment or retired/inactive
canonical definition in the inspected local account. A saved identity binding
does not establish that the failing browser is authenticated as that account.
The selected role and effective access of that browser remain unverified.

The production telemetry investigation found 12 `/api/impersonate/current`
requests and zero 4xx/5xx responses during 00:30–00:56 UTC. It found no attributable
role-activation request. These are **deployment-wide** observations, not evidence
about this account. They cannot rule out a different browser identity, stale
frontend state, denied selected policy or an unobserved request failure.
Publicly fetched JavaScript already contains the explicit role-recovery screen
and the same route guard as the workspace; missing deployment of that screen is
not established as the cause.

The owner confirms an access-denied screen but does not currently have its exact
message or URL. No account-specific implementation defect has been confirmed.
Do not label stale retired selection as the proven live cause.

## Isolated reproduction and boundaries

`server/platformRoleRecovery.browser.test.ts` recreates the **known database
state**, using synthetic identities, a disposable database and a synthetic
provider. It uses the real identity query, route guard, recovery UI, selected-role
activation helper and backend guards. It checks:

- A deliberately stale `operaciones` preference denies APIs and mounts recovery,
  not administrative page contents or an automatic replacement role.
- Explicitly selecting the valid `operations` assignment refreshes identity and
  opens the dashboard and a representative permitted page/API.
- Payments and service preparation remain forbidden; quote reads do not supply
  a missing legacy management flag.
- Selecting a different restricted assigned policy never unions grants.
- Revoked/missing assignments, inactive definitions and a selected role without
  stored grants remain denied. An impersonated user's wildcard does not supply
  the operator's missing selection. Identity failures do not expose cached access.
- Spanish/English recovery labels and custom names preserve stable identities.

`server/platformRoleManagement.browser.test.ts` checks localized role detail
headings in Spanish, regional Spanish and English, stored-name preservation,
custom-name preservation and existing editor/retirement behavior through real
isolated APIs. Changing locale does not dirty or save the stored name.

These tests establish that stale deleted-role selection **already has usable
explicit recovery** under the known state. They are not a reproduction or repair
of the owner's unobserved live browser.

### Full application and real session-preference transport

`server/platformRoleRecovery.fullRoutes.browser.test.ts` additionally exercises
the real App, identity/cache boundary, administrative shell and pages against
`registerRoutes`, with synthetic external provider verification and a disposable
database. It creates an authorized duplicate selection through the real endpoint,
retires that duplicate through Super Admin's impact-preview/retirement APIs,
and keeps the real preference cookie referencing the retired role.

The identity endpoint then returns a null selected role, empty effective grants
and only the remaining canonical Operations option. The real app displays
explicit recovery; choosing Operations refreshes identity, renders the actual
Overview and Quotes pages, and permits all four Overview data dependencies:
quotes, recent activity, clients and Movers. Payments, role management,
Super Admin self-selection and reads after assignment revocation remain denied.
No missing Operations legacy management flags were needed for those reads.

This rules out an additional failure in the complete application/session
transport for the reconstructed state. The fixture uses fresh-launch account
provisioning, not the published Clerk instance or the affected provider session.
A screenshot is not necessary for these checks, but their success still does
not establish the current state of the owner's affected browser.

## Correction and remaining blocker

The independent label defect is corrected: the detail heading now uses the same
canonical label function as the list and selectors. The name input still edits
the actual stored name and explains the distinction. Custom names are unchanged.
No access fallback, policy expansion or account reassignment was introduced.

The access investigation remains blocked on an affected authenticated context.
When available, capture the exact denied page URL and message after refresh,
the selected role display (if any), and the status/request reference for
`/api/impersonate/current`. Do not share cookies, tokens, session payloads, a full
HAR or unrelated account data. Compare only the role/permission projection with
the known account above; failed identity reads must be investigated as identity
failures, not worked around with grants.

No live writes, migrations, assignments, policies, outbound activation or
publication occurred. No account-level change is proposed or awaiting approval:
there is no evidence justifying one yet. The label correction is workspace-only
until merged; authenticated published-page verification has not been performed.

## Owner-approved handoff

The owner approved merging the localized-label correction, regression coverage
and read-only investigation report, with the unresolved account-specific access
failure deferred to a new task they will initiate when more information is
available. This closes the implemented scope, not the live access incident.
It does not authorize publication or changes to the account, stored policy,
assignments or selected-session preferences.

Completion verification: the complete configured `platform-roles` command
passed directly with 13 isolated test files and zero failures; `npm run check`
also passed. The broader completion-validation run exceeded its polling budget
while the workflow groups serialized on the browser-validation lock. Several
groups passed, but other groups had not started or finished when it stopped.
The unfinished broader checks are not reported as passing; no registered checks
or serialization safeguards were removed.
