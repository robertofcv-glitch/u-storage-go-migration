# Dedicated email inbox: setup and approval gates

## Approved mailbox identity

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

## One inbox across development and production

### Before the first release

The owner confirmed the app is unpublished and has no production database.
Do not request a production connection string as a prelaunch prerequisite.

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
- The code has been implemented against disposable fixtures. The live shared
  store is **not configured**, so connecting it remains a setup gate, not an
  implicit production activation.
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
