---
name: City pricing write boundary
description: Approval limits for restoring city price persistence and verifying live rate changes.
---

Restoring city-pricing saves is a narrow exception to general read-only
protection, not permission to enable other configuration, change formulas, or
reprice existing quotes.

**Why:** The requested recovery explicitly forbids disabling migration safety,
activating fresh launch, borrowing account/quote write authority, or automatically
applying screenshot values. Failed persistence must be distinguished from AI
ignoring a successfully saved rate.

**How to apply:** Keep implementation/tests, publication and verified production
saving separate. Before a live save, obtain confirmation of the actual target and
exact intended changes. Do not automatically recalculate historical quotes or
make unapproved live metered provider calls. Retesting should use the browser;
the user must not be asked to run SQL.
