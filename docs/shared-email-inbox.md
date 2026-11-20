# Dedicated email inbox: setup and approval gates

Quotation send-to-self tests distinguish proven pre-dispatch blocks from provider
rejection and uncertain acceptance. A delivery-storage error after the Gmail call
must not be relabeled as a safe pre-dispatch permission block. Retain the same
intent and use read-only reconciliation of the exact message and nested transport
acceptance; missing evidence is not retry authorization. The UI shows an opaque
support reference for failures and lost responses. See
`docs/quote-email-verification.md` for the published evidence limits and the
query-free, approval-gated owner check.

## Email-first unified operational inbox

**Atención al cliente → Bandeja unificada** (`/admin/dashboard/inbox`) is the
single operational email destination. Communications retains template/trigger
management only. Inbox bookmarks at `communications?tab=inbox` redirect here;
`whatsapp-inbox` redirects email-authorized staff here and WhatsApp-only staff
to the independently guarded `whatsapp-inbox/legacy` page. No WhatsApp records,
API permissions, mailbox bindings or provider approvals are changed.

Email is the only V1 channel. Conversation/message IDs are stable local
identities, with the existing provider thread, RFC and send-intent identities
preserved by the transport. Capability flags describe supported operations;
there are no nonfunctional future-channel tabs or integration controls.

### Reusable context contract

`EmailInbox` accepts optional `customerId`, `quoteId` or `serviceId` context;
the standalone route also accepts these query parameters. A customer can be
combined with **one** quote/service subset. Every list, search, page, thread,
recipient preview, attachment and mutation carries the same context.

- All operational routes retain active-role inbox authority. Customer scope
  additionally requires user visibility; quote scope requires quote viewing;
  service scope requires service and quote viewing. Company membership and
  participant addresses do not confer access.
- Customer history uses explicit contact links and authoritative
  `COALESCE(user_id,lead_customer_id)` quote ownership. A conflicting explicit
  contact is excluded. Foreign-environment links never resolve against local
  business records.
- Catalog services resolve **all** explicit `quote_services` relationships and
  deduplicate quote/conversation results. Operational services resolve their
  explicit handoff quote. Ambiguous service identities fail closed. When
  customer scope is supplied, shared catalog services exclude other customers.
- Filtering runs before search and pagination. Detail, note, status, owner,
  link, recipient, attachment and send operations recheck conversation scope;
  replies also check while holding the existing dispatch lock. Scoped views
  cannot start new conversations or relink one outside the current subset.
- Manual association uses bounded authorized search and explicit selection;
  names, email/phone matches and company membership never automatically merge
  identities. Quote/customer conflicts are rejected. Unmatched mail remains
  visible. Associations are withheld without their own record-view permission.
- Context-keyed queries and remounted workspaces retire selection, replies,
  attachments, notes and linking search on a context change. Embedded panels in
  quote/service pages are intentionally not part of V1.

### Delivery and correlation

The current intake receipt, reviewed final offer, paid-service confirmation and
other supported `emailService` paths already converge on
`sendAutomatedSupportEmail`. Quote-aware callers provide the exact quote ID;
those new messages can therefore appear in the quote/customer subset. Generic
catalog/invitation or native Gmail mail without that authoritative correlation
remains unlinked until explicit selection. No historical delivery evidence is
fabricated and no subject/address-based thread merge is added.

Inbound receipt, Gmail acceptance, locally held/pending, local failure,
cancelled and uncertain-review states remain distinct. Acceptance is not
delivery or read evidence. A pending ambiguous human send blocks additional
human replies even with a fresh intent/context until provider evidence is
reconciled; exact accepted intent retries still return the original evidence.
Private notes remain separate from MIME/recipient construction. System
rendering stays Spanish; human composers explicitly instruct staff to review
and write in Spanish without translating customer text or claiming detection.

Preview stays production-only/inactive. No live mailbox read, send, release or
deployment is performed by this extraction. Real production round-trip
verification remains the separately approved production verification task.

Isolated regression command (no restored data or external providers):

```sh
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs \
  server/services/supportInbox.db.test.ts \
  client/src/components/admin/email-inbox/EmailInbox.browser.test.ts \
  server/communicationSettings.browser.test.ts shared/adminPageAccess.test.ts \
  client/src/lib/workspaceCatalog.test.ts client/src/lib/dashboardNavigation.test.ts
```

## Administration destinations and authority

