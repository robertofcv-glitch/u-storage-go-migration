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

Bulk sending must also be available when revisiting previously saved, unsent
invitations, not only immediately after importing a new CSV.

**Why:** The user explicitly asked to bulk send invitations that have not yet been
sent while revisiting this flow.

**How to apply:** Do not require re-importing recipients to initiate reviewed bulk
sending. Preserve the separate recipient review, explicit send confirmation and
delivery safeguards; this request is not approval to send real invitations during
development or to replay uncertain deliveries.

Invitation entry should prioritize account creation for new recipients so they
can choose their own passwords; sign-in is secondary for existing accounts.

**Why:** The user explicitly asked that invitations to create accounts lead to
account creation rather than login, so recipients can create their own passwords.

**How to apply:** Preserve the invitation through authentication. Do not assign
passwords or introduce an extra password gate for already authenticated users.

Administrator invitation access is allocated by the administrator, not separately
requested and accepted by the recipient. Completing verified signup or signing
in through a valid invitation implicitly accepts the allocation; activate it
automatically and open the first permitted workspace without an acceptance screen.

**Why:** The owner explicitly superseded the earlier separate-acceptance
requirement for administrator invitations only.

**How to apply:** Require server-held invitation context and the matching verified
authenticated identity. Ordinary signup alone never grants staff access. Preserve
review checks and never replace existing staff roles or restore revoked access
from a consumed invitation. Company and Mover invitations retain their own flows.
