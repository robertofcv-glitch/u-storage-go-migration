---
name: Restricted admin compatibility
description: Why role repairs must not infer unrestricted legacy access or replace existing custom policies.
---

Preserve historical administration compatibility only when it is explicitly recorded; a broad admin assignment alone is not evidence of a reviewed module policy. Missing, inactive or customized definitions require review, not account resets or permissive fallback.

**Why:** An isolated missing-definition fixture reproduced access to an excluded module because unresolved accounting assignments were treated as legacy unrestricted administration. Existing migrations distinguish explicit compatibility assignments from the generic admin marker.

**How to apply:** Use documented module policies for selective missing-definition reconciliation. Preserve differing/inactive policies and report unknown custom roles rather than inventing access. Do not apply repairs to restored or live data without explicit approval of a dry-run diff.
