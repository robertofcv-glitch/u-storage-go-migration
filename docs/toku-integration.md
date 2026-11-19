# Toku México — integration and controlled activation

## V1 account configuration

V1 is admin-created payment links, payment/link monitoring, and the Payments
ledger. Checkout is hosted by Toku; there is no embedded card form, card-data
API, wallet, CoDi or CLABE setup in V1. Stripe remains unchanged.

Public settings prepared for this account:

```text
TOKU_ACCOUNT_ID=acc_aO9w4Qse5xnnUUsw9h4GWCHLEZyVep-p
TOKU_ENABLED_METHODS=card,transfer_mx,cash_mx
TOKU_HOSTED_ORIGINS=https://selfstorage.trytoku.com
TOKU_EMBEDDED_APPROVED=false
TOKU_SMS_WHATSAPP_ENABLED=false
```

`TOKU_API_KEY` and `TOKU_WEBHOOK_SECRET` belong only in Replit Secrets.
`TOKU_ORGANIZATION_ID` is **optional**: the public API uses `x-api-key`;
`x-org-id` is for the PCI card-data API, which V1 does not use. If an organization
ID is explicitly configured, payment correlation still checks it. The single
collection account needs no `TOKU_ACCOUNT_KEY` / `x-account-key`.
`TOKU_FLOW_NAME` is **optional**; blank/whitespace means omit `flow_name` and use
Toku's default flow.

The create-link form offers **Tarjeta**, **Transferencia SPEI**, and **Efectivo**.
Leaving its method selection empty explicitly sends these configured V1
methods, not an unrestricted empty provider filter. Copy link is the default;
email is also available. SMS/WhatsApp stay hidden and server-blocked unless
`TOKU_SMS_WHATSAPP_ENABLED=true` AND the requested channel is listed in
`TOKU_DELIVERY_CHANNELS`. Dispatch rechecks this setting, including queued work.
Changing a prepared operation's payload/configuration still requires a new
review; old simulations never become live.

The Payments setup card makes **no provider calls**. It reports key presence,
account ID presence, locally retained webhook registration evidence, webhook
secret presence, migration pause off, and outbound approval plus activation
evidence. Presence is not a live provider connectivity test or proof of an
endpoint's current status.

### Owner setup checklist — separately approved live actions

1. Add `TOKU_API_KEY` through Replit Secrets. Do not paste credentials in chat.
2. Review the prepared changes and any database-guard prerequisites before
   separately approving a release. This implementation does not turn on
   `TOKU_OUTBOUND_APPROVED` or set `TOKU_ACTIVATION_EVIDENCE`, and does not alter
   `MIGRATION_MODE`.
3. Once the approved code is available in the published app, an active
   super-admin with Payments access can choose **Registrar webhook** and confirm
   the real provider action. The action uses `POST /webhook_endpoints`, subscribes
   to the existing nine event types, and is blocked in development and while
   any runtime activation gate is closed. Registration does not require the
   webhook secret to exist yet. It neither contacts customers nor releases old
   operations.
4. The verified public callback for this project is
   **`https://u-storage-go.com.mx/api/webhooks/toku`**. The public deployment URL
   was obtained from publishing metadata; runtime constructs it only from the
   explicitly configured canonical origin/redirect allowlist, never request
   headers. Its public visibility permits provider callbacks.
5. The registration secret is shown **once**, only in the successful response
   to that super-admin action. Save it as `TOKU_WEBHOOK_SECRET` in Replit Secrets,
   then dismiss it. No database, audit record, cache, toast or log retains it.
   An interrupted response can lose that one-time view: inspect/rotate the
   endpoint secret securely in Toku rather than creating duplicate endpoints.
   Repeating a confirmed registration returns the endpoint ID without its secret.
   An uncertain registration is held for review, never blindly retried.
