---
name: Commercial lifecycle intent
description: Owner-requested sales process and policy boundaries for quote workflow planning.
---

Commercial must include assisted sales as well as its existing commercial
permissions. Keep a separate Ventas role for sales-only staff; do not solve a
Commercial employee's assisted-sales denial by switching their assignment.

**Why:** The owner explicitly corrected the proposed account-role switch:
“we need commercial to do ventas... and we will have pure ventas roles as well.”

Anyone with access to the Ventas organization/workspace and dashboard must be
able to see and create assisted sales, regardless of their assigned role name.

**Why:** The owner clarified: “anyone with access to the ventas organization and
dashboard should be able to see and make assisted sales.” This supersedes the
earlier requirement for a separate stored assisted-sales capability.

**How to apply:** Use the active role's Sales/quotes module permission for both
assisted-sales UI and server operations. Do not require a separate capability
grant, change Miguel's assignment, union inactive roles, or weaken staff checks.

The owner wants New → In review → Sent to customer → Confirmed, with Cancelled and Lost as distinct closure outcomes.

**Why:** The existing quote review and approval process has not been revisited in a while and the owner considers its logic outdated.

**How to apply:** Review must include customer contact and validation of inventory, availability and preferred dates, access, hours and other pricing details before sending the final quote with a payment link. Sent monitors payment; Confirmed requires payment evidence, and Sent requires actual sending evidence. Allow manual stage changes only with safeguards. Paid cancellation needs a reimbursement policy; unpaid opportunities that do not close need Lost reasons. Keep admin assignment, historical attribution, change/activity tracking and analytics throughout. Prioritize different sections by stage while retaining an always-available full-details tab.

Manual forward-stage actions belong directly below the lifecycle summary,
before the stage details, and require explicit action-specific confirmation.
The Nueva ownership popup is the model, not a navigation shortcut.

**Why:** The owner could not reach progression without scrolling through intake,
availability and review content and explicitly requested the existing ownership
confirmation meaning and safeguards be preserved across forward actions.

**How to apply:** Keep preparation details below, connect upper controls to real
commands, and retain action-specific reasons, acknowledgements and evidence.
Do not turn lifecycle indicators or navigation links into stage-jump controls.

Nueva must make inventory volume and weight visible for Commercial's intake
review, not only show item counts.

**Why:** The owner reported missing volume and weight and asked to ensure Nueva
displays what the Commercial team should be reviewing.

**How to apply:** Audit both the saved load evidence and its display; empty
operational requirement fields alone do not establish that an inventory has no
volume or weight. Distinguish supported estimates from unknown measurements.

The owner explicitly approved full payment of the final quote amount as the requirement for Confirmada. Deposits and partial payments cannot satisfy confirmation.

**Why:** The owner selected “Full quote amount” when asked what payment must be required before confirmation.

**How to apply:** Use verified payment of the full final quote total consistently across transitions, customer/admin screens, service handoff and analytics; waived or deferred balances are not paid.

The exploratory validity and refund discussion has been superseded by the approved policy described in [Commercial approval](quote-commercial-approval.md). Do not treat the earlier “typically 48 hours” discussion as the current rule.

**Why:** The owner resolved the deadline, refund and closure choices in follow-up approval forms; the earlier exploratory note is stale.

**How to apply:** Consult the current approval ledger and preserve the separate production-activation boundary. TOKU integration remains separate work; do not include its implementation in the lifecycle overhaul.

Unfinished moving requests started by customers or assisted sales need the
visible stage **Iniciada**. The Commercial team must see and finish these drafts
with the customer on the phone so they become formal quotes and eventually
closed sales. This supersedes the earlier creator-only visibility/continuation
rule for public and assisted drafts, not the separate discard permission.
The owner also specified that all drafts become Iniciada quotes and receive the
same quote visualizations and deletion treatment, rather than remaining hidden
in a separate draft-only workspace.
Iniciada replaces the former user-facing “Drafts” category and terminology; it
must not be introduced as a second category alongside Drafts.

**Why:** The owner requested this after discovering that a saved customer draft
was absent from received quotes, and explicitly requested a thorough canvas of
the Commercial flow and all affected platform views.

**How to apply:** Keep Iniciada visibly separate from actual submission and
sales credit. Preserve customer ownership and original source/creator when a
colleague continues a draft. Keep active Sales workspace authorization, normal
submission validation, and protection of discarded records.

The Commercial team must also be able to mark an **Iniciada** opportunity
**Cerrada – Perdida** using the same loss reasons, explanation, UI and retained
history as later stages.

**Why:** Customers sometimes tell the team they no longer need the service
before staff have completed and submitted their request.

**How to apply:** Do not force submission to record a loss or grant submission
credit for closing an unfinished request. Controlled reopening must restore
unfinished capture rather than skip to review.

Ordinary users may discard only their own eligible assisted drafts, even after
follow-up reassignment. Superadmins may discard any eligible assisted draft
individually. Discard retains history; it is not deletion or bulk closure.

**Why:** The owner's earlier creator-only discard policy was not replaced by
the request for team collaboration.

**How to apply:** Use immutable original assisted creator evidence, never mutable
follow-up assignment or current collaborator identity. Shared visibility and
continuation do not confer another creator's discard right.

Discard activation must be verified in the environment the user is actually
using, independently of a successful code merge or task-workspace test.

**Why:** Repeated disabled-button reports came from missing target-local schema
and operation activation even after an isolated task reported success. A local
preview repair does not establish managed development or published readiness.
Later, the owner's reported hostname was confirmed to be the current preview,
while its standalone inspector was green and its signed-in UI still reported
missing safeguards. Production catalog findings did not explain that preview
contradiction.

**How to apply:** Verify the current preview's selected target after restart,
prepare the separately approved managed development schema for Publish, and
recheck production safeguards and writer readiness after publication. Preserve
the separate operation approval and general read-only/outbound restrictions;
never describe a prepared release as a verified live discard.
Also distinguish standalone capability calculations from authenticated request
results, even on the same hostname. Resolve contradictory evidence through the
actual request path; do not substitute production diagnosis or another schema
activation for a successful authenticated synthetic discard in the reported
preview. If that session is unavailable, report verification as blocked.
