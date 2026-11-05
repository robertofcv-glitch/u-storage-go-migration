---
name: Sales read and legacy actions
description: Keep selected-role quote reads independent from management and from customer ownership.
---

An active selected workspace role's quote module grants bounded Sales viewing;
restrictive legacy admin flags are not evidence of broken role assignment. A
staff member performing a legacy customer-shaped quote mutation must have the
selected-role quote grant **and** the independent reviewed management authority.
Customer ownership is a separate branch, not something inferred from staff
role, company membership or a quote having been viewed.

**Why:** Existing-account staff approval deliberately initializes legacy flags
to false. Some older customer-shaped actions previously treated a generic
admin marker as enough for staff delivery, despite those false flags.

**How to apply:** When adding Sales read dependencies, preserve the active
selected-role, account-state and private-draft boundaries. Never reuse a read
guard as command authority. Keep unavailable schema/service results explicit,
not equivalent to missing permission or empty data.

Treat initial assisted-draft follow-up ownership separately from downstream
commercial management. The owner approved letting an active selected-role
quotes-authorized employee own the partial assisted request they create, then
save, resume, calculate and submit it, without legacy management grants.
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

