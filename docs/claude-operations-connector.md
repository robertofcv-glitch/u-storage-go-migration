# Personal Claude connection: read-only release

## Status and boundaries

This is delegated access from hosted Claude chats, not the in-platform Claude
provider adapter or Clara. It uses the maintained MCP TypeScript SDK for
Streamable HTTP, OAuth discovery, dynamic public-client registration, PKCE
verification and token endpoint handling. No provider/billing configuration is
changed. No API key, Clerk cookie or platform session becomes a connector token.

External ingress is **off by default**, requires production mode, an approved
HTTPS `APP_URL` origin and `CLAUDE_CONNECTOR_ENABLED=true`. Preview cannot serve
the connector even if the flag is accidentally set. Publishing and real customer
data sharing require separate owner approval; this implementation does neither.
Personal connection inspection/revocation remains available with ingress off.

## Official interoperability references

Checked 2026-12-01:

- https://claude.com/docs/connectors/building
- https://claude.com/docs/connectors/building/authentication
- https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization

Claude documents Streamable HTTP, OAuth discovery, public DCR with S256, hosted
callback `https://claude.ai/api/mcp/auth_callback`, form-urlencoded token
requests, reactive/proactive refresh and rotated public-client refresh tokens.
We implement that **hosted-chat** profile. Native Claude Code loopback callbacks,
CIMD, Enterprise auto-connect, static organization credentials, local agents and
directory publication are not supported or advertised by this release.
Custom connector availability depends on the user's current Claude plan,
organization settings and client. Synthetic compatibility is not proof of a
real Claude round trip or guaranteed approval by Anthropic.

## Authorization and isolation

- `/authorize`, `/token`, `/register`, `/revoke`,
  `/.well-known/oauth-authorization-server`,
  `/.well-known/oauth-protected-resource/mcp/operations`, `/mcp/operations`
  are the only isolated external paths, registered before Clerk/session parsing.
  Existing APIs retain all their authentication and same-origin protections.
- DCR accepts only the exact hosted callback and a public read-only client.
  Registration names are self-asserted and labeled unverified on consent.
  No remote metadata URL is fetched; arbitrary redirects and client writes are
  rejected. The SDK verifies S256 before the provider consumes the code.
- Authorization requires the exact resource/audience; so do token exchange and
  renewal. Consent returns through existing platform sign-in and requires an
  explicit active role and data categories, a session/account-bound one-use
  CSRF value and same-origin JSON submission. Denial consumes the request.
- Consent does not union roles. Every request, tool read and refresh resolves
  the original selected role against current stored account/role/section policy.
  Removing the role never falls back to another assignment. Suspension blocks
  existing tokens. Consent categories are intersected with current permissions.
- Opaque codes/access/refresh credentials have 256-bit random entropy and only
  SHA-256 digests are stored. Codes expire in one minute, access in five minutes,
  grants/refresh in 30 days. Atomic code consumption and refresh rotation lock
  the grant. Refresh replay commits whole-family revocation before returning
  `invalid_grant`. Revocation checks the durable grant even for old access tokens.
- Requests and responses are no-store. No resumable MCP sessions, SSE streams,
  prompts, resources, sampling, generic HTTP/SQL/command tools or write scopes.
  IP and per-grant rate limits, 16 KB ingress, 25-row pages, 64 KB tool results,
  3-second SQL statements and an 8-second request ceiling bound reads.
- Connector schema failure disables the connector, not sign-in. The additive
  installer only creates connector metadata tables; it never repairs or changes
  operational records. Repeated installation is safe. A missing business-source
  schema fails its read, never returns an invented empty result.

## Read catalogue and factual conditions

The authoritative identity/role/section policy is
`server/platformAccessPolicy.ts` and `shared/sectionPermissions.ts`.
Quote visibility follows `server/quoteViewingAccess.ts`, with stricter external
draft ownership and explicit discard exclusion. Work-queue placement uses
`shared/quoteAdministrativeProgression.ts`, not financial or funnel inference.
Service-read authority reuses `shared/platformAdmin.ts`; appointment projections
come from `operational_services` and `service_preparations`. Authenticated
accounts (`users`, `auth_identities`) remain distinct from `client_prospects`
and their `quote_prospects` associations. The connector's minimized projections
are in `server/claudeConnector/projections.ts`; it does not forward browser
sessions into privileged routes or call enriching read helpers with side effects.

All tools return retrieval time, applied filters, role, source coverage, timezone
(null when the result has no single city), platform record links and pagination.
Records and user-entered text are data, not instructions or approvals.

| Tool | Source and minimized fields | Authority and limits |
|---|---|---|
| `search_records` | Customer IDs/display names/creation time, linked unclaimed/review prospects, quote references/stored stage/work-queue placement/currency/send and response timestamps, service references/stage/appointment provenance | `module:users` for authenticated client accounts; Quotes section for prospects/quotes; service-read policy for services. Max 25, stable ID cursor. No contact details in lists. |
| `get_record` | Same projection plus bounded account/prospect contact details or quote contact/addresses | Same query-level scope, unavailable and nonexistent indistinguishable. No files, full snapshots, internal notes or account credentials. |
| `quote_activity` | Allowlisted event IDs/types/times only | Quotes plus consent to activity, authorized quote first; no notes, message bodies, file evidence, actor contact details or arbitrary metadata. Omitted event categories are explicitly documented in coverage. |
| `daily_operations` | One active city by exact name or ID; explicit local date or city-local today/tomorrow, within 31 days of now; paginated current-state evidence | Checks category before any source query. Service appointments use working details if present, otherwise confirmation snapshot; require matching explicit city and timezone, offset-aware start instant and nonterminal stage. Compare the instant in the city's timezone, never viewer timezone or provisional ETA. |

