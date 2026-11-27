# Dossier storage: costs, coverage and approval

Verified 2026-11-27. USD/month, before tax, plan credits, discounts or engineering
labor. Examples below are **not measured production usage**; no customer bytes or
production database were inspected for this task.

## Current coverage

| Source | Durable original | Producer / consumers |
|---|---|---|
| Quote intake | `quote_intake_attachments.file_data`, base64 | Shared dossier and legacy intake upload; review/attachment downloads; frozen offers retain source metadata |
| Service evidence | `service_evidence_files.file_data`, base64 | Shared service/quote dossier; source-authorized downloads |
| Historical quote PDF | `quote_documents.pdf_data`, base64 | `storage.createQuoteDocument`; existing PDF/detail/attachment consumers |
| Prepared offer ES/EN | `quote_final_offer_states.pdf_es/pdf_en` | `finalOffers`; exact delivery attachments and dossier reference downloads |
| Payment-bound ES/EN | payment binding JSON `pdfEs/pdfEn` | `finalOfferPayments`; exact outgoing payment-bound attachments |

All persisted dossier upload paths converge on the same validated, locked save.
All three generated-document producers record creation evidence transactionally.
New evidence captures verified MIME, byte length and SHA-256 of the **binary
Spanish original exposed by the dossier**, plus both ES/EN variants when generated
together. English PDFs remain separately stored and unchanged.
These hashes do not replace existing base64/snapshot/payment
manifest hashes. Viewing/downloading adds no generation evidence.

Ordinary uploads no longer declare external origin. Legacy declared origins
remain historical declarations, not independently verified authorship.
No filename, EXIF location, customer ownership or current viewing stage supplies
missing historical attribution.

Adjacent systems deliberately remain outside this transition: partner documents,
inbox attachments, WhatsApp media, route imagery, public website/brand media and
other generated reports. Do not represent this as a platform-wide storage move.

## Verified rates

