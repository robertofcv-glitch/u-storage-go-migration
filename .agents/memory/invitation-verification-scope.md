---
name: Invitation verification scope
description: Superadmin verification and owner-approved invitation-only outbound activation boundaries.
---

For administrator invitation access, verify that the superadmin is being read
correctly and that the feature is available to that role. Do not require a live
delivery test to complete that application-level verification.

**Why:** The owner explicitly clarified this after being repeatedly asked for
live testing when they wanted superadmin recognition and feature availability checked.

**How to apply:** Check authorization and controls using isolated tests without
sending real mail. Distinguish those results from an unverified live loading
failure; do not claim a production repair or bypass missing prerequisites.

The owner separately approved configuring and enabling administrator-invitation
emails only, while keeping all other outbound services paused.

**Why:** After the missing invitation storage was diagnosed, the owner requested
working invitation delivery and explicitly selected “Enable administrator
invitations only (recommended).”

**How to apply:** Limit this approval to explicit administrator-invitation
operations. Do not disable global migration safeguards, activate general email or
workers, or replay old queues. Verify the approved sender binding and retain
durable provider evidence. Do not send a real invitation without a selected
recipient or describe provider acceptance as confirmed inbox delivery.

The owner wants to load a list of administrators and invite each person with a
specific platform role.

**Why:** The user described preparing a list of admins to join with assigned roles.

**How to apply:** Reuse the existing invitation and acceptance flow for list
onboarding. Loading a list is not acceptance, an active account, or authorization
to send real emails without reviewed recipients and an explicit send action.