Technical configuration now lives in **Sistema → Comunicaciones** at
`/admin/dashboard/communication-settings`. The existing mailbox approval service
and controls are reused; merely visiting the page never switches a mailbox,
initializes policy, resets configuration or releases held messages.

- `module:communication_settings` grants technical policy/readiness access,
  not customer conversations. Mailbox connection discovery, verification,
  switching, intake/send activation, pause and general release retain their
  independent superadmin owner checks and existing approval evidence.
- `module:communications_content` grants content/business-trigger access.
- `module:communications_inbox` grants conversation operations and read-only
  readiness, never connection/settings/diagnostic authority.
- Existing explicit `module:communications` grants retain content and inbox
  access, not technical configuration. No stored role policy is rewritten.
  Superadmin `*` continues to cover every surface.
- Old `communications?tab=connection` and `communications#connection` links
  pass through the settings permission guard; unauthorized visitors receive
  access denied rather than bypassing permissions through the old page.
- Preview inactivity is intentional. Use the published application to inspect
  its actual gates; preview metadata never proves the production connection
  failed. The settings readiness uses the same structured, diagnostic-only
  contract as the delivery inventory, without exposing catalog or tickets.
- Email-category policy saves change only category booleans. They cannot
  change provider, credentials, mailbox binding, sender identity or approvals.
  Catalog sender references are limited to the approved primary identity.
  WhatsApp remains inactive and has no new activation path in this screen.

## Current scope: production only

The owner removed the requirement to mirror inbox state in preview. The current
configuration is `SUPPORT_INBOX_STORE_MODE=replit-production-only` in both
environments. The original cross-environment proposal below is historical,
not a prerequisite for this setup.

- Production uses the existing managed `DATABASE_URL` via the private support
  writer. Neither business database nor its ordinary permissions are replaced.
- Preview returns `production_only_paused`, does not open support connections,
  and cannot synchronize, send or read tickets even if stale mailbox rows or a
  remote secret exist.
- **No `SUPPORT_INBOX_DATABASE_URL`, restricted remote role, or manual marker
  insert is needed for production-only storage.** The explicit mode binds to
  the managed local production target. An empty identity table is allowed only
  in this mode; conflicting markers still fail closed. Original shared/remote
  modes continue requiring the approved marker. No startup DDL/data seeding is
  added.
- Existing support content and the historical cutoff are preserved. Production
  still needs its own reviewed mailbox binding, verified Gmail identity and
  fresh-scope decision before bounded read approval. Sending remains separately
  gated, including the migration safeguard.
- Settings saved in the workspace are not proof of the serving revision's
  configuration. No production deployment or live mailbox operation was
  performed by this task. Until the normal release is authorized, production
  writer/provider readiness and real ticket updates remain unverified.

Verification: isolated tests exercise native storage with an empty marker,
conflicting markers, inactive preview, existing permissions/schema failures,
mailbox scope fencing, fake-provider bounded sync and invitation safeguards.
Run the regression command below; it is not evidence of live Gmail reads/sends.

Rollback: revert the inbox mode setting through secure configuration and the
authorized release process; retain content and approvals. Do not fall back to a
development inbox, reconnect Gmail, replay communications or disable migration
protections.

## Approved mailbox identity

### One sender approval for explicit outgoing communications

The owner removed the duplicate sender-approval requirement for other explicit
application emails when the existing production administrator-invitation sender
is already approved. In `replit-production-only` mode, the app reuses that exact
connection configuration and freshly verifies the singleton connection and
`hola-go@u-storagelogistics.com` profile. It never reconnects or changes OAuth.

Readiness is read-only. The first explicit send can record an outgoing-only
runtime mailbox using the private support writer, preserving the canonical
historical cutoff, label and existing ticket evidence. It uses a fresh message
generation, leaves Gmail reading disabled, and does not rewrite business sender
configuration. Any existing runtime mailbox policy takes precedence, including
an explicit pause and controlled-recipient restrictions.

This reuses **sender** approval, not permission to read Gmail or replay queues.
Automatic intake/confirmation workers retain their separate general-release
checks. Staff authorization, reviewed recipients/content, exact send intent,
source-history checks, human takeover, migration guards and uncertain-delivery
handling remain enforced. Database write restrictions remain real blockers;
they must not be repaired by disabling business-pool protections.

- Default for all email communications configured in this platform:
  `hola-go@u-storagelogistics.com`, unless the owner explicitly indicates
  otherwise. A saved legacy sender selection is not an explicit exception.
  A different sending identity requires its own reviewed provider and
  authorization changes; this rule does not activate sending or change bindings.
