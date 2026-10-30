# Reviewed final quotes

Current language/presentation policy: [communications branding review](communications-brand-review.md).
New sends and selected attachments are Spanish only. Retained English PDF fields
are future capacity, not permission to deliver English; frozen historical
artifacts are never rewritten.

For the separate intake acknowledgment, sender/recipient contract and evidence
limits, see [quote-email verification](quote-email-verification.md) and
[pre-quote communications](pre-quote-communications.md). Submitting a pre-quote
does not prepare/send a reviewed offer, establish a price or confirm a booking.

Final quotes use the existing sales stages; preparation alone remains **In review**.
Sending is **provider accepted**, never proof of delivery or reading. Confirmed
still requires verified funds covering 100% of the final amount in the quoted
currency. Acceptance, receipts, partial deposits and waived/deferred balances
cannot establish it. The common lifecycle payment predicate and database guards
remain the authority for APIs, callbacks and reporting.

## Staff workflow

1. In the existing intake/inventory workspace correct inventory and quantities,
   addresses, available/blocked/ranked dates, agreed date, contacts and services.
2. In Final quote review document both addresses' floor, elevator, parking and
   entry restrictions, agreed hours/timezone, special requirements (explicit
   “none” when applicable), and who confirmed the details and when.
3. Save the validation groups, recalculate current scope, and approve pricing.
   Group fingerprints invalidate only affected evidence. Contact-only edits do
   not invalidate route/inventory calculations. Pricing evidence also pins the
   estimate result/currency, so a changed recalculation needs approval again.
4. Enter final subtotal, taxes, fees, exact total/currency, exclusions, reviewed
   terms and their approved policy version. Record usable existing authorized
   payment instructions and authorization evidence, or a public HTTPS hosted
   link with verification of recipient, amount, currency and expiry. The staff
   approval is documented evidence, not a claim the application inspected or
   controls an external provider. Never invent a checkout URL or bank account.
5. Expiry must be future and no later than 48h from preparation or 24h before
   the agreed service date, whichever is earlier. The current intake has a date
   plus documented hours, not a structured appointment timestamp; the cutoff is
   conservatively based on the stored moveDate instant. This may shorten
   validity rather than extending it beyond the approved limit.
6. Prepare a revision and preview its stored PDF. Preparation freezes all
   customer-facing content and payment request; it does not send or assign a mover.
7. Send the revision to its frozen recipient. The email has the same amount,
   currency, version, expiry and payment instructions, with the exact stored
   Spanish PDF attachment. English PDF fields remain future-only. Existing mailbox activation, migration isolation
   and transactional sending approvals remain in place. No real send is
   authorized by this implementation or its synthetic tests.

## Delivery, retries and recovery

Each revision has one durable send intent, pinned to its first dispatch language.
Concurrent sends serialize on the quote, cannot create new intents, and cannot
race review edits/reopening. Accepted attempts are idempotent; transport
acceptance is recorded with the exact revision and recipient. Staff cannot
manually assert Sent using the old PDF send recorder.

A definitive rejection/preflight block is Failed; retry keeps the same intent
and payload. Timeout, crash and accepted-provider/local-write failure are
Unresolved; do not resend. “Check acceptance evidence” only reads the shared
inbox's durable accepted provider identity and verifies the recipient and exact
PDF bytes. It does not make a provider call or send anything. If reconciliation
has no matching proof, it fails closed and preserves the unresolved state.

The shared inbox must first reconcile any provider/local persistence gap using
its established provider evidence workflow. An expired/superseded offer is not
reactivated by this reconciliation action.

## Revisions, old PDFs and funds

Sent content is append-only; dispatch controls are separate from immutable
snapshots and stored PDF bytes. Revising a sent quote uses controlled reopening
and records a reason. Customer change requests use the same controlled
supersession checks, returning directly to In review. Creating a replacement
prepared revision supersedes earlier prepared revisions atomically.

