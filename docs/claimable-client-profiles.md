# Quotation links and workspace recovery

New final-offer emails and manual WhatsApp messages use only the public folio
in `/quote-access?reference=…`. The link is not a bearer credential and includes
no email, phone, private quote UUID or address. The existing verified-email
claim flow is still required. A known folio/contact cannot replace an owner.

After successful access, the existing owner is redirected into Personal or the
quote's company workspace. Company recovery additionally verifies active client
membership; a suspended/revoked membership is denied. Guest contact matching
cannot create company authority. Switching identities preserves the public folio
through sign-out, while ordinary company resource guards continue to apply.

# Claimable quote client profiles

## Contract

A saved contact is a **local client profile**, not an authenticated account.
New intake creates explicit `quote_intake_v1` provenance. Unclaimed, claimed,
and review-required are independent of active/suspended status. Clerk identity
mapping is the evidence for verified account access.

`quote_client_intakes` records new quote creation even before contact exists.
Editing or finalizing an older draft without that creation evidence does not
create a prospect association or assisted return eligibility.

- `quote_prospects` associates a saved contact with one quote. It never appears
  in an authorization predicate. Quote ownership remains `quotes.user_id`.
- Public/embedded and manual-admin captures never infer ownership from contact.
  Staff customer selection uses a lead link, not customer authority.
- Existing authenticated quoting retains its established owner/workspace.
- No company, membership, Clerk account, invitation, receipt or outbound delivery
  is created by profile capture. Existing submission and outbound gates remain.
- Normalized email uses trim/lowercase, without plus/dot/alias equivalence.
  Phones use 10–15 digits, retaining the supplied country code; no guessed country
  code and no invented email. Invalid contacts do not become identity evidence.
- Email reuse requires an eligible unclaimed profile and no conflicting phone
  evidence, or an already verified ordinary client with no conflicting contact.
  Phone-only reuse requires exactly one unclaimed phone-only candidate.
  Ambiguity, historical collisions, shared numbers, privileged/inactive accounts
  or conflicting contacts get a separate review profile with a null local email.
  Its genuine submitted email is retained in review metadata, never overwritten
  into another account. Identical conflict retries reuse the review profile.
- Profile names/contact identity are not rewritten by a quote edit. A draft
  correction replaces the non-authorizing association. Owned quotes never change
  owner, submitted associations remain frozen, and sent contact commitments
  cannot be overwritten through draft persistence.

## Claiming and customer return

Only the server adapter's active Clerk session and verified primary email can
claim an explicitly eligible profile. The user ID, captured contact details and
associations survive. Subject and normalized-email locks serialize intake,
signup, alternate-subject attempts and retries. A failed mapping rolls back
the claim. Password absence and a client role are not provenance.

Existing mappings remain authoritative; another subject cannot bind that user.
Historical/local email collisions and suspended or privileged profiles require
review. No wholesale historical quote claiming occurs.

Claiming a profile grants **no quote ownership**. The existing session-proof
submission/receipt flow and verified email plus quote-reference claim still apply
one quote at a time. New finalized assisted intakes and newly created manual
admin quotes record that same scoped return evidence. Assisted drafts remain
private to staff; customer return does not expose staff notes, staff attribution
or draft session secrets, and does not advance assisted solicitation/workflow.
Public submission validation, including its email requirement, is unchanged.

Phone-only users cannot be claimed by signing in with an unrelated email or by
supplying their phone. Under the email-based authentication model, an authorized
operator must review a verified-email association/correction first. This change
does not add SMS authentication, automated merges or a review-resolution bypass.
The existing account editor still cannot rewrite a verified sign-in email.

## Administration

Usuarios list/detail show account-access status separately from suspension,
contact details (including review metadata) and associated quotes. Quote rows
distinguish a prospect-only contact from the authorized customer. Associations
are admin-only and never surface on a guest response. All associated quote rows
remain reachable in the detail panel.

## Write and abuse boundaries

Capture uses the quote's current transaction and `db`, never the unrestricted
account pool. Public saves retain session proof; staff assisted and exact
manual/admin and authenticated creation routes enter an approved write scope
only after their existing authentication/permission guards. Detached work loses
the writer on response completion. General database writes, finance, workers
and outbound services remain read-only/blocked.

