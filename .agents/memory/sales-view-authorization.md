---
name: Sales authority and ownership
description: Keep selected-role quote reads independent from management and from customer ownership.
---

An active selected workspace role's quote module grants bounded Sales viewing;
restrictive legacy admin flags are not evidence of broken role assignment. A
staff member performing a management mutation must have the selected role's
quote module and corresponding action grant. Historical per-user management
flags must neither add privileges nor veto the current stored role policy.
Customer ownership is a separate branch, not something inferred from staff
role, company membership or a quote having been viewed.

**Why:** The owner explicitly superseded the old selected-role-plus-legacy-flags
requirement. Existing-account staff can have false historical flags; those
values must not prevent a role-owned grant from working. Generic admin markers
must not grant staff business authority either.

**How to apply:** When adding Sales read dependencies, preserve the active
selected-role, account-state and private-draft boundaries. Never reuse a read
guard as command authority. Keep unavailable schema/service results explicit,
not equivalent to missing permission or empty data.

Treat initial assisted-draft follow-up ownership separately from downstream
commercial management. The owner approved letting an active selected-role
employee with Sales access and the separate Capture requests role action own
the partial assisted request they create, then save, resume, calculate and
submit it, without legacy management grants or full quote-management authority.
Reassignment and downstream commercial commands retain independent authority.

**Why:** Restricted new staff grants intentionally lack legacy management
powers; a representative installed commercial guard chain rejects their
self-owned assisted inserts even when selected-role quotes access succeeds.
This reproduction does not establish any particular production account's state.

**How to apply:** Verify actual installed guards as well as HTTP permissions.
ORM-generated test schemas alone omit triggers and cannot prove this journey.
Keep live account verification and policy/function rollout approvals separate.
Do not confuse a role's display name with its slug or assume the built-in
Ventas definition is the only sales role.

Sales viewing alone must not enable assisted capture.

**Why:** The owner explicitly chose a separate capture grant when asked about
the conflict between viewing-only Sales and the earlier assisted-intake repair.

**How to apply:** Make capture visible and editable in the current role policy.
Do not automatically grant it to existing production roles or infer it from
role names, management flags or general quote-management access.

The intended production policy is: **Ventas US** creates draft leads and may
edit, continue and submit only leads that user created. **Commercial** can work
on any lead and advance it through quoting.

**Why:** The owner explicitly clarified this distinction. Follow-up assignment
does not count as having created the lead.

**How to apply:** Enforce creator-only capture and separate cross-lead quote
management using the current stored grants, never hardcoded role names. Keep
viewing independent; permission to view a shared worklist is not permission to
edit it. Preserve financial, stage, ownership and other domain safeguards.

Customer Experience should have the same access as Commercial within the Ventas
workspace, including finishing quotes created by other users, taking ownership
of existing quotes and moving them through the commercial funnel, while
retaining its existing permissions outside Ventas.

**Why:** The user explicitly requested full Commercial-like Ventas access for
Customer Experience and clarified that this includes cross-user quote work.

**How to apply:** Adjust the authoritative stored Customer Service role policy,
not role-name shortcuts, historical flags or a replacement role assignment.
Mirror Sales viewing, assisted capture and cross-lead quote management; do not
infer unrelated payment, Finance, administration or other workspace grants.

