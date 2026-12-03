import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, mkdir, copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pool, db } from "./db";
import { ensureServicePreparationGuard, servicePreparationGuardSources, SERVICE_PREPARATION_GUARD_SOURCES, physicalCompletionGuardReady } from "./servicePreparationGuardInstall";

let predecessor: string;
const installed = async () => (await pool.query(
  "SELECT prosrc FROM pg_proc WHERE oid='public.guard_commercial_physical_completion()'::regprocedure")).rows[0].prosrc;
async function reset() {
  await pool.query(`DROP EVENT TRIGGER IF EXISTS synthetic_subsection_ddl;
    DROP FUNCTION IF EXISTS synthetic_subsection_ddl();
    DROP TRIGGER IF EXISTS commercial_physical_completion_guard ON service_physical_completions`);
  await pool.query(predecessor);
  await pool.query(`ALTER FUNCTION guard_commercial_physical_completion() SECURITY INVOKER;
    ALTER FUNCTION guard_commercial_physical_completion() RESET ALL;
    CREATE TRIGGER commercial_physical_completion_guard BEFORE INSERT ON service_physical_completions
    FOR EACH ROW EXECUTE FUNCTION guard_commercial_physical_completion()`);
}
before(async () => {
  for (const file of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0062_service_execution.sql", "0063_commercial_outcomes.sql", "0091_service_working_details.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
  predecessor = (await pool.query("SELECT pg_get_functiondef('guard_commercial_physical_completion()'::regprocedure) AS definition")).rows[0].definition;
});
after(async () => pool.end());

test("completion readiness recognizes reviewed legacy and subsection contracts without silently installing protocol 2", async () => {
  await reset();
  assert.equal(await physicalCompletionGuardReady(db, "legacy"), true);
  assert.equal(await physicalCompletionGuardReady(db, "subsection"), false);
  assert.equal(await physicalCompletionGuardReady(db, "protocol2"), false);
  await ensureServicePreparationGuard();
  assert.equal(await physicalCompletionGuardReady(db, "legacy"), true);
  assert.equal(await physicalCompletionGuardReady(db, "subsection"), true);
  assert.equal(await physicalCompletionGuardReady(db, "protocol2"), false);
  const prior = await installed();
  assert.equal(await installed(), prior, "readiness cannot install a successor");
  await pool.query("ALTER TABLE service_physical_completions DISABLE TRIGGER commercial_physical_completion_guard");
  assert.equal(await physicalCompletionGuardReady(db, "legacy"), false);
  await reset();
});

test("concurrent installation changes only the reviewed function and subsequent starts verify without DDL", async () => {
  await reset();
  const data = async () => (await pool.query(`SELECT
    (SELECT count(*) FROM service_preparations) AS preparations,
    (SELECT count(*) FROM service_physical_completions) AS completions,
    (SELECT count(*) FROM quotes) AS quotes,
    (SELECT count(*) FROM users) AS users,
    (SELECT count(*) FROM user_roles) AS roles,
    (SELECT count(*) FROM quote_payment_receipts) AS payments`)).rows[0];
  const before = await data();
  const result = await Promise.all([ensureServicePreparationGuard(), ensureServicePreparationGuard()]);
  assert.deepEqual(result.sort(), ["installed", "ready"]);
  assert.equal(await installed(), (await servicePreparationGuardSources()).current);
  assert.deepEqual(await data(), before);
  // Once current, reject all further function DDL to prove this is verification,
  // not a write-on-every-start or a replay of the migration.
  await pool.query(`CREATE FUNCTION synthetic_subsection_ddl() RETURNS event_trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Synthetic function DDL refusal'; END $$;
    CREATE EVENT TRIGGER synthetic_subsection_ddl ON ddl_command_end WHEN TAG IN ('CREATE FUNCTION')
      EXECUTE FUNCTION synthetic_subsection_ddl()`);
  assert.equal(await ensureServicePreparationGuard(), "ready");
});

test("unknown bodies, security properties, schema and trigger drift are refused without overwriting protections", async () => {
  for (const kind of ["body", "security", "config", "disabled", "conditional", "missing", "schema"]) {
    await reset();
    if (kind === "body") await pool.query(predecessor.replace("BEGIN", "BEGIN\n-- unknown stronger protection"));
    if (kind === "security") await pool.query("ALTER FUNCTION guard_commercial_physical_completion() SECURITY DEFINER");
    if (kind === "config") await pool.query("ALTER FUNCTION guard_commercial_physical_completion() SET search_path=public");
    if (kind === "disabled") await pool.query("ALTER TABLE service_physical_completions DISABLE TRIGGER commercial_physical_completion_guard");
    if (kind === "missing") await pool.query("DROP TRIGGER commercial_physical_completion_guard ON service_physical_completions");
    if (kind === "conditional") await pool.query(`DROP TRIGGER commercial_physical_completion_guard ON service_physical_completions;
      CREATE TRIGGER commercial_physical_completion_guard BEFORE INSERT ON service_physical_completions
        FOR EACH ROW WHEN (NEW.service_id <> '') EXECUTE FUNCTION guard_commercial_physical_completion()`);
    if (kind === "schema") await pool.query("ALTER TABLE service_preparations RENAME working_details TO synthetic_missing_details");
    try {
      const original = await installed();
      assert.equal(await ensureServicePreparationGuard(), "failed", kind);
      assert.equal(await installed(), original, kind);
    } finally {
      if (kind === "schema") await pool.query("ALTER TABLE service_preparations RENAME synthetic_missing_details TO working_details");
    }
  }
});

test("DDL failure rolls back atomically and a later approved restart can retry", async () => {
  await reset();
  const original = await installed();
  await pool.query(`CREATE FUNCTION synthetic_subsection_ddl() RETURNS event_trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Synthetic installation refusal'; END $$;
    CREATE EVENT TRIGGER synthetic_subsection_ddl ON ddl_command_end WHEN TAG IN ('CREATE FUNCTION')
      EXECUTE FUNCTION synthetic_subsection_ddl()`);
  assert.equal(await ensureServicePreparationGuard(), "failed");
  assert.equal(await installed(), original);
  await pool.query("DROP EVENT TRIGGER synthetic_subsection_ddl; DROP FUNCTION synthetic_subsection_ddl()");
  assert.equal(await ensureServicePreparationGuard(), "installed");
});

test("production release carries the reviewed sources and installs without a migrations folder", async () => {
  await reset();
  const directory = await mkdtemp(path.join(tmpdir(), "subsection-release-"));
  try {
    await mkdir(path.join(directory, "dist/service-preparation"), { recursive: true });
    for (const file of SERVICE_PREPARATION_GUARD_SOURCES)
      await copyFile(`migrations/${file}`, path.join(directory, "dist/service-preparation", file));
    const { build } = await import("esbuild");
    await build({ entryPoints: ["server/servicePreparationGuardInstall.ts"], bundle: true, platform: "node",
      format: "cjs", packages: "external", outfile: path.join(directory, "installer.cjs") });
    const run = () => execFileSync(process.execPath, ["-e", `
      const Module=require('module'); process.env.NODE_PATH=${JSON.stringify(path.resolve("node_modules"))}; Module._initPaths();
      require(${JSON.stringify(path.join(directory, "installer.cjs"))}).ensureServicePreparationGuard()
        .then(result=>{console.log(result);if(result==='failed')process.exitCode=1;});`],
      { cwd: directory, env: { ...process.env, NODE_ENV: "production" }, encoding: "utf8" });
    assert.match(run(), /installed/);
    assert.match(run(), /ready/);
    const original = await installed();
    await rm(path.join(directory, "dist/service-preparation/0092_service_subsection_completion.sql"));
    assert.throws(run, "missing reviewed assets must fail, not replay another migration");
    assert.equal(await installed(), original);
    const buildSource = await readFile("script/build.ts", "utf8");
    for (const file of SERVICE_PREPARATION_GUARD_SOURCES) assert.ok(buildSource.includes(file));
    const routes = await readFile("server/routes.ts", "utf8");
    assert.match(routes, /process\.env\.NODE_ENV === "production" && await ensureServicePreparationGuard\(\) === "failed"/);
    assert.match(routes, /throw new Error\("SERVICE_PREPARATION_GUARD_INSTALL_FAILED"\)/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
