# Multi-company profiles and switching

## Access and compatibility audit

- Company classification remains `client`, `partner`, or `both`. No historical
  conversion, ownership transfer, duplicate organization or schema backfill is
  part of these changes. `both` retains one durable company identity.
- Canonical company memberships describe client relationships; operational
  membership is represented by the existing Mover compatibility collection.
  For a both-capable business, a client-only relationship is not implicitly
  converted into an operational relationship.
- Existing uniqueness constraints apply to each company/account pair. Reviewed
  relationship additions, moves, transfers, administration allocation collections
  and Mover team invitations remain company-scoped. Historical owner references
  remain unchanged except through the existing explicit transfer flow.
- Active eligible Mover memberships produce the existing Socio profile in the
  server's current-identity and role responses. This is derived access, not a
  new persisted role. Last-membership removal cannot delete an independently
  granted onboarding profile. Existing explicit profile revocation and suspended
  accounts/companies remain enforced.

## Selection and requests

- The profile picker remains separate from company selection. The Mover header
  exposes its company picker on desktop, collapsed navigation and mobile only
  with two or more eligible Mover businesses. A single company is visible
  without an interactive picker. Internal administration has no company picker.
- Personal is always a client context. The client selector appears only with
  at least one eligible client company. Creation/joining never shares or moves
  existing personal records or confers another customer's commercial authority.
- Mover URLs preserve `partnerCompany`; requests capture `X-Partner-Company`
  from the page's verified company. Existing `expectedCompanyId` payloads also
  remain supported and must agree with any request header. Document navigations
  carry explicit query scope. Missing Mover write context is rejected rather
  than inferred from a different tab's session selection.
- The session selection endpoint is retained for compatibility, but it cannot
  retarget explicitly scoped reads or writes. Invalid restored selections show
  an access/selection state, not another company's records.
- Switching retires old queries and page forms while preserving the shell.
  Edited forms warn before profile/company navigation. Access and role changes
  also retire the previous permission context.

## Verification

Run in isolated synthetic databases:

```sh
node scripts/run-isolated-tests.mjs \
  server/clientWorkspace.integration.test.ts \
  server/clientWorkspace.browser.test.ts \
  server/companyAuthorization.test.ts \
  server/partnerTeam.integration.test.ts \
  server/partnerDocuments.browser.test.ts \
  server/partnerJobs.browser.test.ts
NAV_MOVERS_ONLY=1 node --import tsx --test server/dashboardNavigation.browser.test.ts
npm run check
npm run build
```

Coverage includes one account with multiple client/Mover contexts, different
roles, `both` classification, Personal, active/invited/suspended memberships,
profile eligibility and last-membership removal, independent role grants,
company/account suspension, invitation expiry/replay, cross-company denials,
customer commercial boundaries, company-scoped concurrent writes, desktop/mobile
selection, refresh, invalid deep links, delayed reads, separate tabs, unsaved-form
warnings, persistent shells and existing operational-only assignment restrictions.

Browser tests compile or render actual application components with a synthetic
Clerk boundary and intercepted APIs. Persistence/API tests use the real
authorization paths with synthetic provider responses; they are not evidence of
hosted Clerk delivery or real customer/staff session behavior.

## Real-session limitations

No production changes, publishing, outbound activation, real invitations,
historical membership reconciliation or authentication bypass were performed.
The preview screenshot can verify only the anonymous sign-in boundary. The
signed-in UI was verified in isolated browser fixtures, not with real Clerk
accounts. An approved rollout should separately confirm profile appearance
after a real invitation/link, session refresh and revocation with authorized
accounts in two browser tabs. Existing legacy relationship conflicts must go
through the separately planned review rather than an automatic backfill.
