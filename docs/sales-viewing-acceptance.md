# Sales viewing permission acceptance

## What was checked locally

Isolated fixtures model an active, custom Operaciones-shaped role with
`module:quotes`, an active admin assignment, and false legacy permission flags.
They are not the affected person's session, nor evidence that production schema,
role selection, data availability or provider sign-in is working.

The reviewed collaboration policy already allows Sales staff to see and continue
public/assisted Started requests. This change does not make those requests
creator-private or transfer the independent creator-only discard right.
Accounts outside Sales cannot read another customer's private Started request.

## Request map and boundaries

| Surface | Viewing dependency | Action boundary |
| --- | --- | --- |
| Ventas navigation and direct pages | active role's `module:quotes`; existing page guard | no role or module policy changes |
| list, export, attribution, assisted overview | existing module authority; list/export retain draft policy | assisted capture retains its existing independent module-based policy |
| quote detail, commercial stage, history, activity, timeline | active account and selected-role quote authority; existing draft/closure checks | no management flag needed merely to read |
| documents, attachments and attachment bytes | same quote viewing check; attachment/document must belong to quote | upload/delete keep management checks |
| customer-shaped quote/PDF read routes | existing owner branch or bounded staff quote viewing | customer commercial decisions remain owner-only |
| legacy PDF save/send and recalculate routes | not read dependencies | customer-owner or selected-role quotes module plus independent legacy management flag |
| owner filter | display owners already in the permitted list | eligible mutation-owner selection remains management-only |
| read-only detail | quote, stage, documents, attachments, timeline | no unconditional user lookup, owner picker, finance editor, review editor or dispatch helper |
| managed detail | separate verified `canManageQuotes` or active wildcard | existing backend action checks stay authoritative |
| service operations | unchanged service capabilities | a quote read is not a service-action grant |

Missing data is 404; discarded starts remain 410. Authorization verification
failures are 503. Downstream service/schema failures remain explicit errors.
The read-only UI never turns failed document/attachment reads into an empty list.
The existing application identity boundary cancels/removes authorization-dependent
queries on active-role changes without clearing account identity; detail reads
also carry the identity/active-role context and consume abort signals.

## Controlled acceptance in the affected environment

Do this only after the reviewed code is merged and the owner authorizes the
environment check. No role grants, flag updates, policy changes, impersonation,
database repairs, outbound sends or publishing are included in this task.

1. Have the affected person sign in normally. Record only the environment,
   timestamp and selected role's display name; do not copy cookies, tokens,
   customer data or credentials.
2. Confirm that the selected role is the intended active Operaciones definition.
   If it is stale or unavailable, stop and select an already-assigned valid role.
   Do not repair roles or change flags to make the check pass.
3. Enter Ventas through navigation. Open one already-permitted submitted quote
   from the list, then open the same direct URL in a new tab.
4. Confirm the read-only explanation, contact/route, inventory, requested date,
   storage context, add-ons, current stage, documents/attachments and history.
   Use an already-existing document only; do not generate or send one.
5. Confirm no editing, reassignment, mutation-owner picker, finance decision,
   dispatch action or service command is offered by the read-only detail.
   In network inspection, verify that management-only helpers are not requested.
6. If a document, timeline source or schema is unavailable, record the endpoint,
   HTTP status and safe error code. Treat 5xx as unavailable, not denied or empty.
   Do not change fleet schema or company setup as part of this acceptance.
7. Switch to an already-assigned role without quote access, if one exists.
   Confirm the previous quote and helper data disappear and direct access is
   denied. Switch back and verify fresh authorized data. Do not add a role
   merely to perform this step.
8. With a separately authorized superadmin session, confirm the normal managed
   view still loads. Do not perform a mutation or impersonate the affected user.
9. Record pass/fail per step and stop on any inconsistency. Real mutation-denial
   probes belong in synthetic tests, not against a real customer's quote.

If the affected person cannot participate, report the real-session check as
**not performed**. Synthetic success does not close that acceptance gap.