Application checkout and PDF routes reject stale revision identities, closed,
expired or superseded offers. Legacy estimate PDF routes cannot present old
estimates once final revisions exist. Downloaded PDFs or copied externally
hosted URLs cannot be remotely revoked by this application. Before reissue,
every external hosted link must have recorded provider-deactivation evidence
or explicit manual financial reconciliation. The UI never claims automatic
provider deactivation. Checkout through the application is also blocked after
that reconciliation is recorded.

Service/payment obligations block reopening and reissue; existing collection
records keep their original offer association. They must never be copied to a
new revision. TOKU, actual charges/refunds and payment expiry/loss automation
remain separate planned work.

## Migration and checks

Apply reviewed migrations **0017** and **0018** to an approved target before
activation. ORM schema export alone does not install append-only/evidence
triggers. No source or production migration runs automatically on task merge.
The preview launcher applies these two idempotent migrations only to its
explicit loopback, marker-verified rehearsal database.

`quote_final_offer_states` contains private PDF/contact/payment data and is
excluded from clean-launch imports, like quote snapshots and delivery history.
Do not include it in setup-only exports.

`server/services/finalOffers.db.test.ts` installs both guard migrations in a
disposable synthetic PostgreSQL database and injects isolated transports. It
checks exact PDF contents, provider acceptance, stale fingerprints, concurrent
sends, supersession, unsafe links and payment non-transfer. No real email,
provider checkout or monetary operation is exercised.

## Managed payment preparation and delivery

Choose **Toku** when preparing an MXN offer to freeze a `toku_pending` request.
Identical preparation submissions reuse the existing current revision; changing
reviewed terms requires a fresh revision. This does not create a provider debt.

The review's **Enviar cotización** sequence is:
1. Prepare and preview the immutable commercial revision.
2. Request its copy-only Toku operation using the frozen payment-request UUID.
   Quote-management permission suffices for this scoped request; it does not
   grant Payments, operation approval or refund authority.
3. Finance reviews and approves the exact existing operation through Payments.
   The worker retains its activation, configuration and exact-payload gates.
4. Refresh readiness and explicitly bind the accepted, open provider session.
   Binding requires the expected offer version and exact amount, MXN currency,
   contact, deadline and copy-only delivery. Simulation and unresolved provider
   outcomes cannot bind.
5. Preview the outgoing bound PDF, choose a delivery channel and explicitly send.
   Email is the verifiable primary channel. Provider acceptance establishes Sent;
   neither acceptance nor queued status establishes delivered/read.

`0028_final_offer_payment_binding.sql` is an additive reviewed migration. It
adds the append-only manifest and unique bound-link index, retaining original
preparation PDFs alongside bound ES/EN PDFs. Quote terms/payment instructions
are never rewritten. Email, customer PDF, checkout and reconciliation select
the bound artifacts. The manifest pins snapshot, operation and artifact hashes,
actor and time. Binding cannot be replaced, removed or added after a send intent.
Install this migration through the approved schema rollout before releasing code;
the preview launcher installs it only on its marker-verified disposable database.

Unknown send outcomes block blind resend. Local recovery may project an
already-accepted durable operation only when identity, recipient and exact
outgoing attachment match. If acceptance or provider session evidence is
missing, Finance/provider reconciliation is required, not another debt or send.
Provider refusal remains distinct from uncertainty. Expired and superseded
revisions fail all execution and checkout checks.

WhatsApp currently has no persisted verified sender/template approval contract,
so integrated revision dispatch is disabled rather than inferred from credentials.
Manual text and encoded `wa.me` handoffs preserve exact revision/payment references
and normalize Mexico/E.164 recipients. The UI states that the application did not
send the message; these actions never establish Sent. No new provider onboarding,
credential-based activation, or delivery/read assertion is introduced.

Synthetic coverage includes `server/finalOfferDelivery.browser.test.ts` and
`shared/finalOfferDelivery.test.ts` in addition to the guarded DB suites.
These fixtures do not establish real signed-in Clerk or live transport readiness.
