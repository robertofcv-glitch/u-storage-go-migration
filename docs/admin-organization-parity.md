# Organization parity and compatibility

The generalized `companies` and `company_memberships` tables are the canonical
organization model. `mover_profiles` and `partner_company_memberships` remain
supported as compatibility records for existing integrations and deep links.
They are not silently removed or merged.

`GET /api/admin/organization/reconciliation` is a read-only report. It compares
legacy partner identities and membership IDs with generalized records,
deterministically sorts discrepancy IDs, and reports `parity: "review"` when a
record is missing or more than one generalized company references the same
legacy mover profile. Ambiguous records require an operator decision; the
report never chooses a winner or performs a migration.

The generalized membership synchronization triggers in migration `0003` keep
partner records aligned while the observation window is open. Any future
backfill must be deterministic, idempotent, auditable, and reversible. A
successful report is evidence for a read cutover, not permission to delete
compatibility data.

Canonical organization responses are available from:

- `GET /api/admin/organization/companies`
- `GET /api/admin/organization/users`
- `GET /api/admin/organization/users/:userId/impact-preview?operation=suspend|reactivate|delete`
- `GET /api/admin/companies/:companyId/impact-preview?operation=suspend|reactivate|delete`

Legacy `/api/admin/companies` and partner/mover routes intentionally remain
available until parity and rollback criteria are met.

Platform role authorization and the separate, read-only role-policy repair
preview are documented in [platform-admin-access.md](platform-admin-access.md).
Organization compatibility routes are not authorization bypasses.

## Account identity presentation

Account labels show the person's name and the authorized account email together.
Missing names and missing account emails have explicit Spanish/English labels;
an email used as the stored name is not repeated as the person's name. Company
names, classifications, roles and statuses remain separate. Intake and business
contact addresses never fill missing sign-in identity. Pending invitations show
their invitation address and state, not a claimed verified account.

| Surface | Identity source / behavior |
| --- | --- |
| Organization users and account details | Existing authorized user response; account identity remains beside relationships |
| Organization Empresa/Mover rows | Owner projection from the same company-authorized response; search includes visible owner/member names and emails |
| Company details and team | Existing authorized member projection; unlinked invitation accounts remain null |
| Add, remove, move and ownership transfer | Stable account/membership IDs; name/email search, persistent selected identity, preview and final confirmation |
| Client company and Mover team/personnel linking | Existing company-scoped projections only; contact records remain explicitly unlinked |
| User/company deletion | Account identity distinct from business; retained member accounts and actionable dependency links; original confirmation text and deletion authority preserved |

Moving businesses use **Mover / Movers** in both languages. Client Empresas,
personnel functions, company access presets, stored classifications, routes,
profile IDs, permissions and attribution partners (such as U-Storage referral
slugs) keep their existing meanings. Template source defaults use Mover wording;
no stored/historical messages or outbound deliveries are rewritten or replayed.

### Verification boundaries

Isolated API and browser fixtures exercise authorized and denied views,
same-name accounts, absent names/emails, invitation-only identity, company vs
account identity, both-classified organizations, stable selection IDs and
relationship confirmations. Populated deletion dialogs are checked in both
languages at 320/390/640/1280px, including doubled text, expanded dependencies,
long unbroken names/emails/IDs and reachable confirmation controls. Assertions
check each nested section for horizontal overflow, not just the outer dialog.

These synthetic sessions do not verify real hosted sign-ins, actual invitation
delivery or production data. No production rollout or launch-guard change is
part of these checks.

The broad dashboard navigation fixture currently stops at its client identity
request-count assertion (two fetches versus one). Its Operations-only path also
stops at the existing embedded fleet-view assertion. These prevent claiming the
full navigation suite passed; they do not replace the focused identity,
company-team, routed-deletion, authorization and deletion-database checks.