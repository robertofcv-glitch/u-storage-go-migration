---
name: Private dossier storage approval
description: Approval boundary and integrity semantics for future dossier storage rollout
---
Private object storage is the architectural direction, not authorization to
activate a provider. A named provider/account/bucket/region, budget and scope
must be approved before provisioning or production transfer. Historical byte
movement and deletion require separate approval; preserving old originals is
mandatory during verification and rollback.

**Why:** The owner requested scalable storage preparation without paid activation,
production migration, retention changes or rewriting sent documents.

**How to apply:** Reconfirm current pricing against actual workload before
recommending a cheapest provider. Binary SHA-256 evidence must not replace the
existing base64, snapshot or payment-manifest integrity contracts. A failed mapped
read or uncertain write must not silently switch stores.
