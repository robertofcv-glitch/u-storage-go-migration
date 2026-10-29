---
name: Quote fresh-entry verification
description: Why restored-draft coverage cannot establish reservation-prefill correctness.
---

Verify fresh reservation-prefilled capture independently from draft restoration.
Hold branch responses across automatic date initialization and edits to the
opposite endpoint; also verify that edits to the same endpoint retire its response.

**Why:** Restored-draft fixtures bypass fresh-entry initialization. A full-form
staleness guard can appear safe in those fixtures while discarding an unchanged
reserved branch as automatic dates initialize.

**How to apply:** Treat response ownership as domain-specific: endpoint lookups
belong to endpoint identity, while save acknowledgements belong to the entire
edited snapshot. Do not replace one guard with the other.
