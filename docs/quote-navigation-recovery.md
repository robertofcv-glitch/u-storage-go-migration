# Quote wizard navigation recovery

## What the screenshot establishes

The supplied inventory screenshot contains retained inventory and a rejected
`STORAGE_MEASUREMENTS_UNAVAILABLE` write. Rejection deliberately prevents Next
from advancing: it is not evidence that its event handler is missing. Separately,
Back previously looked enabled during a pending save although its handler refused
to move. The controlled browser fixture reproduces the measurement rejection
on inventory without contacting a real database, provider or customer.

This repair does not install measurement columns, activate save readiness,
change production configuration, submit the failed customer quote or publish.
See `assisted-existing-storage.md` for the separately approved rollout boundary.

## Supported orders and behavior

| Audience | Order |
| --- | --- |
| Public submit-first guest | Details → Contact → Inventory → Services → Review |
| Authenticated customer / assisted capture | Details → Inventory → Services → Review |
| Legacy account-last consumer | Details → Contact → Inventory → Services → Review → Account |

Next validates and saves the applicable step, then advances once. Invalid input
stays with its field error or a step warning. Unavailable required evidence
stays with a recovery explanation, not a false saved acknowledgement.
Enter in an earlier form cannot submit the final quote. Fast repeat activation
is locked through the step replacement as well as through its requests.

Back and step indicators expose the same pending lock as their handlers.
After a failed request they become available again. Going backward does not
reset addresses, contact, dates, inventory, notes or measurement values.
Backward visited-step navigation remains available; a forward visited-step
click must use the same Next gate, and distant forward jumps explain that
the intervening steps must be verified. A previous visit is not proof that
new edits have been saved.

## Request and acknowledgement rules

- Wizard requests have a 20-second deadline covering headers and body. The
  existing coverage check retains its separate 10-second unverified-coverage
  policy. There is no automatic retry of a timed-out write.
- A timeout means the save was **not confirmed**, not that the server rolled
  it back. Retry uses the same session/draft. Public server session locking and
  session lookup already normalize retries to one draft; assisted updates use
  the existing active-draft transaction/row lock. Those server rules were not
  changed here.
- Whole save operations, including acknowledgement processing, are serialized
  for all audiences. Identical pending snapshots coalesce. Superseded queued
  snapshots are retired before transport; an in-flight write precedes the
  newest queued snapshot. One stalled request plus a newest queued request
  can each consume its own deadline, but cannot hold the queue indefinitely.
- A successful response retains draft identity even if edits arrived during
  the request. Only a current input snapshot may clear its error or authorize
  progression. A malformed success without a saved identity is not success.
- Coverage, estimation and final progression check current inputs after awaits.
  Changed input gets a review/retry explanation; late estimation cannot provide
  evidence for newer inventory. A response after a deadline cannot advance.
- Retry actually writes the retained input; it does not just clear the notice.
  Its immediate lock also blocks Next/Back while that navigation-related retry
  is pending. Measurement autosaves still use the same ordering.

Mandatory assisted existing-destination area and estimated height remain
mandatory, including when the failure appears before Services on a resumed
draft. There is no continue-without-measurements escape for that case.
Optional move-out disclosure retains the explicit continue-without-origin-
measurements choice. No reference sizes, rental cards or fit rules are redesigned.

## Repeatable evidence

Run `npm run test:quote-navigation` and `npm run check`.

The navigation suite uses the real wizard, real stylesheet, a controlled
provider fixture and allowlisted synthetic responses. Spanish starts at 390px
and English at desktop width; each also changes to the other layout without
remounting entered values. Assertions target rendered destination controls,
inventory quantities, retained inputs, session/draft identities, write/estimate
counts, absent final submission, and unexpected transport/browser exceptions.
It exercises the orders above, validation, rejected required measurements,
HTTP/offline estimation, pending contact edits, delayed obsolete inventory
evidence, header timeouts, malformed save responses, offline saves, Back,
keyboard/repeated Next and Retry overlapping measurement edits/autosaves.
Unit deadline checks also cover a stalled response body and caller cancellation.

Existing storage suites independently cover optional move-out skip and retained
area/height, mandatory move-in validation, review, branch-specific evidence and
submission under controlled conditions. Server suites use disposable synthetic
databases, never the restored or production dataset.

These are isolated Chromium checks, not real Clerk sign-in or Safari/Firefox
evidence. The signed-in customer and assisted screens are exercised by audience
props in the isolated fixture, not by impersonating a live user. Passing these
checks cannot resolve or certify the separate target-specific measurement
schema/save-readiness incident on main. A real signed-in save/reload and final
submission remain part of that separately authorized handoff.

### Verification result — 2026-10-28

The final stable navigation run passed all eight audience/language scenarios
(nine Node test results including their parent). Passing checks also include:

- `npm run check` (TypeScript and platform dropdown audit)
- `npm run build`
- `client/src/lib/quoteRequest.test.ts`
- `server/publicQuoteSaving.browser.test.ts`
- `server/assistedStorage.browser.test.ts`
- `server/existingStorageAssessment.browser.test.ts`
- `server/quoteLimitRecovery.browser.test.ts`
- `server/assistedStorage.integration.test.ts`
- `server/quoteSubmission.integration.test.ts`

The final navigation run uses real elapsed request deadlines. An earlier
virtual-clock run left Framer Motion's exiting inventory visible after the
header advanced; another exploratory run was invalidated by a source hot reload
during a pending request. Neither is included as passing evidence. The stable
rerun completed without those test-environment interruptions, browser exceptions
or unexpected transport.

The restarted preview served the public `/quote` entry at narrow-mobile width
without a rendering exception. Its visual capture is in the ignored generated
artifacts directory. No real signed-in customer/staff walkthrough, customer
save/replay, schema activation or production configuration change was performed.
