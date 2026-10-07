# U-Storage Salesforce Lead Mirroring

Leads captured with `partner=u-storage` (from the U-Storage landing page or embed) are mirrored to U-Storage's Salesforce CRM as **Lead** records.

## How it works

The integration uses a durable **outbox pattern** so lead capture never depends on Salesforce being reachable:

1. When a u-storage quote is created (or a partial quote is updated), the lead is mapped to a Salesforce Lead payload and stored in the `crm_outbox` table with status `pending`. This step never blocks or fails lead creation. The payload contains a complete, persisted `moveContext`: service mode, direction, branch ID/external ID, brand, name, canonical address, Google Place ID, and quote/eligibility context. Branch details are never reconstructed from the live catalog.
2. A background worker (runs every 60 seconds) delivers pending entries to Salesforce:
   - **Credentials configured** → entries are POSTed to `/services/data/v59.0/sobjects/Lead`. On success the entry becomes `sent` and stores the Salesforce record ID.
   - **No credentials (dry-run mode)** → entries are marked `dry_run` with the full payload preserved. Nothing is lost; once credentials are added, the worker automatically picks up all `dry_run` entries and delivers them for real. No code changes needed.
3. Transient failures (5xx, network, 401/408/429) retry with exponential backoff: 1 min, 2 min, 4 min … capped at 60 min, up to 8 attempts. Permanent failures (validation/mapping 4xx errors) are marked `failed` immediately.
4. Repeated saves of the same partial quote refresh the queued payload instead of creating duplicate entries. A quote that has already been `sent` is not re-sent. Retries deliver the exact payload snapshot stored in the outbox; changes to branch catalog data cannot alter an already captured handoff.

## Statuses

| Status | Meaning |
|---|---|
| `pending` | Waiting for delivery (or retry after a transient error) |
| `dry_run` | Recorded without credentials; auto-delivers once credentials arrive |
| `sent` | Delivered; `external_id` holds the Salesforce Lead ID |
| `failed` | Retries exhausted or permanent error; admin can retry manually |

## Credentials needed from U-Storage

The service checks for credentials in this order:

### Option 1: Replit Salesforce connector (preferred)
Connect the U-Storage Salesforce org through Replit's integrations panel (Salesforce connector). The service auto-detects the connection — no secrets to manage, tokens refresh automatically.

### Option 2: Environment secrets (OAuth2 Client Credentials flow)
Ask U-Storage's Salesforce admin to create a **Connected App** with the Client Credentials flow enabled and an integration user assigned, then set these Replit Secrets:

| Secret | Example | Notes |
|---|---|---|
| `SALESFORCE_INSTANCE_URL` | `https://ustorage.my.salesforce.com` | Their My Domain URL |
| `SALESFORCE_CLIENT_ID` | `3MVG9...` | Connected App Consumer Key |
| `SALESFORCE_CLIENT_SECRET` | `1955...` | Connected App Consumer Secret |

Requirements on the Salesforce side:
- Connected App with **OAuth 2.0 Client Credentials Flow** enabled ("Run As" integration user set).
- The integration user needs **Create** permission on the Lead object.
- API access enabled for the org (Enterprise/Unlimited/Developer editions, or API add-on).

No restart is needed after adding secrets — the worker detects credentials on its next cycle (≤60s) and drains the dry-run backlog automatically.

## Lead field mapping

| Salesforce field | Source |
|---|---|
| `FirstName` / `LastName` | Split from quote `contactName` |
| `Email` | `contactEmail` |
| `Phone` | `contactPhone` |
| `Company` | `contactName` (falls back to "Particular" — Salesforce requires Company) |
| `LeadSource` | `"Ruku Move - U-Storage"` |
| `Description` | Quote number, origin/destination, move date, home size, storage option, canonical move context, estimate, inventory count, UTM attribution, landing page |
| `Description` context block | Service mode, direction, branch identifiers, brand, name, canonical address and Google Place ID are delivered through this standard Salesforce field |

The durable outbox payload also keeps explicit `ServiceMode`, `MoveDirection`,
branch identity fields and a serialized `MoveContext` for auditability and future
custom-field mapping. Only standard Salesforce Lead fields are sent directly
today, so the integration does not depend on unconfigured custom fields in the
target org.

Custom u-storage fields can be added in `mapQuoteToSalesforceLead()` (`server/services/salesforceService.ts`) once they share their Lead object model.

## Partner handoffs

Dispatch partner DTOs expose the same `moveContext` contract used by Salesforce. For
general moves the context has `serviceMode=general_point_to_point` and `branch=null`;
for into-storage and out-of-storage moves it includes the complete branch snapshot.
Consumers must use `moveContext.branch` rather than independently resolving or
overriding branch details.

## Operations reporting

Admins can download `/api/admin/quotes/export.csv`. Each row contains explicit
`service_mode`, `is_storage_connected`, `move_direction`, branch ID/external ID,
brand, name, canonical address and Google Place ID. General moves have blank
branch columns and never need address parsing for segmentation.

## Admin visibility

- **Quote details** (`/admin/dashboard/quotes/:quoteId`): "CRM Sync (Salesforce)" card shows delivery status, attempts, Salesforce ID, last error, and a Retry button for failed entries.
- **API endpoints** (admin only):
  - `GET /api/admin/crm/status` — configured/dry-run mode + outbox counts
  - `GET /api/admin/crm/outbox?status=&partner=` — list outbox entries
  - `GET /api/admin/quotes/:quoteId/crm-outbox` — entries for one quote
  - `POST /api/admin/crm/outbox/:id/retry` — reset and retry an entry
  - `POST /api/admin/crm/outbox/process` — run the worker immediately

## Adding more mirrored partners

Add the partner slug to `MIRRORED_PARTNERS` in `server/services/salesforceService.ts`. (Currently single-org: all mirrored partners deliver to the same configured Salesforce credentials.)
