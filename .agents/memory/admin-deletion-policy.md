---
name: Superadmin test cleanup
description: Owner-approved deletion scope and safe boundaries for production test cleanup.
---

Quote-owned intake/link cleanup is not permission to delete a durable client
prospect profile, client account, company, or another quote's associations.
Cancellation and draft discard must remain separate from permanent cleanup.

**Why:** The owner approved only removal of the selected quote's ordinary intake
records; shared profiles may be retained for later account claiming.

**How to apply:** Keep new relationship approvals reference-specific and preserve
unknown-reference blockers, including additional references on an approved table.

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

A missing or blank company name is not evidence that the company is disposable,
and repairing deletion must not require renaming it first.

**Why:** A read-only production check confirmed a historical whitespace-only
company name. The approved scope is a focused confirmation repair, not production
renaming, cleanup or a relaxation of dependency restrictions.

**How to apply:** Keep historical malformed records operable through the normal
guarded workflow; reject newly authored blank names without bulk rewriting old
data or blocking unrelated partial updates.
