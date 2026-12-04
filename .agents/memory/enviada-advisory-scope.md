---
name: Temporary quote progression
description: Warning-based administrative quote progression during stabilization, without fabricating financial or delivery evidence.
---

During stabilization, the owner wants quotes to move forward with warnings when
workflow requirements are missing, rather than hard progression barriers.
This includes Enviada → Cerrada–Programada for quotes advanced without sending.
The earlier Enviada-readiness-only scope does not prohibit this explicitly
requested administrative progression.

**Why:** The owner said to allow quotes to flow with warnings until everything is
working, and to restore workflow safeguards later. They also required use of
existing roles and permissions, with no backdoors.

**How to apply:** Administrative queue movement uses quote-management authority;
it must not require payment-verification power when no payment is being verified.
Actual payment confirmation still needs the existing financial permission.
Keep warnings and actor history visible. Do not fabricate payment, acceptance,
delivery, contract details or resource reservations to satisfy a stage gate.
Keep authentication, authorization, audit integrity, idempotency, financial
obligations and duplicate-service protection. Optional supporting documents are
not a prerequisite for an explicit, audited administrator payment attestation.
This is not permission to activate providers, modify production schemas, erase
financial obligations or relax unrelated operational commands.

The owner superseded the repeated commercial-confirmation gate for physical
completion: a service already En curso must be allowed to reach Realizado,
including historical backfill, without rechecking payment, customer acceptance
or current preparation approvals.

**Why:** The owner said Services already represents sold and paid work and that
these repeated blockers create friction, especially while backfilling.

**How to apply:** Separate attributable physical performance from missing
commercial evidence. Keep permissions, evidence, version checks, idempotency,
terminal immutability and explicit cancellation protection. Do not fabricate
payment, acceptance, original timestamps or retrospective preparation approvals.
Readiness requirements belong before departure, not as renewed completion gates.
