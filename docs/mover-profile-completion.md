# Company profile completion and team invitations

## Established requirements

Self-service onboarding requires only a nonblank company name, up to 200
characters. Contact, tax, vehicle and service fields remain optional. Optional
values must still have valid types and existing numeric bounds when supplied.
Company approval, document review, personnel identity links, fleet readiness,
dispatch and execution remain separate checks.

Administrative creation can legitimately produce an approved Mover whose
profile has not been completed. An approved status is not evidence that the
company-profile completion save happened.

## Safe owner completion path

1. Select the intended Mover in Company & team.
2. Review the separate ownership, approval and profile notices. The profile
   notice lists actual missing requirements. When the stored name is already
   valid, it explains that an authorized save must confirm completion.
3. Choose **Complete company profile**, review the existing profile and save.
   The selected company stays explicit throughout. A valid profile save records
   the actor, membership and completion transition in company activity history.
   A flag-only request cannot reconcile completion.
4. Return to Company & team. Readiness is fetched again. An invitation draft
   can survive this direct round trip only for the same membership/company.
   Draft email details stay in memory, not browser persistence.
5. Explicitly submit the administrative email invitation. Saving the profile
   never sends it automatically. The invitation remains pending until the
   matching verified account accepts. Report the real email outcome, not
   assumed inbox delivery.

Missing protected personnel setup does not block this administrative path.
It still blocks Operativo linking and access; do not install its schema or
auto-link anyone as part of profile completion.

## Current target evidence and live-repair boundary

The read-only development lookup found no company matching U-Storage Go.
The production read-only query could not run because this task session lacked
authenticated production database access. Earlier company/owner/approval
evidence therefore remains **unconfirmed**, not evidence of current readiness.
No live company/account changes, invitation sends or publication were performed.

Before any agent-led live repair, obtain authenticated read-only evidence for
the exact target: canonical company/profile relationship, active owner
membership, approval, company name validity and stored completion state.
Then present a target-specific proposal naming the selected company, authorized
actor and exact profile values to be saved, expected audit transition and
independent gates that will remain unchanged. Obtain separate approval before
executing it. Do not repair with SQL flags, mass reconciliation, ownership or
approval changes. An owner can instead use the explicit profile-save path above.
