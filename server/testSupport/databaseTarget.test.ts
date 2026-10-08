import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertIsolatedTestTarget } from "./databaseTarget";

test("database tests fail closed without the runner, regardless of inherited URL", () => {
  for (const env of [
    {}, { DATABASE_URL: "postgresql://customer@database.example/restored" },
    { NODE_ENV: "test", MIGRATION_MODE: "true", TEST_DATABASE_URL: "postgresql://localhost/test" },
    { NODE_ENV: "test", MIGRATION_MODE: "true", ISOLATED_TEST_MANIFEST: "/missing-manifest" },
  ]) assert.throws(() => assertIsolatedTestTarget(env), /Unsafe test database target/);
});

test("only matching local runner identities and private manifests are accepted", () => {
  const dir = mkdtempSync(join(tmpdir(), "target-guard-test-"));
  const manifest = join(dir, "manifest.json");
  const runId = "a".repeat(32);
  const valid = `postgresql://fixture_runner@127.0.0.1:15433/fixture_${runId}_0`;
  try {
    for (const url of [
      valid,
      valid.replace("127.0.0.1", "database.example"),
      valid.replace("15433", "5432"),
      valid.replace(`fixture_${runId}_0`, "restored"),
      valid.replace("fixture_runner@", "customer@"),
      `${valid}?options=-csearch_path=public`,
    ]) {
      writeFileSync(manifest, JSON.stringify({ url, runId }), { mode: 0o600 });
      const env = { NODE_ENV: "test", MIGRATION_MODE: "true", ISOLATED_TEST_MANIFEST: manifest,
        DATABASE_URL: url, TEST_DATABASE_URL: url };
      if (url === valid) {
        assert.doesNotThrow(() => assertIsolatedTestTarget(env));
        assert.throws(() => assertIsolatedTestTarget({ ...env, MIGRATION_MODE: "false" }));
        assert.throws(() => assertIsolatedTestTarget({ ...env, DATABASE_URL: "different" }));
      } else assert.throws(() => assertIsolatedTestTarget(env), /Unsafe test database target/);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
