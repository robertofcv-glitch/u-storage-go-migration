---
name: Superadmin test cleanup
description: Owner-approved deletion scope and safe boundaries for production test cleanup.
---

Quote-owned intake/link cleanup is not permission to delete a durable client
prospect profile, client account, company, or another quote's associations.
Cancellation and draft discard must remain separate from permanent cleanup.

Explicitly confirmed deletion of an otherwise eligible user may remove that
user's own durable prospect profile, regardless of valid prospect state.

**Why:** The owner separately approved this exact user-owned relationship; quote
cleanup still retains the profile for later claiming.

**How to apply:** Limit approval to the single-column public prospect user
reference to public users' primary key. Warn that future claiming is lost.
Keep nested dependencies, other profiles and linked quotes subject to review;
company deletion does not acquire permission to delete accounts or prospects.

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

Deleting an account retires its old provider subject, not its email address.
A genuinely new provider identity may register with that email, but must not
recover former ownership, memberships, staff roles or another person's personnel
history. Interrupted deletion must remain unavailable until explicit recovery.

**Why:** The requested lifecycle contract includes fresh registration without
allowing delayed provider events or old sessions to recreate deleted authority.

**How to apply:** Check retained deletion evidence before provisioning identity
events. Keep email-based linking and live provider deletion outside this permission.

An explicit production-test attestation may cover a manually marked-paid test
and its generated attestation receipt/events; those generated records alone are
not evidence of actual money. Actual provider transactions, including refunded
payments, are not disposable tests. Missing Toku receipts do not prove absence
of payment, and pending/conflicting financial evidence requires review.

**Why:** The owner explicitly distinguished manual test confirmation from real
money and prohibited erasing genuine financial or performed-service evidence.

**How to apply:** Keep ordinary cleanup unchanged. Future payment, service and
delivery integrations must preserve this distinction, permanent attribution and
late-result correlation; an example folio is never automatic deletion approval.

Cleanup compatibility is not permission to activate additional payment behavior
merely to satisfy a fixture's newer guard preimages. Prefer preserving a known,
reviewed earlier financial policy over replaying unrelated feature migrations.
Unknown predecessor bodies still require separate review.

**Why:** The owner approved an isolated prerequisite repair that preserves the
existing payment policy; production changes and real-record previews/deletions
remain separately approval-gated. The fixture's later settlement and provider
recovery branches are not part of that cleanup permission.

**How to apply:** Establish predecessor provenance and test original financial
protections independently. An isolated rehearsal is not a production install or
proof of a real signed-in session. Do not broaden installation approval to role
grants, schema/data repair or provider activation.
