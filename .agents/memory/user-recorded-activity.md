---
name: User recorded activity
description: Evidence and display boundaries for user last activity in organization administration.
---

User last activity means recorded actions attributable to the acting account, not live presence or complete browsing history. Do not substitute registration or the legacy login field when evidence is missing, and do not infer actors from the target account of an administrative action.

**Why:** The owner explicitly requested honest missing-evidence handling without new tracking. Historical audit events include unauthenticated requests about an account and automated work; a non-null account reference alone does not prove that account acted.

**How to apply:** Audit the writer before admitting another event type as activity evidence. Keep unknown historical events excluded unless attribution is established. Show registration separately and use the same explicitly labeled timezone in the directory and account details. Background delivery outcomes attributed to the initiator are not later user activity.