Sources:
- [Replit App Storage billing](https://docs.replit.com/billing/object-storage-billing)
- [Replit August cloud billing update](https://docs.replit.com/billing/aug-cloud-billing-updates)
- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/)

| Charge | Existing Replit PostgreSQL | Replit App Storage | Cloudflare R2 Standard |
|---|---|---|---|
| Stored bytes | $0.35/GiB-month; base64 uses ~4/3 original size, before indexes, TOAST/compression, WAL, backup/replica retention | $0.015/GiB-month; 7-day minimum per object | $0.015/GB-month; 10 GB-month free |
| Writes | DB compute, $0.16/compute-hour; file-specific CPU unknown | Basic $0.0004/1,000 | Class A $4.50/million; first million free |
| Reads | DB compute plus application compute/transfer | Advanced $0.005/1,000, conservatively used for every GET in examples | Class B $0.36/million; first 10 million free |
| Provider transfer | Actual DB/app path and allowances must be checked; not priced as zero | $0.05/GiB **uploaded and downloaded** | No R2 egress fee; application-proxy egress still applies |
| Thumbnails | Previously recomputed per request | One fixed variant can be stored/read privately | Same |

Replit's documentation calls writes “Basic” (Class A) and other requests
“Advanced” (Class B). This differs from familiar provider naming: the examples
use the published Replit labels/rates, not an assumed inversion. Confirm actual
billing classification before provisioning.

One GiB = 1.073741824 decimal GB. R2 free tiers are account-wide, not per dossier.
R2 request billing rounding, account-wide usage and application transfer can
change the bill. Quotes below exclude metadata DB cost (retained for both stores),
signer/worker cost, application hosting, thumbnail transformation CPU and
provider-independent application egress; those costs are workload-dependent.

## Labeled example workloads

Small: average 10 GiB originals + 0.5 GiB thumbnails; 2,000 object writes/month;
10,000 original + 50,000 thumbnail GETs/month; ingress 2.1 GiB and download
20 GiB/month. Growing: average 1,024 GiB originals + 51.2 GiB thumbnails;
200,000 object writes/month; 1m original + 5m thumbnail GETs/month; ingress
105 GiB and download 2,000 GiB/month. Writes include variants. HEAD/list/retry/
verification traffic is extra; examples assume none.

| Monthly component | Small | Growing |
|---|---:|---:|
| Existing DB base64 originals storage only | ~$4.67 | ~$477.87 |
| App Storage originals + variants | $0.1575 | $16.128 |
| App Storage writes | $0.0008 | $0.08 |
| App Storage original + thumbnail reads | $0.30 | $30.00 |
| App Storage ingress + download | $1.105 | $105.25 |
| **App Storage subtotal** | **~$1.56** | **~$151.46** |
| R2 originals + variants, available free tier | ~$0.019 | ~$17.17 |
| R2 writes/reads, available free tiers | $0 | $0 |
| **R2 subtotal** | **~$0.02** | **~$17.17** |

Without R2 free tiers: small ~$0.20 and growing ~$20.38/month before operation
rounding. A second full retained backup doubles stored bytes (not the free tier);
changed-object versions accumulate additional storage and write operations.
For App Storage this adds $0.1575 / $16.128 storage plus copying/transfer; for R2
it adds ~$0.169 / $17.317 storage plus operations. Replit database backup/WAL/
replica retention's incremental billed cost for this app is **unknown**, not
included in the storage-only comparison. Do not assume free backup or zero restore
cost for either option. During a non-destructive migration both old DB originals
and object copies remain billable. Retention policy is unchanged.

The shipped thumbnail optimization is a bounded, per-process 16 MiB/128-entry
cache with four concurrent transforms, one 400×300 JPEG variant, no EXIF output,
and source/hash-specific keys. Hits avoid transformations but still use the
authorized app route and original read. Restarts/evictions regenerate variants;
multi-instance durable object thumbnails need target approval and provisioning.

## Recommendation and exact approval boundary

Prefer private object storage as volume grows. **R2 Standard has the lowest
modeled provider bill among these compared options**, especially with download
traffic. It is not proved universally cheapest or lowest total operating cost.
Replit App Storage avoids another vendor/account and can be the practical lower
total-cost choice for a small team. Reconfirm billing, region/residency, encryption,
support, restoration requirements, account-wide free-tier usage, and engineering
cost before choosing. No provider, account, credentials or paid feature was activated.

Runtime defaults remain existing database originals. The provider-neutral
`PrivateBinaryStore` interface, explicit private HTTP adapter, durable object
intent journal and source-authorized read resolver are ready for an approved
composition root. That adapter requires a trusted provider signer implementing
conditional immutable writes, bounded reads and no public bucket/redirects.
It has isolated contract tests, **not live-provider certification**. Production
startup never configures it automatically. Binary transport alone does not mean
production originals stopped using base64 storage.

Approve separately: named provider/account/private bucket and region, budget,
credential provisioning through workspace secrets, exact allowed source cohorts,
read-routing rollout, retention/version settings, maintenance window and operator.
A provider-specific signer and smoke test against that approved target must
precede activation. Do not enable broad public ACLs or browser-visible signed URLs.
No production transfer or historical deletion is approved here.

## Resumable migration and orphan safety

`copyDossierBinary` defaults by caller choice to dry-run: inspect exact source size
and binary SHA-256 without a provider write. Copy-verify uses deterministic
quote/source/record/variant keys, immutable conditional creation, a full read-back
size/hash check, and a caller-persisted checkpoint. Resuming rechecks even verified
objects; changed source, target or hash stops the run. Failed or ambiguous writes
retry the same key and never fall back to another store. Originals are never
deleted, rewritten or regenerated. No runtime pointer changes occur in copying.

Run an entirely synthetic persistent rehearsal (no queries, secrets or network):

```
npm run dossier:storage-rehearsal -- dry-run
npm run dossier:storage-rehearsal -- copy-verify
npm run dossier:storage-rehearsal -- verify
```

Local ignored `generated-artifacts/dossier-storage-rehearsal/` holds synthetic
bytes and an atomically replaced checkpoint. Running copy-verify again resumes.
This is a rehearsal, **not a command that migrates production**. The reusable
copy/verify API accepts an approved provider and authorized paginated source
inventory later; no unrestricted production migration endpoint is exposed.

For new object-backed uploads an independently durable pending intent precedes
PUT. Source row, committed mapping, provenance, review version and activity
commit together. Failure leaves a reconcilable pending intent, not false success.
No automatic deletion timer runs. `recoverDossierOrphan` inspects or, with an
explicit matching target approval and conditional-delete capability, removes
only new pending intents older than seven days with **no source row**. It takes
the same quote lock as upload and checks current state under lock, protecting live
uploads and committed/history/retained objects. Unknown/corrupt bytes stop removal.
Committed mappings never qualify, even when an authorized source cleanup removed
the source; their retention still needs a separately approved policy.

Rollout after target approval: copy/verify selected immutable originals, retain DB
bytes, record separately reviewed read pointers only after validation, enable a
small cohort, verify all legacy attachment and dossier consumers, then expand.
Rollback new writes to DB only after in-flight requests drain; keep the registered
object reader available for already committed object-backed originals. For copied
legacy records revert routing to the untouched DB original after verifying its
hash. Never silently fall back on a failed mapped read. Disabling a provider without
preserving its read configuration is **not** a safe rollback.

## Owner acceptance after merge

No SQL is needed. When you choose to publish the merged change:
1. Open a test quote in review. Select two files and drag in a third. Save; confirm
   individual states and original context. Filters should not affect new provenance.
2. Filter to an empty result, reset filters, open and download the same original.
3. Open a linked test service; quotation-origin files keep their original context,
   and new service evidence shows the actual service stage.
4. Confirm an existing prepared/sent PDF opens unchanged. Do not send real messages
   or create payment activity just to test the dossier.

Upload permissions, stage locks, version checks and document-delivery hashes
remain in force. File-format validation is **not antivirus scanning**; malware/
quarantine selection remains separate.

New binary requests are capped at 10 MiB each and four in-flight uploads per
process; excess requests fail explicitly for a deliberate retry. Browser
transport times out after two minutes and retains its original retry identity.
The legacy Details picker uses its own server-owned Summary section, not a
browser-supplied classification.