- Provider-managed authentication emails remain independently configured.
  Their sender must be verified separately, not inferred from Gmail readiness.
- New licensed Workspace user with Gmail enabled: `hola-go@u-storagelogistics.com`.
- Display name: **U-Storage Go**.
- Primary address is both From and Reply-To. No aliases, personal accounts,
  Google Groups, old-account fallback or historical import.
- Mailbox selection is not permission for OAuth replacement, production
  activation, publication, intake or a real email test.

## Google checklist (owner actions)

1. Confirm the licensed user mailbox and domain Gmail MX records.
2. Keep recovery access under company control, enable two-step verification,
   and review Workspace third-party OAuth policy.
3. Authorize a **new** Gmail connection while signed in as this mailbox user,
   not an employee or the old account. Never put passwords or tokens in chat.
4. Allow `gmail.readonly` and `gmail.send`; profile access verifies identity and
   read authorization. A send scope and actual send/receipt are verified
   separately. No settings, modification or delegation scopes are required.
5. Verify SPF and DKIM. Review all legitimate business senders before introducing
   or tightening DMARC. Do not overwrite DNS or impose rejection automatically.
6. Give staff individual app accounts and communications permission. Optional
   native Gmail delegation does **not** authorize the app's API connection.
7. Do not forward all mail to a team group. Assignment belongs to the shared app inbox.

## Connection-switch impact preview

The attached old authorization is
`conn_google-mail_01M46SYGFRKM7WWZV3ZMVCBA6M`; this is an identifier, not a secret.
It is explicitly denied as a switch target and is never revoked by this app.

Connector metadata exposes this app's attached connection, **not a complete
list of other affected apps/environments**. Do not invent that list or assume
isolation. The owner must inspect the connection's usage in Replit's connector
management interface and supply the actual app names/environment bindings plus
reviewed evidence. Prefer a separate authorization and app-only binding.

The supported SDK currently routes Gmail by connector name, not by an explicit
connection id. The app therefore refuses ambiguous/multiple bindings and checks
both the singleton connection id and Gmail primary identity on every provider
operation. This is account fencing, not proof the connection manager can
isolate a switch. If separate authorization/binding is unavailable, stop for
explicit approval of the shared impact **before changing anything**. Do not use
a reconnect card for the old authorization merely to replace its account.

Before changing the app's connector binding:

1. Pause email dispatch and intake in Inbox settings.
2. Inventory old Gmail operations (pending, sending, review, accepted) and any
   original-site delivery ownership. No operations are replayed, reassigned or
   imported. The preview groups durable operations by state without reading mail.
3. Review affected app/environment names, new connection id, primary address,
   display name, cutoff, optional intake label and rollback procedure.
4. Obtain owner impact approval in a separate turn. The app's switch API does
   **not** authorize, replace, disconnect or revoke provider connections.
5. Owner uses the supported connector flow to attach only the approved new
   authorization to this app. Check development and production independently.
6. Apply the exact, unexpired app switch preview as a super admin. Identity is
   checked before config is committed. Read/send stay off. Primary sender paths
   and legacy sender config are updated, old aliases deactivated locally only,
   cursors reset, pending intents cancelled and ambiguous evidence retained.
7. Verify identity (read-only), then separately approve scoped intake.

The first cutoff must be a future instant within seven days when previewed.
Subsequent environment bindings must reuse that same reviewed cutoff and label,
even if the original instant has passed. The switch does not authorize changing
the shared intake scope or importing earlier history. Synchronization
uses that exact instant and the primary address; an optional Gmail label id
further narrows incoming messages. Sent messages from the primary address are
included even if they lack the incoming label. Spam/trash/drafts and messages
before cutoff are excluded before body retrieval. No labels/read state change.
Expired history cursors resynchronize only this same bounded scope/cutoff.

## Historical proposal: one inbox across development and production

### Historical prelaunch mode (not the approved live repair)

This was the original setup before publication. The owner has now confirmed
publication and approved the existing Replit production store as the support
target. Do not enable development-local mode as a live workaround.

`SUPPORT_INBOX_STORE_MODE=replit-development` explicitly selects the existing
Replit development database for inbox tables, without replacing `DATABASE_URL`
or adding an external provider. Apply schema only through the supported
development/task-merge flow on the approved clean-launch target, never the
restored source. Confirm the identity marker once schema is ready.

