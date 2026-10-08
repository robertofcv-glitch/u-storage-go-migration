---
name: Workflow contract verification
description: Avoid confusing saved-context reads and legacy assertions with the intended product contract.
---

Test client-derived classification at the write boundary, not by banning every
mention of classification fields in frontend source. Saved server context must
remain readable so draft reload can restore branch identity.

**Why:** A source-wide prohibition misclassified legitimate assisted-draft
hydration as unsafe submission. A separate regression also expected a legacy
dispatch label despite the documented canonical commercial stage.

**How to apply:** Establish the expected behavior from the workflow definitions
and restricted launch requirements before changing assertions or product logic.
Keep negative tests for forged writes, and test reload/resave as well as creation.
