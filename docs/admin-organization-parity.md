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