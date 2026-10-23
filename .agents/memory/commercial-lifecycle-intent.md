---
name: Commercial lifecycle intent
description: Owner-requested sales process and policy boundaries for quote workflow planning.
---

Commercial must include assisted sales as well as its existing commercial
permissions. Keep a separate Ventas role for sales-only staff; do not solve a
Commercial employee's assisted-sales denial by switching their assignment.

**Why:** The owner explicitly corrected the proposed account-role switch:
“we need commercial to do ventas... and we will have pure ventas roles as well.”

**How to apply:** Admit the assisted-sales capability for Commercial and Ventas
only, still requiring the quotes module and an explicit stored grant. Review a
shared-policy production diff and affected accounts before applying it.

The owner wants New → In review → Sent to customer → Confirmed, with Cancelled and Lost as distinct closure outcomes.

**Why:** The existing quote review and approval process has not been revisited in a while and the owner considers its logic outdated.

**How to apply:** Review must include customer contact and validation of inventory, availability and preferred dates, access, hours and other pricing details before sending the final quote with a payment link. Sent monitors payment; Confirmed requires payment evidence, and Sent requires actual sending evidence. Allow manual stage changes only with safeguards. Paid cancellation needs a reimbursement policy; unpaid opportunities that do not close need Lost reasons. Keep admin assignment, historical attribution, change/activity tracking and analytics throughout. Prioritize different sections by stage while retaining an always-available full-details tab.

The owner explicitly approved full payment of the final quote amount as the requirement for Confirmada. Deposits and partial payments cannot satisfy confirmation.

**Why:** The owner selected “Full quote amount” when asked what payment must be required before confirmation.

**How to apply:** Use verified payment of the full final quote total consistently across transitions, customer/admin screens, service handoff and analytics; waived or deferred balances are not paid.

The exploratory validity and refund discussion has been superseded by the approved policy described in [Commercial approval](quote-commercial-approval.md). Do not treat the earlier “typically 48 hours” discussion as the current rule.

**Why:** The owner resolved the deadline, refund and closure choices in follow-up approval forms; the earlier exploratory note is stale.

**How to apply:** Consult the current approval ledger and preserve the separate production-activation boundary. TOKU integration remains separate work; do not include its implementation in the lifecycle overhaul.