Profile allocation has a persistent HMAC-keyed guest IP budget (40 newly allocated
profiles per 15 minutes). Reuse/retry does not consume another allocation. A denied
allocation rolls back the quote and returns generic retry guidance, without
revealing account existence. Internal authenticated captures retain staff/client
authorization; no raw IP or contact is stored in rate-limit keys.

## Release prerequisites — preparation, not execution

1. Review the additive `migrations/0030_claimable_client_profiles.sql` against
   each intended target. It creates only the three new tables, references, lifecycle
   checks, indexes and unique unclaimed-email index. It does **not** backfill,
   merge, delete or modify existing users/quotes.
2. Obtain separate approval before applying it to a non-disposable database.
   Schema export alone is not proof of the reviewed lifecycle constraints.
   Apply/verify foreign keys, primary keys, the partial unique index and checks.
   Do not run the entire commercial migration set to activate this feature.
3. Install the additive prerequisite before releasing capture code: profile
   capture requires these tables and fails the quote transaction if absent.
   Existing mapped Clerk accounts and unrelated sign-ins do not gain a new
   global account-readiness dependency. Missing metadata is never claimability.
4. Retain the approved quote-saving setup, account schema, sequence permissions,
   migration/read-only guards and outbound holds. No new environment secret,
   provider, signup setting or company setup is required.
5. Fresh-launch export classifies all three tables as excluded transactional intake
   data. Only the marker-verified loopback preview receives the additive
   prerequisite on restart. That is not a production migration or cutover.
6. After an approved rollout, verify real email-code, Google, first signup,
   revoked session and second-subject behavior with separately approved test
   accounts, plus authorized Usuarios screens and assisted customer return.
   Never copy production credentials or disable guards to perform the checks.

No production migrations, repairs, invitations, provider accounts or publication
were performed for this task. No real email-code/Google delivery or real
signed-in production UI was verified.

## Evidence

Isolated PostgreSQL tests install the additive migration explicitly for lifecycle
constraint coverage. Other fixtures use schema export and synthetic data.

- `server/clientProspects.integration.test.ts`: email-only, phone-only, both,
  normalized concurrent intake, shared/conflicting contacts, legacy/privileged/
  suspended collisions, signup/intake and subject races, rollback on failed
  binding and capture/edit transactions, contact/ownership boundaries, company
  invariants, assisted evidence and admin status.
- `server/quoteSubmission.integration.test.ts`: real HTTP public and embedded
  capture, phone-only persistence, guest privacy, receipts and session proof,
  verified local-ID preservation, scoped quote ownership and failed inventory/
  contact rollback, persistent allocation limiting.
- `server/assistedQuoteStart.integration.test.ts`: existing-platform read-only
  general pool, scoped assisted/manual captures, contact preservation, Usuarios
  statuses/associations, verified assisted return without staff access, rollback
  after audit failure, denied callers and detached-write revocation.
- Existing Clerk identity, quote-access initiation, account recovery and quote
  persistence-repair tests protect compatibility with the earlier release gates.
- `server/clientProspects.browser.test.ts`: canonical Usuarios list and profile
  detail use real routed components/CSS in ES/EN, distinguish suspension from
  access state, preserve review contacts and show all prospect/owned quote rows.

Clerk session/user responses in these tests are **simulated at the SDK boundary**;
the application middleware, HTTP routes, transactions, locks and ownership
checks are real. Browser fixtures likewise cannot prove live Clerk delivery.

Additional broad checks exposed failures outside the changed intake paths:
`server/companyAuthorization.test.ts` expects a 200 from partner profile PATCH
but its fixture receives 403; `server/assistedQuoteStart.browser.test.ts` times
out finding “New assisted sale” after the lost-response navigation case.
Those checks were not made green by relaxing permissions or changing unrelated
partner/commercial behavior. The feature-specific HTTP and lifecycle tests pass.

The completion review also identified a worker gate in newly merged paid-service
handoff code that incorrectly required fresh-launch mode. The narrow correction
allows approved non-migration existing-platform processing, while retaining
mailbox release/pause checks, immutable release-scope matching and all per-intent
eligibility checks. A separate synthetic runtime test proves pending-to-accepted
and idempotence in that mode, plus inert migration and paused-release behavior.
No runtime environment, mailbox policy or production outbound setting was changed.
