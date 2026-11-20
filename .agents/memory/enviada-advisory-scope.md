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

Explicit manual payment confirmations during historical catch-up may use payment
dates before quotation creation or sending. Keep the actual payment timestamp
separate from when the administrator records/verifies it; existing receipt dates
remain immutable. Provider confirmations and ordinary receipt verification do not
inherit the manual catch-up exception.

**Why:** The owner explicitly requested backdated payment inputs for historical
records, while retaining existing permissions and duplicate-payment protection.
