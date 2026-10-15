# Submit-first quote access

## Owner decision

Use managed Clerk email codes and optional Google after quote submission.
Requesting a code creates or reuses a persistent identity; do not call it account-free
access. Clients may leave after submission without creating an account.
No custom OTP sender or quote-only authentication system is being introduced.

## Access boundaries

- Guest draft possession can save that draft and finalize it, returning a receipt
  only. It cannot read a submitted quote, inventory, PDFs, bids or other private
  customer data. New draft session IDs use cryptographic randomness.
- Draft saves/finalization serialize across processes. Receipt retries do not
  re-save contact details or inventory. Inventory replacement is transactional.
- Finalization validates persisted addresses, date preferences, inventory and
  storage decisions, and revalidates service eligibility. Unverified guest
  submissions remain in intake, without partner dispatch.
- Newly finalized guest quotes get an explicit, immutable contact-email claim
  record. Do not backfill historical quotes or claim all quotes with an email.
- The server checks the active Clerk session and provider-verified primary email,
  not a browser assertion. A claim needs the reference and the matching verified
  contact email. Claims lock the quote and never replace an existing owner.
- A different Google email is denied. A matching Google email is subject to
  exactly the same claim checks. Existing local identity collisions still require
  operator review; no automatic historical account linking.
- After verified ownership, existing authenticated customer permissions apply.
  Admin/partner role checks and onboarding remain in place.
- Receipt/access pages explain how to return and that the reference alone is not
  proof. Access URLs contain a reference, never an email, code or session token.
  Access routes do not load tracking scripts or page-view tracking.
- Clerk controls code generation, expiration, one-time consumption, delivery,
  attempt limits and provider resend throttles. The browser's 60-second resend
  delay is only a usability measure, not a security boundary. Identity initiation
  also has atomic database-backed limits: five requests/email/15 minutes, a
  60-second email cooldown, and 20 requests/IP/15 minutes. Only HMAC hashes of
  email/IP are retained; expired buckets are purged. Missing configuration or
  provider failures fail explicitly without exposing provider internals.
- The preparation endpoint never queries quotes and returns the same response
  for existing and new emails. It grants no local identity, role, session or
  ownership. Receipt/reference possession never authenticates a client.
- Public browser-entered drafts restore contact, inventory and choices after
  refresh without fetching private data by session proof. Confirmation references
  survive refresh on the main, embedded and reservation entry points.

## Reviewed recovery

Before submission, clients can return to the contact step to correct the email.
After submission, refer them to the existing support mailbox and operator
review. A reference or an email request alone is insufficient evidence.
Do not instruct staff to reassign accounts, modify old ownership, or update the
guest claim email merely because someone knows a reference. Review the original
submission and independent evidence of control before approving a correction;
escalate ambiguous cases rather than disclosing private quote information.
No automated contact-email-change endpoint is offered by this flow.

## Provider architecture and evidence

No shared Clerk settings were changed. First-time client access uses Clerk's
documented backend creation with `emailAddressIdentificationStatus: ["reserved"]`
and `skipPasswordRequirement: true`. Unlike default backend-created addresses,
the reserved email is **unverified**. The browser then uses normal Clerk
email-code sign-in. Only successful verification establishes a usable session
and permits the server to consider a quote-specific claim.

Existing Clerk users are reused without changing their passwords, verified
addresses, metadata or roles. Duplicate concurrent provider creation is resolved
only by finding the existing provider identity; it never merges local accounts.
No generated password or fabricated email verification is used.

Separate public runtime checks of Development and Production confirmed required
email, enabled email-code first factor and email-code verification, enabled
Google, and enabled/required passwords for ordinary signup. The reserved-identity
client route does not require weakening those ordinary signup requirements.
Missing legacy social-provider arrays are not evidence that Google is disabled:
the actual Clerk user-settings social strategy reports it enabled in both.

The owner's optional-password approval is **clients only**. The owner explicitly
requires a password plus full onboarding for new partners and admins. Existing
staff accounts and sign-in methods remain unchanged.

Server guards check Clerk's `passwordEnabled` before partner onboarding or direct
admin grants. Defense-in-depth checks also cover partner-company memberships and
other role-grant paths before allowing authenticated API access. Provider password
setup alone never grants a role or replaces onboarding/approval. A client must use
the existing full staff onboarding/approval process when becoming staff.

`0018_staff_signup_policy.sql` snapshots already-existing staff into a server-only
exemption table exactly once, preserving their previous authentication behavior.
Replaying the migration does not exempt later staff promotions. Run this reviewed
SQL migration before a schema-push operation creates that table empty on an existing
platform. No historical account, quote or membership is reassigned.

Incomplete new staff can open the existing Clerk account/security page and retry.
The partner onboarding form opens account settings as a modal to retain the
application. A fresh synthetic Development identity also opened the real account
security page, exposed password enrollment, and successfully enrolled a password
through Clerk. Password enrollment does not replace staff onboarding or approval.

Live Development evidence, separate from controlled-provider tests:

- A backend-reserved synthetic email was initially unverified and passwordless.
  Actual Clerk email-code sign-in verified it and completed a session.
- A new guest quote was durably submitted before authentication. Private reads
  returned 401 before verification.
- Actual Clerk messages arrived at a unique alias of the connected Gmail inbox.
  Gmail was used only to read these targeted messages, never as the OTP sender.
- An incorrect code was rejected; a valid received code opened the real customer
  quote screen. A new browser context obtained another code and opened the same
  authorized quote. The resulting identity remained passwordless with a verified
  primary email. Previously received codes were not accepted as authorization
  without completing the new browser's verification challenge.

No Production sessions or mail-delivery tests were performed, and no Production
settings/data/schema were changed. Actual interactive Google account completion
and waiting for a live code's expiration are not claimed: identity mismatch,
expired/reused code responses, revoked sessions and abuse limits are covered by
controlled tests; Google remains optional. Never globally release queued email.

Reference: https://clerk.com/docs/reference/backend/user/create-user

## Schema and verification

`0017_guest_quote_submissions.sql` is additive and deliberately does not backfill
historical records. `0019_quote_access_rate_limits.sql` creates only hashed
abuse-control buckets. The clean loopback preview applies the migrations only
to its isolated rehearsal database; the source database remains untouched.
Production schema application stays in the separately approved schema/publish
process.

The isolated integration tests exercise real routes/database transactions with
controlled Clerk assertions: anonymous submission, concurrent receipts and
draft creation, receipt-only retries, inventory preservation, cross-device claims,
wrong/unverified identities, revoked sessions, existing-owner isolation,
historical exclusion and local identity collisions. Desktop/mobile browser tests
also exercise guest submission without signup, retained inventory/contact/notes
after refresh, repeat-click protection and persistent confirmation. Controlled
tests do not replace the separately recorded live-provider evidence above.
