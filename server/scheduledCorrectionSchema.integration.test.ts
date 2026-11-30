import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { pool, closeAccountDatabase } from "./db";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";
// @ts-expect-error text-only script has no TypeScript declarations
import { correctionDependencyDdl, correctionDependencyTables } from "../scripts/lib/scheduled-correction-schema.mjs";

test("bounded managed schema preparation repairs exactly the missing production dependencies atomically", async () => {
  assertIsolatedTestTarget(process.env);
  const c = await pool.connect();
  try {
    const exported = execFileSync(process.execPath, ["node_modules/drizzle-kit/bin.cjs", "export",
      "--dialect", "postgresql", "--schema", "./shared/schema.ts"], { encoding: "utf8", maxBuffer: 10_000_000 });
    const ddl = correctionDependencyDdl(exported);
    assert.doesNotMatch(ddl, /(?:^|;)\s*(?:DELETE|UPDATE|INSERT|CREATE FUNCTION|CREATE TRIGGER)\b|IF NOT EXISTS/);
    const original = (await c.query("SELECT count(*) AS n FROM quotes")).rows;
    for (const table of correctionDependencyTables) await c.query(`DROP TABLE ${table}`);
    await c.query("BEGIN");
    await c.query(ddl);
    await c.query("ROLLBACK");
    for (const table of correctionDependencyTables)
      assert.equal((await c.query("SELECT to_regclass($1) IS NULL AS absent", [table])).rows[0].absent, true);
    await c.query("BEGIN");
    await c.query(ddl);
    await c.query("COMMIT");
    for (const table of correctionDependencyTables)
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n, 0);
    assert.deepEqual((await c.query("SELECT count(*) AS n FROM quotes")).rows, original);
    await assert.rejects(c.query(ddl), /already exists/, "partial structures must never be silently accepted");
    assert.match(await readFile("scripts/prepare-scheduled-correction-schema.mjs", "utf8"), /DEVELOPMENT-ONLY/);
  } finally { c.release(); await closeAccountDatabase(); }
});
