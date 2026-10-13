# Fresh-launch release gates — 2026-10-12

**No production writes, publication, outbound activation or domain cutover approved.**
This replaces the historical customer-history migration release matrix.

| Gate | Status |
|---|---|
| Preserve source database/site/archives | Preserved; no source preparation writes |
| Exhaustive classification | 95 source public tables classified; unknown tables block |
| Protected setup-only export | Prepared, 36 tables / 766 rows; no historical identities |
| Asset dependencies | Private reviewed asset package; original archives not removed |
| Backup and isolated import | Archive counts and retained setup fingerprints match |
| Native Clerk integration | Provisioned fresh, no historical identity transfer |
| Initial super-admin security | Trusted verified identity and durable one-time transaction |
| Local roles/onboarding/quotes | Isolated tests; source not used for test identities |
| Actual Clerk inbox/recovery evidence | Not demonstrated by mocked-provider tests |
| Production schema | Not initialized; review auth/delivery/worker/index readiness in Publish |
| Production data initialization | Requires separate exact-dataset/target approval |
| Production Clerk and assets | Require published-environment verification |
| Publication | Requires explicit owner approval; no deployment currently exists |
| Messaging/payment/CRM/workers | Remain paused; no old backlog imported |
| Domain/customer cutover | Requires separate approval; original site stays live |

Old source discrepancies and additive durability findings remain historical
source-preservation evidence in `migration-data-evidence.md`; they do not justify
copying historical business rows or running production migrations.

[Operator procedure](fresh-launch-runbook.md) ·
[Detailed data policy](fresh-launch-data-policy.md) ·
[Evidence and limits](publish-readiness.md)
