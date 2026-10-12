import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { verifyMigration, validateCounts, classifyDifference, normalizeType, normalizePredicate, configurationChecks } from "./migration-verifier.mjs";

const table = (name, columns, foreignKeys = []) => ({
  name, columns: columns.map(n => ({ name: n, notNull: true, sqlType: "text" })),
  keys: [{ kind: "p", columns: ["id"] }], foreignKeys,
});
const expected = [
  table("users", ["id"]),
  table("quotes", ["id", "user_id", "created_at"], [
    { columns: ["user_id"], foreignTable: "users", foreignColumns: ["id"] },
  ]),
];

// Isolated synthetic database protocol fixture: never connects to PostgreSQL,
// never imports the app, and rejects any unexpected/non-read SQL.
function fixture(overrides = {}, tables = expected) {
  const calls = [];
  const client = {
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (/^(BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY|SET LOCAL (statement_timeout|lock_timeout)|ROLLBACK)/.test(sql)) return { rows: [] };
      assert.match(sql.trim(), /^SELECT\b/, "only SELECT is allowed after transaction setup");
      if (sql.includes("current_database()")) return { rows: [{
        database_name: "fixture-db", server_address: "fixture-host", server_port: 5432,
        snapshot: "1:2:", read_only: overrides.readOnly ?? "on",
      }] };
      if (sql.includes("format_type(")) return { rows: tables.filter(t => t.name !== overrides.missingTable).flatMap(t =>
        t.columns.filter(c => c.name !== overrides.missingColumn).map(c => ({
          table_name: t.name, column_name: c.name, is_nullable: overrides.nullable ? "YES" : "NO",
          sql_type: overrides.type ?? "text",
        }))) };
      if (sql.includes("FROM pg_constraint")) return { rows: [
        ...tables.filter(t => t.name !== overrides.missingKey).map(t => ({
          table_name: t.name, kind: "p", validated: true, columns: ["id"],
        })),
        ...(overrides.missingFK ? [] : [{ table_name: "quotes", kind: "f", validated: !overrides.unvalidated,
          columns: ["user_id"], foreign_table: "users", foreign_columns: ["id"] }]),
      ] };
      if (sql.includes("FROM pg_index")) return { rows: overrides.indexes ?? [] };
      if (/SELECT count\(\*\)/.test(sql)) {
        if (overrides.failCount) throw new Error("private-row-value password-do-not-print");
        if (sql.includes("NOT EXISTS")) return { rows: [{ count: String(overrides.orphans ?? 0) }] };
        if (sql.includes("WHERE")) {
          const check = configurationChecks.find(([t, , predicate]) =>
            sql.includes(`public."${t}" WHERE ${predicate}`));
          return { rows: [{ count: String(check ? overrides.configuration?.[check[1]] ?? 0 : 0) }] };
        }
        return { rows: [{ count: String(sql.includes('"quotes"') ? overrides.quotes ?? 1 : 1) }] };
      }
      assert.fail("unexpected SQL in fixture");
    },
  };
  return client;
}
const options = (overrides = {}) => ({
  baseline: { users: 1, quotes: 1 }, environment: "development", snapshotLabel: "synthetic",
  baselineMetadata: { activityAfterUtc: "2026-10-06T22:40:56Z" }, ...overrides,
});

