---
name: Review inventory and pricing intent
description: Owner's desired Clara review experience, deliberate range recalculation and durable pricing traceability.
---

En revisión should support continued conversational inventory editing with Clara,
not only list editing. Both interfaces represent the same saved request.

**Why:** The owner explicitly wants a similar Clara experience for adding,
deleting and adjusting inventory during administrative review.

**How to apply:** Scope conversation and changes to the current quote and existing
staff permissions; do not interpret this as new customer access or permission to
alter immutable sent commitments.

Administrators decide when an inventory change warrants requesting a new range.
The backend must track whether the range was recalculated after inventory changes.

**Why:** The owner explicitly requested this as an audit mechanism, not simply a
new displayed estimate.

**How to apply:** Distinguish changed inventory, stale ranges, actual recalculation
and final agreed prices. Preserve traceable history and avoid invented materiality
thresholds or unrequested automatic repricing.

Completing review does not authorize substitute truck prices when applicable
city pricing is missing.

**Why:** The owner expressly excluded new pricing methodology and invented rates;
repairing a review journey is not approval for a pricing fallback.

**How to apply:** Fail with a clear pricing-configuration requirement. Adjacent
tests must provide explicit synthetic city pricing rather than weakening this
boundary to preserve old fallback-dependent fixtures.

Reviewed city authority must be reconfirmed when its route endpoint changes.

**Why:** Otherwise a valid saved city rate can incorrectly price a different
pickup address even after the old range was marked stale.

**How to apply:** Retire the affected origin/destination city selection on
address, branch or place-identity edits; do not infer approval from retained city
IDs or from a fresh calculation timestamp.

Old fingerprint-only range records are not sufficient evidence for preparing a
new final offer. Missing historical original ranges must remain unknown.

**Why:** A historical fingerprint does not establish which saved inventory,
pricing provenance or successful calculation produced the displayed amounts.

**How to apply:** Preserve immutable sent commitments, but require a new explicit
version-bound calculation for new preparations when historical evidence is
incomplete; never manufacture actors, timestamps or an original range.

The reviewed final quotation needs a polished branded email with a place for an
eventual payment link.

**Why:** The owner explicitly requested the email experience before eventual
payment-link embedding.

**How to apply:** Improve the real final-quote renderer rather than a disconnected
mockup; preserve existing revision-bound link capability without treating this
request as authorization to activate payment or send live messages.
