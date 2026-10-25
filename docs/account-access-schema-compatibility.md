# Account-access schema compatibility

## Confirmed production incident

Read-only production telemetry matched both supplied screenshot references to
`auth.access_blocked`, `stage: schema-readiness`, HTTP 503. The newest screenshot's
request was at 2026-10-25 03:40:23 UTC (2026-10-24 21:40:23 Mexico City).
This guard executes before the server validates the provider session. These
events establish an application readiness failure, not a rejected Clerk password
or evidence that the person lost their account.

The deployed guard reported one missing membership column but logged only its
count. An authorized read-only production catalog inspection subsequently
confirmed that `partner_company_memberships` has `invitation_expires_at` but lacks
`personnel_id`. The latter belongs to the separately reviewed personnel-link
workflow. Successful later application builds had not installed it.

## Why an unrelated feature blocked login

The global account-readiness check used the entire evolving membership model.
Account hydration also selected that entire model, and the Mover identity bridge
used an ORM insert that includes model columns with defaults even when omitted
from its input. Simply ignoring the column in readiness would therefore have
allowed a later query failure rather than repairing account loading.

The repair aligns all three dependencies with a fixed account membership
projection. It excludes personnel linkage only, retaining existing identity,
role, status, company and invitation fields. Company authorization still checks
active accounts, active memberships, allowed roles, company classification,
company activity, Mover suspension and profile revocation. No personnel identity,
role, company, permission or credential is fabricated by this compatibility path.

Personnel/team endpoints separately return
`PARTNER_TEAM_SCHEMA_UNAVAILABLE` / HTTP 503 while their linkage column is absent.
This does not install the partner-team migration or claim its native guards are
ready. Existing guarded team behavior stays in place when the feature is installed.

## Diagnostics

- Account readiness emits exact authored `missingIdentifiers`, not strings parsed
  from SQL exceptions.
- Account hydration failures return a controlled 503 and log
  `stage: account-response`.
- Missing-relation/column errors during account verification or hydration trigger
  a read-only catalog refresh. It cannot invoke the legacy startup repair.
- Early middleware failures identify only the exact known account endpoint
  templates, so they no longer appear merely as `/[unmatched]`.
- Existing generated `X-Request-ID` correlation still links the visible support
  reference to server events.
- Personnel-feature unavailability logs its exact authored schema identifier
  and generated support reference.
- Contacts, passwords, subjects, cookies, tokens, query parameters, SQL text and
  provider payloads remain excluded. Unknown schema strings are filtered out.

## Verification and release boundary

The production-shaped isolated regression drops `personnel_id`, uses a read-only
general connection, and exercises the real Express account middleware with
synthetic provider boundaries. It covers client/staff/Mover identity continuity,
membership-derived access, owner bridging without optional-column inserts,
feature-specific refusal, revoked sessions, unverified email, suspended
memberships, genuine security-column drift, precise safe logging and no implicit
schema installation. Existing auth, recovery, authorization, team and privacy
regression suites are checked separately.

These tests do not constitute real Clerk production sign-in verification.
The change is a local code repair; it does not change production by itself.

This repair needs no production DDL or personnel backfill. With separate owner
approval, publish the compatible code while preserving the existing production
database, accounts, migration controls and outbound suppression. Review proposed
schema changes rather than approving unrelated feature migrations, inferred
renames, drops or overwrite-from-development. Then verify actual staff/client
sign-in, stable local identities and expected dashboards, and check that the old
schema-readiness blocker is gone in the serving revision.

Keep quote/prospect schema readiness, personnel rollout and any other feature
activation separately reviewed; restoring account hydration does not authorize
those migrations or prove those features work in production.