test("read-only, repeatable aggregate scan rolls back; emits no fixture identity values", async () => {
  const client = fixture();
  const result = await verifyMigration(client, expected, options());
  assert.equal(result.structuralFailures, 0);
  assert.equal(result.relationships[0].orphanCount, 0);
  assert.equal(client.calls[0].sql, "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  assert.equal(client.calls.at(-1).sql, "ROLLBACK");
  assert.equal(result.databaseFingerprint.length, 64);
  assert.ok(!JSON.stringify(result).includes("fixture-host"));
  assert.ok(!JSON.stringify(result).includes("fixture-db"));
  assert.deepEqual(client.calls.find(c => c.sql.includes("$1::timestamptz")).params, ["2026-10-06T22:40:56Z"]);
});

test("missing columns, nullability, types, keys and unvalidated constraints fail closed", async () => {
  for (const defect of [
    { missingColumn: "user_id" }, { nullable: true }, { type: "integer" },
    { missingKey: "users" }, { unvalidated: true }, { missingTable: "users" },
  ]) {
    const result = await verifyMigration(fixture(defect), expected, options());
    assert.equal(result.status, "blocked-structure");
    assert.ok(result.structuralFailures > 0);
  }
});

test("orphan rows and absent installed FK are detected even when constraint is missing", async () => {
  const result = await verifyMigration(fixture({ orphans: 2, missingFK: true }), expected, options());
  assert.equal(result.relationships[0].orphanCount, 2);
  assert.equal(result.relationships[0].installed, false);
  assert.equal(result.status, "blocked-structure");
});

test("count drift is unexplained, never auto-excluded as tests", async () => {
  const result = await verifyMigration(fixture({ quotes: 2 }), expected, options());
  assert.deepEqual(result.differences, [{
    table: "quotes", baseline: 1, current: 2, delta: 1, category: "unexplained-customer-data",
  }]);
  assert.equal(result.status, "review-required");
  assert.ok(result.candidateActivity.every(c => c.disposition.startsWith("review-only")));
});

test("missing baseline and uncovered tables are explicit limits", async () => {
  const result = await verifyMigration(fixture(), expected, options({ baseline: null }));
  assert.equal(result.status, "incomplete-baseline");
  assert.ok(result.limits.some(l => l.includes("baseline is unavailable")));
  const incomplete = await verifyMigration(fixture(), expected, options({ baseline: { users: 1 } }));
  assert.equal(incomplete.baselineIncomplete, true);
  assert.deepEqual(incomplete.baselineCoverage.codeTablesWithoutBaseline, ["quotes"]);
});

test("errors and rejected read-only state always roll back", async () => {
  for (const defect of [{ failCount: true }, { readOnly: "off" }]) {
    const client = fixture(defect);
    await assert.rejects(verifyMigration(client, expected, options()));
    assert.equal(client.calls.at(-1).sql, "ROLLBACK");
  }
});

test("safe configuration changes and incomplete configuration coverage are explicit", async () => {
  const tables = [...expected, ...[...new Set(configurationChecks.map(([t]) => t))]
    .filter(t => t !== "users").map(t => table(t, ["id"]))];
  const baseline = Object.fromEntries(tables.map(t => [t.name, 1]));
  const configuration = Object.fromEntries(configurationChecks.map(([, name]) => [name, 1]));
  configuration.active_other_model = 0;
  const previousConfiguration = { ...configuration, prompt_present: 0 };
  const result = await verifyMigration(fixture({ configuration }, tables), tables, options({ baseline, previousConfiguration }));
  assert.deepEqual(result.configurationDifferences, [{
    check: "prompt_present", changed: true, category: "settings-change-candidate",
  }]);
  assert.equal(result.status, "review-required");
  assert.deepEqual(result.configurationBaselineCoverage.missingChecks, []);
  const partial = await verifyMigration(fixture({ configuration }, tables), tables,
    options({ baseline, previousConfiguration: { prompt_present: 1 } }));
  assert.ok(partial.configurationBaselineCoverage.missingChecks.length > 0);
  assert.equal(partial.status, "review-required");
  const model = await verifyMigration(fixture({
    configuration: { ...configuration, active_sonnet_55: 0, active_other_model: 1 },
  }, tables), tables, options({ baseline }));
  assert.ok(model.configurationFindings.some(f => f.check === "active_sonnet_55"));
  assert.ok(model.configurationFindings.some(f => f.check === "active_other_model"));
  const pass = await verifyMigration(fixture({ configuration }, tables), tables,
    options({ baseline, previousConfiguration: configuration }));
  assert.equal(pass.status, "aggregate-checks-pass");
});

test("classification separates settings, telemetry, copied sessions and customer changes", () => {
  assert.equal(classifyDifference("ai_models"), "settings-change-candidate");
  assert.equal(classifyDifference("marketing_page_views"), "telemetry-review");
  assert.equal(classifyDifference("sessions"), "session-token-review");
  assert.equal(classifyDifference("quotes"), "unexplained-customer-data");
  assert.equal(classifyDifference("crm_outbox"), "unexplained-customer-data");
  assert.equal(normalizeType("character varying(10)"), normalizeType("varchar(10)"));
  assert.equal(normalizeType("timestamp without time zone"), normalizeType("timestamp"));
  for (const invalid of [null, [], {}, { users: -1 }, { users: "1" }, { "bad-name": 1 }]) {
    assert.throws(() => validateCounts(invalid));
  }
});

test("CLI rejects invalid labels, wrong environment, disabled safeguards and malformed baseline without disclosing values", () => {
  for (const [args, env] of [
    [["--environment", "production", "--snapshot", "safe"], { MIGRATION_MODE: "true" }],
    [["--environment", "development", "--snapshot", "credential-do-not-print"], { MIGRATION_MODE: "false" }],
    [["--environment", "development", "--snapshot", "https://private-name"], { MIGRATION_MODE: "true" }],
    [["--environment", "development", "--snapshot", "safe", "--baseline", "private-path"], { MIGRATION_MODE: "true" }],
    [["--environment", "development", "--snapshot", "safe", "--baseline", ".migration/manifest.json",
      "--baseline-time", "2026-10-08T00:00:00Z"], { MIGRATION_MODE: "true" }],
  ]) {
    const child = spawnSync(process.execPath, ["--import", "tsx", "scripts/verify-migration.ts", ...args], {
      encoding: "utf8", env: { PATH: process.env.PATH, ...env }, timeout: 20000,
    });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /failed safely/);
    assert.equal(child.stdout, "");
    assert.ok(!child.stderr.includes("credential-do-not-print"));
    assert.ok(!child.stderr.includes("private-name"));
  }
});

test("partial uniqueness matches exactly and never substitutes for a full constraint", async () => {
  const tables = [table("users", ["id", "email"])];
  tables[0].keys.push({ kind: "u", columns: ["email"], predicate: '"users"."email" IS NOT NULL' });
  const index = { table_name: "users", columns: ["email"], predicate: "(email IS NOT NULL)" };
  const opts = options({ baseline: { users: 1 } });
  assert.equal((await verifyMigration(fixture({ indexes: [index] }, tables), tables, opts)).structuralFailures, 0);
  for (const predicate of ["email <> ''", "id IS NOT NULL", null]) {
    assert.ok((await verifyMigration(fixture({ indexes: [{ ...index, predicate }] }, tables), tables, opts)).structuralFailures > 0);
  }
  tables[0].keys[1].predicate = null;
  assert.ok((await verifyMigration(fixture({ indexes: [index] }, tables), tables, opts)).structuralFailures > 0);
  assert.equal(normalizePredicate('"users"."email" IS NOT NULL'), "email is not null");
});