6. After separate activation approval, create a new minimal link with a short
   future expiry, copy it, approve its exact operation in the existing detail
   panel, and verify the guarded worker creates one session. Open the branded
   URL and confirm Toku-hosted checkout at `selfstorage.trytoku.com/checkout`.
   Use an owner-approved real payment only; Toku has no sandbox.
7. Confirm the resulting transaction, method, amount, fee and status in
   Payments and its linked quote. Browser return URLs and invoice/list status
   alone never establish payment. Test missed-webhook API recovery separately
   only after its evidence guard is installed and approved.

Named isolated suite: **`npm run test:toku-v1`**, separate from the Run button.
Synthetic tests do not prove real-account API permissions or settlement.

## Release status / Estado de lanzamiento

This is a separate provider in **Pagos / Payments**, alongside unchanged Stripe
management. It is NOT a production cutover. Toku has a **single production
environment, no sandbox**. Development verification uses only disposable local
data, synthetic transports and browser fixtures. **No production Toku requests,
charges, refunds, CFDIs or customer messages were used for verification.**

Missing `TOKU_API_KEY`, `MIGRATION_MODE=true`, absent outbound approval or incomplete
account configuration blocks **all** provider reads/writes, reconciliation,
messages and live checkout. Simulations have no provider IDs or payable URLs.
Application email/SMS/WhatsApp transports are never invoked by this module.

Credentials alone do not release operations. `dry_run` intent identity is
immutable. Old simulations and quarantined events never automatically replay.
Create a new, reviewed request for current business intent after release;
do not relabel a historical simulation as live.

## Pinned sources and contract (checked 2026-10-15)

API version header: **`x-api-version: 2026-10-08`**. Base URL:
`https://api.trytoku.com`. All calls are server-only through the allowlisted
adapter. Every call uses `x-api-key`. Optional `x-account-key` is a separate
account credential, NOT the public account identifier. Mexico country is the
`mx` path segment for checkout sessions; do not invent a global country header.

Official, versioned OpenAPI and guide sources:

