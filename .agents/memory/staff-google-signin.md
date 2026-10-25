---
name: Clerk authentication boundary
description: Clerk only authenticates identity and verified email; no separate staff password, OAuth-link or profile-completion gate.
---

Use Clerk only for authentication and verified email. Do not require an additional
staff password, Google-account linkage check, or Clerk profile completion after
the user has authenticated. Signed-in users go to their role's permitted dashboard,
not back to login. Keep staff application approval and role authorization in the app.

**Why:** The owner first approved Google sign-in without another password, then
clarified: “all we need from clerk is the authetification” and said signed-in users
should reach their role's dashboard instead of bouncing back to Clerk.

**How to apply:** Require a valid provider session, mapped subject, active local
account and verified primary email. Any supported Clerk authentication method is
sufficient; do not add a second credential gate. Preserve corporate-domain
restrictions for staff applications, approvals, module permissions, partner
onboarding and business operating restrictions. Pending applicants see application
status. Identity/API failures stay in the app with explicit recovery, not an
automatic login/profile redirect.

Sign-in and registration should feel like native platform pages, not a separate
Clerk destination: use the platform's navigation, typography and controls, with
a clear back arrow.

**Why:** The owner explicitly requested an embedded, native login/registration
experience and then clarified that the existing branded page still felt separate
and needed redesigning.

**How to apply:** Keep Clerk behind the scenes for authentication. Preserve
verified-identity checks and role-based continuation; visual integration does not
remove the external verification step required by a social sign-in provider.

When a login session expires, return the user to the public landing page logged
out so they can deliberately log back in. Do not route expiry recovery to
Clerk-style account/profile pages.

**Why:** The user explicitly requested this after encountering the embedded
account-management page unexpectedly.

**How to apply:** Separate confirmed session expiry from temporary identity/API
failures and permission denials. Retire private state and avoid automatic
landing/login/account redirect loops; preserve intentionally opened account
settings for valid sessions.

Session recovery must keep managed Clerk's browser cookie/proxy transport rather
than adding explicit browser bearer tokens.

**Why:** The managed-auth canonical guidance makes the proxy and session cookies
the browser authentication contract. An API failure alone is not evidence that
the application needs a different transport.

**How to apply:** Revalidate the current cookie-backed identity before treating an
API 401 as expiry. Keep local account restrictions and schema/provider/network
availability failures distinct from session revocation, and never bypass the
readiness or verified-identity gates to restore login.
