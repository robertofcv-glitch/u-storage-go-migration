# Membership-driven Socio onboarding

Socio is a live projection of eligible Mover relationships, not an assignable
account role. Historical grants remain untouched but do not authorize company
operations. Existing explicit profile/account suspensions remain separate.
Ordinary role synchronization ignores `mover`, whether included or omitted.
Single-role grant/revoke requests return `409 MEMBERSHIP_DERIVED_PROFILE`.

Authenticated users can visit `/mover/dashboard` without Socio. A successful
empty membership verification offers **Crear Mover**; failed verification offers
retry instead. An invalid company selection never opens another company's data.
The existing company context continues to retire queries and editors when access
changes.

`POST /api/auth/partner-register` accepts a required company name in `profile`
and a required `requestId` (16–100 letters, digits, `_` or `-`). The authenticated
account owns the new company. Owner identity, verification, approval and platform
roles are not browser inputs. A transaction reuses the administrative creation
foundation, creating canonical/legacy company records, matching owner memberships
and a `mover.self.created` audit event. Self-service companies start **pending**;
approval, documents, staffing and service-readiness gates are unchanged.

Retries use the same account-scoped request key, including after uncertain
responses. A successful submission clears the browser key; a separate explicit
creation obtains a new key and can create another Mover. Reusing a committed key
with a different name returns a conflict, not a second company. No business is
joined by matching a name.

## Verification

Run in fresh synthetic databases, without workspace service credentials:

```sh
node scripts/run-isolated-tests.mjs \
  server/membershipOnboarding.integration.test.ts \
  server/membershipOnboarding.browser.test.ts \
  server/clerkAuth.integration.test.ts \
  server/staffSignup.integration.test.ts \
  server/companyAuthorization.test.ts \
  server/companyNames.integration.test.ts \
  server/adminMoverCreation.integration.test.ts \
  server/partnerTeam.integration.test.ts \
  server/clientWorkspace.browser.test.ts
npm run check
npm run build
```

The lifecycle API test uses the real routes, persistence, authorization and
transactions with controlled Clerk provider evidence. Browser tests render the
compiled App on desktop/mobile with simulated Clerk and API responses, covering
email/Google return intent, required names, creation retries, company selection,
relationship loss, verification failure, recovery and non-editable Socio.
These checks do not prove real hosted sign-in, delivery or production behavior.
No production changes, historical backfills, publishing, or outbound activation
are part of this change.
