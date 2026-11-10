---
name: Quote commercial approval boundary
description: Keep sales confirmation independent from dispatch and require explicit owner approval for financial and compatibility rules.
---

Quote lifecycle is shared sales context, not All details content. Keep the
compact summary and lifecycle before workspace tabs, with review, editing and
finance controls remaining in their respective workspaces.

**Why:** The owner explicitly requested this separation so changing tabs never
changes the lifecycle context or moves full editing workspaces into the summary.

**How to apply:** Reuse verified commercial evidence for summary presentation;
do not duplicate command workspaces or infer successful progress from legacy
operational labels.

The owner-requested sales lifecycle is Nueva → En revisión → Enviada al cliente
→ Confirmada, with Cancelada and Perdida outcomes; wizard drafts remain separate.
Confirmation depends on verified required payment, not mover assignment. Offer
expiry is a Sent indicator, not an automatic Lost outcome; paid quotes cannot
be Lost.

**Why:** The requested replacement deliberately separates sales from operations.
Historical labels, service creation, waived/deferred collection states and partner
acceptance cannot establish actual sending or paid money. No deposit or refund
percentages may be silently enabled.

**How to apply:** Read the approval ledger and contracts in
`docs/quote-lifecycle-policy.md`, `docs/quote-lifecycle-compatibility.md` and
`docs/quote-lifecycle-payment-migration.md` before downstream changes. Require
explicit owner approval of exact financial rules and an evidence-backed
record-level compatibility diff before activation or migration; task/plan
acceptance is not financial approval.

The owner selected full payment for confirmation, offer validity of 48 hours or
until 24 hours before service (whichever is less), explicit customer acknowledgment,
and automatic closure of unpaid expired offers with admin lead reactivation.
All refunds initially require super-admin approval; eventually other approvers
should be assignable. Allow policy changes later.

**Why:** These were explicit owner decisions, not the original deadline/deposit
proposals. Do not substitute the older 12-hour service cutoff.

**How to apply:** Use the policy approval ledger for exact approved details.
Future policy versions and assigned approvers
must not retroactively change acknowledged terms or automatically broaden access.

The owner resolved refunds as: first 24 hours after verified full payment, full
minus the transaction fee; thereafter 50% of the total minus the fee; at or within
48 hours before service, zero refund even during grace. On 10,000 paid with a 300
fee, the 50% refund is 4,700, not 4,850. Automatic unpaid-expired closure requires
24 hours after expiry **and** two recorded follow-up attempts. Partial, late,
duplicate or reversed funds stay in finance review without automatic confirmation,
refund or loss closure.

**Why:** The owner's explicit clarification superseded an earlier inconsistent
full-refund-until-48h statement and selected the exact fee calculation and closure
conditions.

**How to apply:** Keep service-cutoff precedence, fee evidence, super-admin
refund approval and no-paid-loss guards across every API/job/UI path. Reactivating
a lead requires a fresh review/offer, never reopening an expired payment link.

Provide one central place in Admin Settings to adjust all commercial rules later,
including refund approvers, not scattered hardcoded controls.

**Why:** The owner explicitly requested a place to adjust all these rules later.

**How to apply:** Use versioned draft/preview/approval/history and pin accepted
terms to each offer so later adjustments do not silently rewrite commitments.
The design contract names this workspace; documentation alone is not a built UI.

An additional collection does not inherit the original offer's cancellation or
refund authorization. Do not extend an original-offer refund formula to those
funds without a separate financial-policy decision.

**Why:** The owner explicitly requires additional charges to preserve the original
offer and confirmation, while excluding changes to approved fees, refund limits
or authority. Existing approval does not authorize a new remedy for that money.

**How to apply:** Keep additional funds separate from original full-payment
confirmation and require individual finance review for cancellation involving
them until a supplemental-funds policy is approved. Late incoming evidence can
arrive after a cancellation request or approval, so recheck obligations at each
approval and new execution intent, not only when cancellation is requested.

Managed payment-link binding must not rewrite a frozen commercial offer or
retroactively replace the artifact used as send evidence.

**Why:** Provider link creation requires an existing offer identity, while offer
preparation already produces PDFs. Treating these as one implicit step would
permit a stale PDF, guessed payment path or altered customer commitment.

**How to apply:** Follow the staged preparation/binding contract in
`docs/commercial-stage-experience.md`: retain immutable commercial terms and
artifact history, bind once before any dispatch, and reconcile against the
exact bound outgoing artifact. Implementation evidence never substitutes for
approved production schema installation or outbound activation.

For composed final-offer delivery, use copy-only provider link creation and keep
managed checkout unavailable until verifiable revision-specific send acceptance.
Manual WhatsApp handoffs must not unlock payment or establish Sent.

**Why:** Creating a provider link must not silently send a second independent
customer message, and opening a browser composer is not provider send evidence.

**How to apply:** Keep Finance approval and link readiness separate from delivery;
recover exact locally accepted identities rather than recreating debts or sends.
Apply account, operation and origin holds equally to already-disclosed public
payment URLs and signed-in checkout; customers retain old message links after
the dashboard closes access.

Requotes retain the same opportunity/quote number and get a new offer revision.
Enviada should focus on payment monitoring, reminders and controlled return to
review. Manual confirmation is the interim experience; eventual authenticated
payment integration should support automatic advancement to the payment-backed
booking state (visibly Cerrada – Programada), without a fleet scheduling gate.

**Why:** The owner selected same-number revisions and explicitly requested
automation-ready foundations while payment is handled manually.

**How to apply:** Keep one evidence-backed, idempotent confirmation contract.
Do not interpret a manual checkbox, uploaded receipt or provider initiation as
verified funds; preserve original sends and payment attribution on requoting.

The owner wants paid-price amendments with the financial difference tracked:
an additional payment for an increase or partial refund for a decrease. Provider
capabilities may later require full refund plus a new charge; manual difference
collection/partial refund is the immediate scope.

**Why:** The owner explicitly rejected treating paid requests as uneditable and
asked to retain a difference-based payment/refund record.

**How to apply:** Use a linked amendment rather than overwriting frozen paid
terms or ordinary unpaid reopening. Preserve existing refund approval authority,
original payment history and service identity. This approves the amendment
workflow direction, not provider activation, guessed fees, cancellation penalty
application to price corrections or automated refund/recharge execution.

Paid amendment settlement does not authorize changing booked resources or dates
automatically. Keep original confirmation while proposed changes are reviewed.

**Why:** The owner explicitly separated financial difference settlement from
operational changes and prohibited automatic amended-service dispatch.

**How to apply:** Require existing sourcing/operations authority before promising
the changed service, even after collecting an increase or executing a refund.