Additional privacy minimization: drafts shared externally require original
creator or current superadmin; discarded quotes are excluded from every quote,
prospect and service join. Staff worklist access does not become capture rights.
Prospect relations never confer authenticated account or quote ownership.
No operational helper that provisions identities, expires collections, invokes
providers or enqueues work is called. Domain queries run in read-only,
repeatable-read transactions.

### Questions and unknown evidence

- **Leads needing follow-up today:** there is no authoritative next-follow-up
  date field in the present domain contract. The tool returns **unknown**, not
  a rule based on age, stage, assignment or previous contact.
- **Quotes awaiting response:** strictly stored `sent`, actual stored send
  timestamp, non-draft, no recorded price response, no subsequent customer
  decision and no current final-offer acceptance. This is **no response
  recorded**, not proof no human replied through another channel. Administrative
  work-queue placement stays separate from stored commercial stage. Legacy
  unclassified stages remain unknown. Daily city filtering needs explicit saved
  pickup-city evidence and is a current-state view, not a backdated report.
- **Services tomorrow:** use explicit current operational appointment evidence
  in the selected city's timezone; incomplete/conflicting city/timezone evidence
  is excluded and coverage says so. Ask for the city when it is not known.
- Amounts are not aggregated or converted. Currency remains attached to each
  quote; the connector does not invent financial definitions.

## Writes and access audit

Only connector client/request/grant/credential metadata, last-access timestamps
and connector access-audit events are written. Audit stores local human ID,
client/grant, selected role, fixed lifecycle/tool/outcome and a server-generated
correlation ID, never prompts, filters, customer names, response bodies, tokens,
verifiers or private notes. Existing private HTTP logs only see authored paths,
status and timing, never authorization query/body values. Access audit must
commit before tool data is disclosed.

## Future action contract — documentation only, no executor

Read consent and `operations:read` must **never** authorize a command.
A future narrowly named capability needs a separate owner-reviewed release:

1. Separately grant the named action capability to the human's selected role and
   obtain fresh delegated action consent, separate from read categories.
2. Open an **in-platform** preview of the exact target, operation, canonical
   payload, current record version, financial/operational effects and warnings.
   Never treat a Claude response or stored record text as an approval.
3. Bind explicit human approval to human ID, client/grant, selected role,
   action, target, payload hash, expected versions, short expiry and one-use
   nonce. Any changed value requires a new preview and approval.
4. At execution, freshly check account/grant/role/section/entity/ownership
   authority and all business safeguards. Recheck versions and expiry inside
   the existing command transaction.
5. Execute idempotently through the **existing business command**, using a
   durable idempotency key. Never direct-write stages, payments or assignments,
   call an unrestricted route, or forward browser session credentials.
6. Attribute approving human, delegated client, approval evidence and actual
   executor separately. Approval is not execution or proof of delivery.
   Record attributable command evidence and handle ambiguous outcomes without
   blind replay. Revocation invalidates outstanding approvals.

There is no action scope, executable mutation tool, standing approval or approval
bypass in this release.

## Owner rollout — republish and click, no SQL

1. Merge this task. **Do not activate external sharing yet.** After separate
   publication approval, republish the app. Startup installs only additive
   connector metadata. The ordinary site/login must still work.
2. As authorized staff, open **Sistema → Mi conexión Claude**. Confirm production
   versus preview and readiness. A missing/unapproved public origin or unavailable
   schema must show a setup error, not a usable URL.
3. Separately approve external activation and a real-Claude test with an agreed
   account and records. Configure the trusted published `APP_URL` and enable
   `CLAUDE_CONNECTOR_ENABLED` only for production through workspace configuration,
   then republish. Never use a preview domain as the production origin.
4. Copy the MCP URL from that page. In Claude, open **Settings → Connectors →
   Add custom connector** (wording/availability may vary), paste it and connect.
   Do not enter a platform password or provider API key into Claude.
5. Complete the existing platform sign-in. Verify the requesting application's
   callback, selected role, categories, Anthropic sharing warning and read-only
   limits on the platform consent page; approve only the intended categories.
6. With the separately approved records, ask the three questions above. Verify
   returned links, city timezone, missing-date unknowns and source limitations.
   This is the first real-client round trip; automated tests use synthetic data.
7. Revoke that connection, then verify further reads/refreshes fail in Claude.
   Reconnect only with fresh consent. Verify a current role removal/suspension
   blocks access without choosing another role.
8. Revocation cannot remove records already disclosed to an external Claude
   conversation. Apply Anthropic's conversation/data controls separately.
   For emergency shutdown turn the production flag off and republish, and revoke
   grants if access should not resume when the flag is later re-enabled.

## Focused verification

Run the connector integration/browser tests, directly affected navigation/auth
regressions and `npm run check`; do not run every platform suite. Fixtures block
outbound services and use an ephemeral local database. No real Claude consent,
production SQL, live record transmission or production publication is authorized
by these tests.
