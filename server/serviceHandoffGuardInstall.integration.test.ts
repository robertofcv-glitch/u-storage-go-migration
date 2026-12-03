import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, mkdir, copyFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { db, pool } from "./db";
import { installServiceHandoffGuards, serviceHandoffGuardReady, SERVICE_HANDOFF_SOURCES } from "./serviceHandoffGuardInstall";
import { ensureServicePreparationGuard } from "./servicePreparationGuardInstall";

test.before(async () => {
  for (const file of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0062_service_execution.sql", "0063_commercial_outcomes.sql", "0091_service_working_details.sql", "0092_service_subsection_completion.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
});
test.after(() => pool.end());
test("handoff installation is explicit, atomic, drift-refusing and compatible with the older startup approval", async () => {
  assert.equal(await serviceHandoffGuardReady(db), false);
  assert.equal(await ensureServicePreparationGuard(), "ready", "startup cannot grant the new handoff installation");
  assert.equal(await serviceHandoffGuardReady(db), false);
  const install = () => installServiceHandoffGuards(process.env.DATABASE_URL!, "reviewed_service_handoff_v2");
  await pool.query(`ALTER FUNCTION guard_commercial_physical_completion() SECURITY DEFINER`);
  await assert.rejects(install(), /DRIFT/);
  assert.equal(await serviceHandoffGuardReady(db), false);
  // The first function's update must also have rolled back.
  assert.equal((await pool.query(`select prosrc like '%service_handoff_protocol_2%' as updated
    from pg_proc where oid='invalidate_service_preparation(varchar,text,text)'::regprocedure`)).rows[0].updated, false);
  await pool.query(`ALTER FUNCTION guard_commercial_physical_completion() SECURITY INVOKER`);
  assert.deepEqual((await Promise.all([install(), install()])).sort(), ["installed", "ready"]);
  assert.equal(await serviceHandoffGuardReady(db), true);
  assert.equal(await ensureServicePreparationGuard(), "ready", "startup recognizes but does not downgrade the successor");
  await pool.query(`ALTER TABLE service_physical_completions DISABLE TRIGGER commercial_physical_completion_guard`);
  assert.equal(await serviceHandoffGuardReady(db), false);
  await assert.rejects(install(), /PREREQUISITES/);
  await pool.query(`ALTER TABLE service_physical_completions ENABLE TRIGGER commercial_physical_completion_guard`);
  await pool.query(`ALTER TABLE quotes DISABLE TRIGGER service_quote_contact_changed`);
  assert.equal(await serviceHandoffGuardReady(db), false);
  await assert.rejects(install(), /PREREQUISITES/);
  await pool.query(`ALTER TABLE quotes ENABLE TRIGGER service_quote_contact_changed`);
  await pool.query(`ALTER FUNCTION invalidate_service_preparation(varchar,text,text) SET search_path=public`);
  assert.equal(await serviceHandoffGuardReady(db), false);
  await assert.rejects(install(), /DRIFT/);
});

test("the reviewed handoff installer works from packaged production sources without migration replay", async () => {
  await pool.query(`ALTER FUNCTION invalidate_service_preparation(varchar,text,text) RESET ALL`);
  const directory = await mkdtemp(path.join(tmpdir(), "handoff-release-"));
  try {
    await mkdir(path.join(directory, "dist/service-preparation"), { recursive: true });
    for (const file of SERVICE_HANDOFF_SOURCES)
      await copyFile(`migrations/${file}`, path.join(directory, "dist/service-preparation", file));
    const { build } = await import("esbuild");
    await build({ entryPoints: ["server/serviceHandoffGuardInstall.ts"], bundle: true, platform: "node",
      format: "cjs", packages: "external", outfile: path.join(directory, "installer.cjs") });
    const run = () => execFileSync(process.execPath, ["-e", `
      const Module=require('module'); process.env.NODE_PATH=${JSON.stringify(path.resolve("node_modules"))}; Module._initPaths();
      require(${JSON.stringify(path.join(directory, "installer.cjs"))}).installServiceHandoffGuards(
        process.env.DATABASE_URL,'reviewed_service_handoff_v2').then(console.log).catch(()=>process.exit(1));`],
      { cwd: directory, env: { ...process.env, NODE_ENV: "production" }, encoding: "utf8" });
    assert.match(run(), /ready/);
    await rm(path.join(directory, "dist/service-preparation/0099_service_preparation_handoff.sql"));
    assert.throws(run);
    const source = await readFile("script/build.ts", "utf8");
    for (const file of SERVICE_HANDOFF_SOURCES) assert.ok(source.includes(file));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
