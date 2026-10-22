---
name: Invitation verification scope
description: Owner's boundary between superadmin feature checks and live invitation delivery testing.
---

For administrator invitation access, verify that the superadmin is being read
correctly and that the feature is available to that role. Do not require a live
delivery test to complete that application-level verification.

**Why:** The owner explicitly clarified this after being repeatedly asked for
live testing when they wanted superadmin recognition and feature availability checked.

**How to apply:** Check authorization and controls using isolated tests without
sending real mail. Distinguish those results from an unverified live loading
failure; do not claim a production repair or bypass missing prerequisites.
