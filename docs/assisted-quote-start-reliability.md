# Assisted quote start reliability

The allocation repair documented here is distinct from the 2026-11-05 P0001
incident. A source guard-chain reproduction now rejects initial ownership for
new restricted Ventas grants. See [the current investigation](ventas-assisted-sales-incident.md).
Prior successful ORM-fixture tests do not establish the guarded journey works.

## Cause and repair

The number-allocation error was reproduced with PostgreSQL error `25006`:
`nextval` was attempted on the read-only general connection. The sequence's
existence alone did not make the operation writable.

Both assisted endpoint aliases now establish the approved quote-writing context
after authentication, staff authorization and active Sales/quotes access. Only
draft creation, draft PATCH, resume POST and finalize POST receive this scope.
General admin writes, discard, background work and outbound services are not
enabled by this repair. Both request and transaction contexts expire.

Number allocation uses the existing sequence without request-time schema
creation, sequence resets or a fabricated fallback number. Missing approval,
schema readiness, sequence or sequence privileges fails closed.

Creation and its audit evidence commit together. The start key is bound to the
operator and submitted identity; concurrent retries on either alias return the
same saved draft. A changed submission cannot reuse an already committed start.
The retry key does not expose customer data or grant public access to a quote.
An authenticated, operator-bound, read-only lookup can recover the saved quote
from that key alone. After reload the operator can open it without reconstructing
contact details, or explicitly acknowledge the saved draft and retire the key
before starting a different quote. A not-found lookup retains the key so that
an older in-flight request cannot turn the next attempt into an accidental
duplicate.

## Customer step

- Search is optional. A name plus valid email or phone can start a lead without
  creating an account or requiring customer login.
- Selecting an active client fills all contact fields and shows the chosen
  identity. Clearing or changing the client removes stale contacts and local
  quote-session data. Contact overrides do not change the client profile.
- Exact matches require explicit association or confirmation of a separate lead.
  The backend checks matches even when no search was performed.
- Searches, no results and failures have distinct states. Old search responses
  cannot replace newer results.
- Known failures retain the form; uncertain outcomes offer recovery of the
  original attempt. An opaque key survives reload without storing customer
  information. Database exceptions are never shown to the user.

## Verification

The following isolated suites passed with synthetic identities and disposable
databases, without restored-data writes or real customer contact:

- `server/assistedQuoteStart.integration.test.ts` — actual routes in production
  existing-platform/read-only mode, both aliases, allocation failure reproduction,
  successful starts, save/resume, attribution, retries, concurrent numbering,
  missing readiness, rollback, expired context and retained safety restrictions.
- `server/assistedQuoteStart.browser.test.ts` — actual form and wizard components,
  selection/change/clear, optional search, duplicate choices, stale responses,
  rapid clicks, English/Spanish errors, key-only unknown-outcome recovery,
  reload with changed input, recovery failures, and explicit new-start
  acknowledgment in the same tab.
- `server/assistedSalesAccess.integration.test.ts`
- `server/assistedSalesAccess.browser.test.ts`
- `server/assistedDraftClosure.integration.test.ts`
- `server/quotePersistenceRepair.integration.test.ts`
- `server/ancillaryServices.integration.test.ts`
- `server/privateLogging.test.ts`

`npm run check` and `npm run build` passed. The managed development workflow was
restarted and serves normally. The preview screenshot reaches the sign-in page;
it is not evidence of the real signed-in assisted-sales screen.

No publishing, production SQL writes, migrations, permission reassignment,
sequence reseeding or safety-flag changes were performed. An authorized publish
and live signed-in verification remain separate release steps.