This mode permits local ticket controls but **cannot activate Gmail intake or
sending**, even with stale enabled mailbox rows. A production runtime rejects
this mode instead of silently opening an independent production inbox.
Do not configure it against the current restored source database or seed real
customer history. Disposable provider fixtures remain the verification method.

### After production storage exists

The owner chose **one shared inbox and ticket state**, not two independent
inboxes. Assignment, private notes, status and human takeover are shared.
Business databases, users, quotes and durable transport operations remain local
to their original environments.

- Keep databases inside Replit until volume justifies an external database,
  as the owner required. Do not connect a separate Neon account or provision
  an external PostgreSQL service.
- The authoritative inbox uses dedicated support tables in the approved
  **Replit-managed production database**. This is shared inbox data, not a
  replacement or replication of either environment's business database.
- Only after target approval, set `SUPPORT_INBOX_STORE_MODE=replit-production`.
  Production uses its managed database connection for support tables and ignores
  any remote inbox connection secret. Development requires
  `SUPPORT_INBOX_DATABASE_URL`, provided through Secrets, pointing to that same
  approved Replit-managed production database. Never replace `DATABASE_URL`,
  copy production customer data into development, or fall back to a local inbox.
- Review the storage transition explicitly. Development preview records,
  mailbox approvals, pending sends and cursors must not become live production
  data or be replayed. Use a fresh approved cutoff and separate runtime Gmail
  approvals. Creating production storage is not approval to activate email.
- Replit development databases are app-isolated, so a development connection
  cannot serve as a cross-environment shared store. Replit's documented production
  PostgreSQL connection can be used by compatible clients. Confirm the approved
  database in the original app's Database tool; do not infer it from the fork.
- The identity marker is required before any inbox query. Use a support-only
  database role for the remote connection where available; do not give staff SQL
  credentials. Shared storage approval does not grant email activation approval.
- Disposable fixtures are distinct from live shared-store verification.
  Consult the investigation record below for actual target/configuration
  evidence; a configured binding is not activation or successful synchronization.
- Gmail authorization, verification, read/send flags, generation and cursor
  are still **separate per runtime environment**. Neither environment borrows
  the other's approval. Both workers deduplicate against common Gmail message
  identities and use one common dispatch/sync/handoff lock.
- Production / Development / All / Unclassified filters use **message source**,
  never the environment viewing the inbox. Mixed threads appear under both
  relevant filters; opening them keeps the full chronology.
- App-created emails carry a source header. That header is trusted only on
  actual Gmail SENT mail from the verified primary mailbox; customer-supplied
  headers cannot select an environment. Incoming messages follow known RFC
  parents in the same Gmail ticket. Ambiguous mixed-thread messages and
  untagged native Gmail mail stay unclassified until staff explicitly classifies
  unknown messages. Classification never rewrites a known origin.
- Staff and business entity links are environment-namespaced. Equal UUIDs or
  email addresses in two business databases do not identify the same person
  or quote. Foreign-environment quote/contact links are labeled and not looked
  up in the current business database.
- Staff directories retain recent authorized membership snapshots for assignment,
  not authentication grants. Reading or changing tickets always checks the
  current app's live communications permission, regardless of assignee.
- Stable send identities are fenced across generations. Reauthorization,
  switching or resuming does not promote prior pending/ambiguous intents.
  Original accepted evidence can be returned without a second provider send.

## Schema and runtime

Schema is exported through `shared/schema.ts` for isolated fixtures and managed
schema tooling. The normal task-merge/release process owns Replit-managed schema
changes. The SQL files describe the schema and support disposable fixtures;
they are not scripts to execute directly against managed production.
The owner must approve the authoritative target and confirm its
`support_store_identity` marker through the Database tool once schema is ready.
Never run DDL at production startup or against restored source/customer databases. All support tables are excluded
from restored fresh-launch data; authorizations/activation approvals cannot be
copied into a new environment.

## Historical shared-store investigation

Owner approval covers storage only: the existing Replit-managed **Production**
database attached to this app, production-local/development-remote storage,
the identity marker, secure development binding, and a narrow support writer.
It does not cover deployment, connector changes, intake, sending, history import
or changing the historical shared cutoff.

Evidence obtained read-only:

