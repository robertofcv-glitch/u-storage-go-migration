# Retaining manual assignment evidence during test cleanup

## Approved scope

The operator approved preparing and testing a narrow repair for production-test
deletion blocked by `UNREVIEWED_TEST_REFERENCE` on
`manual_sourcing_commands.quote_id`. Production inspection found 13 immutable
receipts (assignment, assignment check, review, confirmation and offer). They are
history, not disposable dependent records.

The package adds exactly one `retain` registry entry and replaces only its
expected registry fingerprint in the existing cleanup readiness definition.
It does not delete records, change triggers, grant permissions, activate
providers, rewrite financial policy or approve deleting an individual quote.
Ordinary deletion is unchanged. Superadmin authority, explicit test attestation,
financial evidence checks, performed-service checks, history retention and
unknown-reference blockers remain mandatory.

## Prepared operator package

Generate text only:

```sh
node --import tsx scripts/prepare-manual-sourcing-retention.mjs
```

Open `generated-artifacts/manual-sourcing-retention/retain-manual-history.sql`.
Copy the entire file into a **new Production SQL console editor**, enable
editing and run the whole file. Stop on any error; do not remove checks.
Disable editing afterward and request independent read-only verification.
Do not rerun either earlier installation/repair package.

Publish does not install these function updates. This repair of the currently
deployed installation requires manual SQL application but no further publish.
There is deliberately no startup installation hook. The older reviewed base
installer remains frozen; do not replay it to upgrade an existing installation.

The SQL is atomic, bounded by timeouts and serialized with existing installer
locks. It accepts only the exact inspected predecessor or the already repaired
postimage, and rejects other drift. It preserves all prior checks, including on
rerun. Installing it does not itself delete or authorize deleting anything.

Expected production function-definition MD5 values after application:

| Function | Expected hash |
| --- | --- |
| `quote_test_cleanup_relations()` | `40f1b26b601cde56aeeb34e8c50c7171` |
| `quote_test_cleanup_ready()` | `78bcd8e11448a25a6480c42ad0c20628` |

Verify cleanup, current-role, scheduled-correction and history readiness and the
unchanged receipt policy independently with production read-only queries.
Then inspect the target's test-cleanup report. Installation success alone does
not establish eligibility of a particular quote.

## Focused verification

`server/closedQuoteConsolePackage.integration.test.ts` tests the new package
against real guards in an isolated database: exact preimages and postimages,
wrong target refusal, missing table refusal, unrelated drift refusal, rollback
on an incorrect expected postimage, repeat execution, dossier startup, retained
history and payment-policy preservation. It exercises actual eligible cleanup
with all 13 immutable manual receipts retained byte-for-byte and confirms that
ordinary administrators, protected financial evidence and unknown references
remain blocked.

`server/adminDeletionProductionTest.integration.test.ts` covers the broader
existing financial, provider, history, ownership and role protections.
Run these focused suites plus `npm run check`, not the complete test inventory.
No signed-in production deletion is performed by these tests.