* [Index](https://docs.trytoku.com/llms.txt)
* [Versioning](https://docs.trytoku.com/reference/versionamiento)
* [Headers](https://docs.trytoku.com/reference/headers-y-convenciones)
* [Create session](https://docs.trytoku.com/reference/open_checkout_session_endpoint)
* [Get session](https://docs.trytoku.com/reference/get_checkout_session_endpoint_v2)
* [Expire session](https://docs.trytoku.com/reference/expire_checkout_session_endpoint)
* [Transaction](https://docs.trytoku.com/reference/get_transaction)
* [Transaction fees](https://docs.trytoku.com/reference/get_transaction_fees_public)
* [List transactions](https://docs.trytoku.com/reference/get_public_transactions)
* [List invoices](https://docs.trytoku.com/reference/list_invoices)
* [Refund](https://docs.trytoku.com/reference/refund_transaction_public)
* [List billing documents](https://docs.trytoku.com/reference/get_billing_document)
* [Webhook signing](https://docs.trytoku.com/docs/webhooks)
* [Event schemas](https://docs.trytoku.com/reference/transaction-success)
* [Embedded form](https://docs.trytoku.com/docs/checkout-form)
* [Embedded integration](https://docs.trytoku.com/docs/checkout-form-integracion)
* [Connection/IPs](https://docs.trytoku.com/reference/conexion-y-ambientes)
* [CFDI](https://docs.trytoku.com/docs/cómo-funciona-la-integración-de-facturación-cfdi)

The executable contract is in `shared/toku.ts`, `server/services/toku/adapter.ts`,
`links.ts`, `webhooks.ts` and synthetic tests. Public reference notes in
`docs/toku-reference/` are documentation only, not credentials or live responses.

### Endpoint/identity pin

| Operation | Contract |
|---|---|
| Create full-payment debt | `POST /mx/checkout-sessions`, `mode: PAYMENT` |
| Read session | `GET /mx/checkout-sessions/{id}` |
| Expire session | `POST /mx/checkout-sessions/{id}/expire`, 204; terminal session may return 409 |
| Verify money | `GET /transactions/{id}` aggregate: `transaction`, `customer`, `payment_intents` |
| Snapshot fee evidence | `GET /transactions/{id}/fees`; fee model is calculated from current provider account configuration, not an independent bank statement |
| Verify invoice | `GET /invoices/{id}` |
| Reconcile | `GET /transactions` numbered page/page_size; `GET /invoices` next_cursor/page_size |
| Refund | **`POST /refund/transaction`**, explicitly non-idempotent |
| Verify CFDI metadata | `GET /billing-documents?id_invoice=…&limit=100&offset=0` |

Create body uses `billing_data.id_account/amount/currency`; `customer_data`
contains external identity/name/mail/phone_number; `invoice_data` uses
**`currency_code`**, amount, product_id and invoice_external_id, disables
automatic payments and sets expiration with `VOID`. It also sets
`allow_partial_payment:false`, `expiration_datetime`, `redirection_data`,
   `unique_external_id`, optional `flow_name`, `skip_message_trigger` and, only for explicit
supported delivery, `communication_channel` (`mail`, `sms`, `wsp`).
Response identity is **`id_checkout_session`**, not `id`.

Amounts sent to create/refund are MXN **major units**, not cent integers.
Local arithmetic is exact bigint minor units and decimal strings. Additional
provider decimal precision is accepted only when it is zero, never rounded.

Provider-side empty `allowed_payment_options` means no filtering. V1 does not
send that unrestricted value: it sends the selected or all configured V1
methods (`card`, `transfer_mx`, `cash_mx`). Older method identifiers remain
readable as historical evidence, but are not selectable for new V1 operations.
An invalid configuration fails closed; there is no alternate-method fallback.

Copy is the default and suppresses provider messaging. Reusing a session's
`unique_external_id` does **not** resend a message. No separate, documented
channel-resend contract was verified for this setup, so resend remains
actionably unavailable; it does not recreate debt or extend expiration.
Initial delivery is a provider best-effort request, not proof of delivery.

## Secure setup (production-only, with owner approval)

1. Recheck Replit's integration catalog before requesting credentials. At
   implementation time no Toku connector was available.
2. In Build mode use the secure Secrets flow for `TOKU_API_KEY` and
   `TOKU_WEBHOOK_SECRET` (and `TOKU_ACCOUNT_KEY` only if Toku requires an account
   credential). Never paste them into chat, source, browser configuration,
   screenshots, persisted previews or logs. No `VITE_*` Toku secret.
3. Configure the required public `TOKU_ACCOUNT_ID` and `TOKU_ENABLED_METHODS`
   using the V1 values above. `TOKU_ORGANIZATION_ID` and `TOKU_FLOW_NAME` are
   optional, not activation prerequisites. Copy/email are available; SMS and
   WhatsApp require the separate boolean flag and channel allowlist above.
4. Obtain the verified published deployment URL through the deployment setup.
   Set `TOKU_CANONICAL_ORIGIN` to its exact HTTPS origin and include it in
   `TOKU_REDIRECT_ORIGINS`. No request Host or guessed development URL is used
   for provider redirects. Set `TOKU_HOSTED_ORIGINS` to exact Toku checkout
   origins confirmed for this account. Set `TOKU_DOCUMENT_ORIGINS` separately
   for safe PDF/XML links. Unlisted origins are blocked.
5. Confirm the published checkout domain with Toku. Keep
   `TOKU_EMBEDDED_APPROVED=false`. V1 never returns embedded-card configuration
   or loads a card SDK, even if that old flag is changed. The branded page uses
   a same-origin hosted redirect which revalidates payable state, then allows
   only the configured Toku origin and `/checkout` path. Keep analytics/session
   recording off `/pay/toku/*`.
6. Register `POST {verified-published-origin}/api/webhooks/toku` with explicit
   **`webhook_version: 2026-10-08`** and these nine event types:
   `transaction.success`, `transaction.failed`, `transaction.refund`,
   `invoice.paid`, `invoice.voided`, `checkout_session.accessed`,
   `checkout_session.expired`, `chargeback.status_update`,
   `billing_document.created`. Confirm each event schema with Toku for the
   account before enabling operations.
7. Separate owner-reviewed release from setup. This task does not change
   `MIGRATION_MODE`. Future approved release must independently configure
   `TOKU_OUTBOUND_APPROVED=true` **and** `TOKU_ACTIVATION_EVIDENCE`. These gates
   are checked at execution, not just queue creation. Each live create/expire/
   refund intent additionally needs active super-admin review of its exact
   payload hash with written evidence in link details. Refund confirmation
   alone is not that release approval.

## Webhook security and financial authority

Bounded raw body (256 KiB); rate limiting; strict `Toku-Signature` header:
`t={unix-seconds},s={64-hex-HMAC}`. Signature:
**HMAC-SHA256(secret, timestamp + "." + event.id)**. This is not Stripe-style
raw-body signing. A valid event ID does not authenticate other financial data.

Receiver policy accepts up to **three hours of age** and no more than five
minutes of future clock skew, plus durable event-ID and transaction-ID
deduplication. Toku retries immediately and after 1, 10, 30 and 60 minutes
(roughly 1h40m total); re-signing of retries is not documented. This window
supports legitimate retries without removing authentication. Stored authenticated event
replays are never treated as new payments. Changed bodies with an existing
signed event ID retain the original and create a safe conflict-review record.
Unsigned IDs never enter deduplication storage.

Ingress has no provider call, a 5-second database lock timeout and 15-second
statement timeout, safely below Toku's 120-second acknowledgment deadline.
Authenticated original JSON, hash, signature timestamp, receipt timestamp,
event type and processing/retry state are committed **before** acknowledgment.
Persistence failure returns failure, allowing redelivery. Unknown valid types
remain visible without endless retry. Secrets and raw bodies never enter
application logs, DTOs or CSV. Raw payloads contain PII: limit database access
to approved operators, use encrypted backups, and obtain a retention policy
before production. Deletion requires a separately reviewed retention operation,
not ordinary admin CRUD. All admin reads/mutations are audited.

Runtime-blocked intake stores `quarantined` evidence and does **not** query Toku
or mutate finances/stages. Review/replay is a separate approved operation, not
an automatic consequence of adding a key.

Processing reads authenticated resources and correlates exact account, optional org,
customer, session/invoice, MXN amount and immutable offer revision. Transaction
and invoice events cannot double count. Accessed/COMPLETED/browser callbacks
do not establish settlement. `invoice.paid` without transaction evidence
requests replay instead of inventing another receipt. Full, timely, current
offer receipts use the existing acceptance/finance contract; partial, stale,
overpaid, late or closed offers retain funds in reconciliation. Customer
acknowledgment remains required by the upstream quote contract. Original paid
receipts are not erased by expiry, voids, refunds or chargebacks. Reversals are
separate financial evidence, with finance review rather than silently resetting
an operational service.

## Network allowlists (verify again before production)

From the official connection reference checked 2026-10-15:

* **API egress destinations:** `34.136.254.4`, `34.57.239.254`.
* **Webhook ingress sources:** `104.154.245.89`, `34.172.19.54`,
  `34.31.115.250`, `35.226.213.73`, `34.171.79.203`, `34.67.45.238`,
  `35.202.151.97`, `136.113.249.93`, `34.31.185.0`, `34.68.121.33`,
  `34.63.217.155`.
* **Additional documented proxies:** `52.5.142.59`, `34.226.132.221`,
  `52.54.43.157`.
* **Geo-restriction additions:** `34.9.136.215`, `34.121.34.90`.

These are different directions, not interchangeable lists. Configure trusted
edge/network rules; do **not** trust client-supplied X-Forwarded-For. Application
authentication remains HMAC plus independent provider resource verification,
not an invented IP check behind Replit's proxy.

## Operations / Runbooks

* **Migration:** `0021_toku_payments.sql` is additive; excludes all Toku data
  from fresh-launch copying. Includes immutable-intent/event/ledger guards and
  extends existing receipt/refund guards without weakening manual finance.
  ORM schema export omits triggers: apply the reviewed migration explicitly
  under the normal release process. Preview applies it only to the existing
  marked disposable launch rehearsal database.
* **Worker:** one exclusive worker, bounded minute interval, restart-safe
  operation/event state, backoff and retry limit. State is persisted before
  dispatch. Crash/timeout/ambiguous acceptance parks in `review`, never blind
  retry. Only an explicit 429 on idempotent create is retryable automatically.
  Reverify current quote/revision and release status immediately before send.
  Manual worker invocation is permissioned and does not bypass approval.
* **Ambiguous acceptance:** inspect operation ID/hash and provider identity
  via approved tools. Ask Toku to locate the original operation. Never mint
  a new request or resend a non-idempotent refund because the UI timed out.
  Resolve through a reviewed repair/replay; no bulk “retry all” control.
* **Reconciliation:** two bounded list pages per worker pass, 50 rows/page,
  transaction date overlap 48h, durable numbered/cursor checkpoints and
  provider backoff. Invoices use their documented cursor contract. Lists only
  queue discrepancies; a paid invoice alone never marks payment.
  The owner approved API-detail recovery: at most three queued transactions per
  pass are re-fetched along with fees, checked against exact local account,
  customer, session, amount, currency and current offer, and processed under the
  same locked settlement rules as webhook receipts. Transaction identity makes
  a later real webhook idempotent. Provenance is `toku_api_recovery`, never a
  fabricated signed event. Partial/excess/late/stale or mismatched evidence
  remains in review. The runtime makes **no schema changes** and recovery stays
  blocked unless the separately approved database evidence guard supports it.
  Reconciliation's 48-hour overlap is not a historical backfill; no backfill is
  authorized by this preparation.

### Prepared API-recovery guard

`migrations/0089_toku_api_recovery_guard.sql` is prepared for a **separately
approved target installation**. It has only been exercised against disposable
synthetic databases; it is not installed by application startup or a build hook.
No managed development, restored-source or production database is modified by
the isolated test suite.

The update extends only the existing Toku-evidence branch of
`guard_quote_receipt()`, preserving the installed human-finance authority,
receipt immutability, timing, historical-payment and duplicate/excess-funds
checks. A recovery receipt needs a matching persisted transaction and a
`transaction_recovery` record with the exact provider/customer/account/session,
amount, currency, fee and effective timestamp. The recovery record is separately
protected against editing, reopening or deletion; it is not a signed event.

The installer is atomic, has bounded lock/statement timeouts, is repeat-safe,
and rejects an unrecognized existing provider guard rather than overwriting
it. Recovery readiness also requires both receipt enforcement and recovery
evidence protection to be present and enabled. Publishing application code
alone does **not** install the changed function or new trigger.

For a later release: obtain explicit approval for the named database target
and manual guard installation, verify these protections on that target, then
obtain the separate live-call/activation approval. This preparation is not
permission to perform any of those actions. Keep owner-operated SQL steps out
of the normal payment workflow.
* **Refunds:** active super-admin + Payments permission + explicit customer,
  amount, reason and remaining-balance confirmation. Linked quotes additionally
  require an approved cancellation/policy ID with unused refundable amount.
  Reservations serialize both quote-wide and transaction-wide. Provider method
  eligibility is final; a declined/unsupported cash/SPEI/wallet/card refund is
  shown as failed/review, never simulated success. Toku native refund
  idempotency is NOT assumed. Pending/API success is not completed refund;
  only verified transaction reversal settles it. Do not retry ambiguous calls.
* **Analytics:** local indexed evidence only, no provider calls on page load.
  Default excludes dry runs. UTC storage; calendar filters/display
  `America/Mexico_City`, end-date exclusive next local midnight. Gross receipts,
  completed refunds, chargebacks and net are separate. Approval/failure rate
  denominator is terminal succeeded+failed payment attempts, excluding reversals,
  pending and initialized attempts. Average ticket = gross / succeeded count.
  CSV matches filters, has bilingual headings, formula injection escaping,
  decimal money and no tokens/raw events/unnecessary fiscal fields.

## CFDI foundations — NO issuance

`CFDI_ENABLED` defaults false and the orchestration seam fails closed even if
the environment flag changes. No historical auto-issuance. Disabled
emit/cancel/credit-note controls explain **Pendiente de configuración de
Facturama / Pending Facturama setup**. Ordinary payment intake does not need
fiscal setup.

Captured fiscal data includes RFC, razón social, régimen fiscal, código postal
fiscal, uso CFDI, billing email, wants-factura and público-en-general. Validation
uses catalog-compatible shapes, **not online SAT verification**. Document
snapshots are immutable; provider-created documents can be displayed with
allowlisted authorized PDF/XML links while issuance remains off.

Future approved implementation may orchestrate `POST /customer-billing-data`,
`POST /invoice-billing-data` and `POST /billing-documents/pue` after verified
successful payment. Prerequisites: issuer RFC; contracted Facturama account and
folios; current SAT catalogs; issuer CSD `.cer`, `.key` and password through
approved secure setup only; explicit owner activation review. **Do not request
CSD files/password now**, or issue/cancel/stamp/credit-note anything in this task.

## Verification and remaining production-only checks

Run `npm run check` and `npm run test:toku-v1` (and build when release checking).
Tests use synthetic credentials/providers and disposable databases; specialized
fixtures do not prove real Clerk login or Toku production acceptance.

Production-only prerequisites remain intentionally unexecuted: actual key
permissions, provider-side account/method/channel checks, real registration,
webhook delivery, payment settlement and API recovery, provider-eligible refund
policies, edge allowlists, retention review, database-guard installation and
owner outbound activation. Public account/hosted-origin settings were prepared
from owner-provided identifiers and verified deployment metadata, not from a
live provider test. Never claim real-account acceptance from synthetic checks.

The workspace's existing `dev:launch` preview requires its separately prepared
private setup-only dataset/rehearsal receipt and loopback PostgreSQL; never use
the restored source as a fallback. Component browser fixtures verify the real
payment UI in isolation, not a real signed-in Clerk session. This V1 check
started the normal preview and inspected the public checkout error state;
admin setup/registration/checkout behavior was checked with synthetic browser
fixtures. A platform role-guard installation warning remains in normal preview
startup and is not evidence of a Toku/provider failure.

## Quote-scoped final-offer requests

Final review now requests a managed, copy-only link **after** immutable revision
preparation. The quote-management endpoints
`POST /api/admin/quotes/:quoteId/final-offers/:offerId/payment/{request,bind,recover}`
require quote module and quote-management permission plus same-origin JSON.
Their body is `{ expectedVersion }`; amount/customer/deadline, operation identity
and methods are derived on the server, not caller-supplied. They do not expose
the provider URL, grant Payments access, execute a worker, approve operations
or authorize refunds. Finance approval remains in the existing Payments flow.

One debt and create-operation identity survive reloads and partial failures.
`recover` only reads matching local durable provider acceptance and a persisted
open session; it makes no provider call and cannot reconstruct an unknown debt.
Simulation intents remain simulations after configuration changes.

The one-time binding manifest selects separately retained outgoing PDFs and the
authorized branded checkout path. Customer checkout/PDF/email agree on this
revision. Managed public checkout stays non-payable until verifiable email
acceptance; manual WhatsApp sharing does not unlock payment or establish Sent.
Runtime/account/origin holds, deactivation, cancellation, expiry and supersession
close payment access without replacing immutable terms or URLs.

Migration `0028_final_offer_payment_binding.sql` must be included in the approved
additive release. No source or production migration, live Toku call or real
customer send is authorized by these synthetic implementation checks.