| Area | Workspace / preview | Production |
| --- | --- | --- |
| Publication | Not evidence of deployed behavior | Replit reports successful public autoscale build at `https://u-storage-go.com.mx` |
| Gmail connectivity | One available attached connection; profile primary address matches `hola-go@u-storagelogistics.com`; no message reads | Not checked from the published runtime |
| Storage configuration | Storage mode saved as `replit-production`; development remote secret still missing at inspection | Storage mode saved as `replit-production`; not proof the running revision has picked it up |
| Managed support schema | No local live-store fallback allowed | Read replica reports all nine support tables and expected columns in `public`, database `neondb`, owner `neondb_owner` |
| Store identity | Cannot reach the approved target without the secure binding | Identity table exists but is empty: marker approval must be applied by owner |
| Mailbox approval | No preview approval was copied | Only `email:shared` exists; neither runtime approval row exists; shared row read/send off, no verified identity |
| Existing content | Not copied or inspected | Counts only: one ticket, one message, zero private notes, zero switch previews; preserve all records |
| Intake scope | Not approved | Shared row has historical cutoff `2026-10-27T21:07:35.736824Z`, no label; not a fresh approved scope |
| Support permissions | Narrow writer implemented; ordinary business pool unchanged | Metadata: support tables owned by inspection role, no RLS or custom triggers; actual deployed writer/remote role not yet verified |
| Read synchronization | No live synchronization authorized or run | No live synchronization authorized or run |
| Sending | Shared `MIGRATION_MODE=true` retained; no test sends | Runtime outbound guard not independently observed; no sends authorized or performed |

The database name and owner are not globally unique target identifiers.
The target is the original app's **Database → Production** selection obtained
through the managed production read-only mechanism, not a database guessed
from a hostname or task-fork environment. Confirm the connection belongs to
that exact selection before supplying it. Do not share its connection string
in chat or commit it.

### Superseded shared-store owner actions (not required for production-only)

1. In that exact approved Production database, confirm the empty identity table,
   then add the single identity record through the Database tool:
   `INSERT INTO public.support_store_identity(id) VALUES ('ustorage-go-support') ON CONFLICT DO NOTHING;`
   This is owner-applied data setup, not production DDL or an agent migration.
   Do not run the historical schema SQL files against production.
2. In Secrets, supply development-only `SUPPORT_INBOX_DATABASE_URL` using the
   approved managed production connection, preferably a support-only role.
   The role needs SELECT on all nine support tables; INSERT on all except the
   identity marker; UPDATE on mailboxes, switch previews, tickets, messages
   and staff; DELETE only on sync exclusions. The runtime needs no UPDATE or
   DELETE privilege on private notes or audit history. It must not inherit business-table
   privileges. Availability/provisioning of that restricted role remains to be
   confirmed through supported owner database controls; do not silently use a
   broad credential. Do not put a remote secret in production or replace
   either business `DATABASE_URL`.
3. Merge/release changes only through the separately authorized normal process.
   This task does not publish. Saved production settings are not running-build
   evidence. The private production support writer does not remove the ordinary
   business pool's read-only startup setting. Readiness probes use only
   metadata/zero-row reads; privilege checks cannot prove a commit.
4. Review each runtime's connector impact and stored binding separately through
   the existing switch-preview/owner approval process. Do not reconnect a
   healthy Gmail account. The historical shared scope conflicts with choosing
   a fresh common cutoff; resolving it requires an explicit global scope review
   preserving existing evidence, not editing it as part of this storage repair.
5. Only after scope/binding and identity approvals, obtain explicit bounded read
   approval per runtime. Keep sending off and transactional policy paused.
   A controlled-recipient send/automated-send → customer-reply → human-reply
   test and any release of outbound safeguards require separate authorization.

### Reproducible read-only checks

Run against the original app's managed Production selection (replica evidence,
not a write test):

```sql
SELECT current_database(), current_user, pg_is_in_recovery();
SELECT id FROM public.support_store_identity;
SELECT id,address,environment,connection_id,cutoff,label_id,read_enabled,
       send_enabled,verified_at,last_synced_at,sync_error
FROM public.support_mailboxes ORDER BY id;
SELECT table_name,column_name FROM information_schema.columns
WHERE table_schema='public' AND table_name LIKE 'support_%'
ORDER BY table_name,ordinal_position;
```

With ordinary signed-in communications access, inspect
`GET /api/admin/email-inbox/status` independently in each runtime. `storeReady`
now checks schema columns, marker, table privileges and connection read-only
state rather than trusting configuration existence. Failures have specific
storage codes and never establish that Gmail credentials are broken.
The Gmail status inspection checks connection metadata and primary profile only;
stored identity verification in mailbox status is not a fresh provider check.
Never bypass authentication to obtain published evidence.

