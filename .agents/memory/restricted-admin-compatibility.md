---
name: Restricted admin compatibility
description: Why role repairs must not infer unrestricted legacy access or replace existing custom policies.
---

Preserve historical administration compatibility only when it is explicitly recorded; a broad admin assignment alone is not evidence of a reviewed module policy. Missing, inactive or customized definitions require review, not account resets or permissive fallback.

**Why:** An isolated missing-definition fixture reproduced access to an excluded module because unresolved accounting assignments were treated as legacy unrestricted administration. Existing migrations distinguish explicit compatibility assignments from the generic admin marker.

**How to apply:** Use documented module policies for selective missing-definition reconciliation. Preserve differing/inactive policies and report unknown custom roles rather than inventing access. Do not apply repairs to restored or live data without explicit approval of a dry-run diff.

Treat authorized account-role maintenance as part of the existing-platform authentication repair, not as permission to enable general application writes.

**Why:** Role administration needs transactional writes while the migration safeguards intentionally keep unrelated operations read-only. Disabling those safeguards globally would widen the repair beyond the user's request.

**How to apply:** Keep account-management writes narrowly scoped behind the existing authorization checks, preserve atomic role/permission/audit changes, and leave migration mode and outbound activation unchanged.

Operations identity consolidation is separate from approval to add service preparation or execution authority.

**Why:** The inspected stored canonical policy and the current reviewed policy differed on service capabilities. Merging a duplicate is not permission to silently upgrade the canonical policy.

**How to apply:** Compare both stored policies with the current reviewed policy, retain the canonical definition's customizations, and obtain explicit target-specific approval for access effects. Keep any service-policy expansion separately reviewed.

The superadmin must have full access to this and future created sections.

**Why:** The user explicitly requested full superadmin access, including future sections.

**How to apply:** Preserve wildcard-based superadmin authorization when adding
sections; do not replace it with a fixed snapshot of today's module grants.
Keep restricted-role policies and commercial-launch safeguards separate.

Super Admin must be able to edit, delete and generally manage administrative
roles, including ordinary built-in roles; verify workspace and section access
rather than treating permission-editor state as proof of enforcement.

**Why:** The user explicitly requested role management after seeing duplicate
Operaciones definitions and the Sistema distinction.

**How to apply:** Do not use the system-origin badge alone as a management
restriction. Preserve the canonical Super Admin recovery and wildcard invariant;
make destructive role actions explicit and resolve affected access references
without silently broadening permissions.

Role deletion is implemented as permanent retirement rather than identity reuse.
Do not turn it into a restore toggle or silently pick a replacement selected role.

**Why:** Historical assignments and invitations must keep referring to the exact
policy identity that was approved. Reusing that identity or falling back to
another assigned role could grant access that the retirement never authorized.

**How to apply:** Treat reactivation of a temporarily inactive role separately
from retirement. Any future restore or replacement workflow needs its own
explicit access decision; initialization must not supply that decision.
