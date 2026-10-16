---
name: Superadmin test cleanup
description: Owner-approved deletion scope and safe boundaries for production test cleanup.
---

Only the superadmin may delete quotes, users and companies. The owner wants to
clean up production test records and allow deleted users to register again.
Delete linked quotes separately before deleting a user or company; identify
those quotes first with folios and links.

**Why:** The owner explicitly chose to block dependent deletion rather than
cascade linked quotes, adding “but allow a way to identify them first.”

**How to apply:** Preserve the separate preview/confirmation flow and visible
dependencies. Deleting a company is not permission to delete its member
accounts. Deleting a user includes the mapped sign-in identity, not an email
search for other accounts. This feature is not approval to purge existing
production data during development or erase protected financial/audit history.