Isolated regression command (fake Gmail, disposable database, not live proof):

```sh
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs server/services/gmailConnectionStatus.test.ts server/services/supportInbox.db.test.ts server/platformInvitationsExisting.integration.test.ts server/platformInvitationOnly.integration.test.ts server/supportInboxSettings.browser.test.ts
```

Rollback storage access by removing the new support mode/binding settings and
restarting only through the authorized runtime flow. Retain support data,
marker, evidence, cutoffs and approvals. Do not restore an old Gmail sender,
replay pending work, revoke authorizations, copy preview state into production,
or disable global migration protections.

An existing isolated support fixture can be upgraded manually after its exact
target/marker is checked. Restart is not migration and must not reset accounts,
cutoffs, cursors or sender approvals.

Email sync is an explicit bounded job:

- Staff manual refresh: `POST /api/admin/email-inbox/sync`.
- Scheduled external invocation:
  `POST /api/internal/workers/email-sync`, authenticated with
  `x-worker-authorization: Bearer <workspace worker token>`.
- Reuse the existing secure `WORKER_INVOCATION_TOKEN` authorization; obtain/set a missing token
  through workspace Secrets. Do not put it in source or chat.
- Schedule externally at a reviewed cadence (for example every minute) when
  activating production. There is no always-alive interval dependency.
- One small page per invocation, mailbox advisory lock across instances,
  persisted bootstrap/history pagination, deduplication, freshness/error and
  backoff state. Overlap cannot dispatch/switch/sync the same mailbox concurrently.
- Intake has its own owner gate independent of the outbound migration guard.
  Until approval, it is disabled even when credentials exist.

## Controlled round-trip and general release

`MIGRATION_MODE=true` still prevents real sends. Do not disable it for development
tests; disposable provider fixtures can test behavior without credentials.
Live approval belongs to the owner and deployment/cutover process.

1. Owner names an external controlled recipient and approves sending/intake,
   exact generation/cutoff, and the transactional notice policy.
2. Enable only that controlled recipient; other addresses fail closed.
3. Send an automated notice (with a fresh operation identity) from the approved
   mailbox. Gmail **acceptance** is not delivery or reading.
4. Owner confirms external receipt, primary Reply-To routing, and sends a
   customer reply. Synchronize it into that Gmail thread.
5. Staff reviews reply/reply-all recipients and explicitly sends a human reply.
   Verify receipt and the same subject/Gmail thread/RFC references externally.
6. Check a message sent from native Gmail syncs without duplication.
7. Record owner evidence. General-recipient release is a separate super-admin
   approval requiring system acceptance, customer receipt-in-mailbox and human
   acceptance in the same conversation. It is not automatic.

Until these approvals, fixture evidence is not a claim of real Gmail behavior.
Current live authorization, sharing scope, external scheduler, delivery,
customer receipt/reply routing and production UI remain **unverified**.

## Ticket and delivery rules

- Customers do not need an app account. Only authorized communications admins
  access message content, private notes, assignments, recipients or downloads.
  Explicit contact/quote links require their respective module permissions;
  matching an email address never grants mailbox ownership.
- Ticket identity is `(mailbox, Gmail thread)`, never subject/address matching.
  Origin distinguishes customer, human app reply, system automation and native
  mailbox sends (unknown staff provenance). Timeline stores acceptance ids.
- Incoming mail is rendered only as plaintext; scripts/styles/HTML and remote
  tracking images are never mounted. Downloads are limited, authenticated,
  no-store, sandboxed attachment responses, not inline HTML.
- Private notes have separate storage and no send path.
- Human send captures recipients, parent message and stable intent. Repeated
  submission of that intent returns existing evidence, not another send.
- Takeover and queued conversational work are checked at dispatch under the
  same mailbox lock; affected pending work is cancelled. Mandatory transactional
  notices follow the explicitly approved `allow`/`pause` policy separately.
- No AI email replies or historical automation replay are implemented.
- Unknown acceptance/local-write failures remain review. Only exact stable
  local RFC identity on Gmail SENT evidence can reconcile them; no blind resend.

## Rollback

Pause this app's intake and sends. Keep message/operation evidence; do not delete
the old mailbox or revoke shared authorizations. Restore only an explicitly
approved **new-mailbox** binding and bump its generation through a fresh preview.
Reset cursors without widening cutoff. Never reactivate old-account sends,
promote old queues, or infer delivery from acceptance.
