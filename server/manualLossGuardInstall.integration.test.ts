import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, mkdir, copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pool, db } from "./db";
import { manualLossSources, manualLossCapability, ensureManualLossGuard, MANUAL_LOSS_SOURCES } from "./manualLossGuardInstall";
import { startedQuoteLossGuardReady } from "./startedQuoteLossGuard";

let predecessor: string;
let current: string;
let readiness: string;
before(async () => {
  for (const file of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0063_commercial_outcomes.sql", "0064_unresolved_quote_intake.sql", "0072_review_entry_ownership.sql",
    "0075_assisted_initial_owner.sql", "0077_current_platform_role_guards.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
  predecessor = (await pool.query("SELECT pg_get_functiondef('guard_quote_closure_action()'::regprocedure) AS body")).rows[0].body;
  const sources = await manualLossSources();
  current = sources.guardStatement;
  readiness = sources.readyStatement;
});
after(async () => pool.end());

test("Started loss guard installs once and never overwrites an unrecognized partial upgrade", async () => {
  assert.notEqual(await ensureManualLossGuard(), "failed");
  assert.equal(await startedQuoteLossGuardReady(db), true);
  assert.equal(await ensureManualLossGuard(), "ready");
  const definition = (await pool.query("SELECT pg_get_functiondef('guard_quote_commercial_write()'::regprocedure) AS definition")).rows[0].definition;
  const changed = definition.replace("target = 'lost' AND coalesce(OLD.commercial_stage,'draft') = 'draft'",
    "target = 'lost' AND false /* synthetic unrecognized draft protection */");
  assert.notEqual(changed, definition);
  try {
    await pool.query(changed);
    assert.equal(await startedQuoteLossGuardReady(db), false);
    assert.equal(await ensureManualLossGuard(), "failed");
    assert.equal((await pool.query("SELECT pg_get_functiondef('guard_quote_commercial_write()'::regprocedure) AS definition")).rows[0].definition, changed,
      "the installer must preserve unknown commercial guard changes");
  } finally { await pool.query(definition); }
});

const capability = () => manualLossCapability(db);
async function reset() {
  await pool.query(`DROP EVENT TRIGGER IF EXISTS synthetic_loss_ddl;
    DROP FUNCTION IF EXISTS synthetic_loss_ddl();
    DROP TRIGGER IF EXISTS guard_quote_closure_action ON quotes;
    DROP FUNCTION IF EXISTS quote_manual_loss_ready();`);
  await pool.query(predecessor);
  await pool.query(`CREATE TRIGGER guard_quote_closure_action BEFORE UPDATE ON quotes
    FOR EACH ROW EXECUTE FUNCTION guard_quote_closure_action()`);
}
test("bounded startup repairs missing readiness and reviewed predecessor, repeat/concurrent starts are safe", async () => {
  await reset();
  assert.deepEqual(await capability(), { ready: false, code: "LOSS_SETUP_REQUIRED" });
  const outcomes = await Promise.all([ensureManualLossGuard(), ensureManualLossGuard()]);
  assert.deepEqual(outcomes.sort(), ["installed", "ready"]);
  assert.equal(await ensureManualLossGuard(), "ready");
  assert.deepEqual(await capability(), { ready: true });
  const counts = await pool.query(`SELECT count(*)::int AS count FROM pg_trigger
    WHERE tgrelid='quotes'::regclass AND tgname='guard_quote_closure_action'`);
  assert.equal(counts.rows[0].count, 1);
});
test("current guard without readiness is repaired, missing/disabled known trigger is restored", async () => {
  await reset();
  await pool.query(current);
  assert.equal(await ensureManualLossGuard(), "installed");
  for (const change of ["ALTER TABLE quotes DISABLE TRIGGER guard_quote_closure_action", "DROP TRIGGER guard_quote_closure_action ON quotes"]) {
    await pool.query(change);
    assert.deepEqual(await capability(), { ready: false, code: "LOSS_GUARD_REPAIR_REQUIRED" });
    assert.equal(await ensureManualLossGuard(), "installed");
    assert.deepEqual(await capability(), { ready: true });
  }
});
test("unknown guard/readiness/trigger definitions are refused without overwriting newer protections", async () => {
  for (const kind of ["guard", "readiness", "trigger", "security", "always", "replica"]) {
    await reset();
    await pool.query(current);
    await pool.query(readiness);
    if (kind === "guard") await pool.query(current.replace("BEGIN", "BEGIN\n-- unknown newer protection"));
    if (kind === "security") await pool.query("ALTER FUNCTION guard_quote_closure_action() SECURITY DEFINER");
    if (kind === "always") await pool.query("ALTER TABLE quotes ENABLE ALWAYS TRIGGER guard_quote_closure_action");
    if (kind === "replica") await pool.query("ALTER TABLE quotes ENABLE REPLICA TRIGGER guard_quote_closure_action");
    if (kind === "readiness") await pool.query("CREATE OR REPLACE FUNCTION quote_manual_loss_ready() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$");
    if (kind === "trigger") await pool.query(`DROP TRIGGER guard_quote_closure_action ON quotes;
      CREATE TRIGGER guard_quote_closure_action BEFORE UPDATE ON quotes FOR EACH ROW WHEN (NEW.id <> '')
      EXECUTE FUNCTION guard_quote_closure_action()`);
    const image = async () => (await pool.query(`SELECT pg_get_functiondef('guard_quote_closure_action()'::regprocedure) AS guard,
      pg_get_functiondef('quote_manual_loss_ready()'::regprocedure) AS ready,
      pg_get_triggerdef(oid) AS trigger FROM pg_trigger WHERE tgrelid='quotes'::regclass AND tgname='guard_quote_closure_action'`)).rows[0];
    const before = await image();
    assert.equal((await capability()).ready, false);
    assert.equal(await ensureManualLossGuard(), "failed", kind);
    assert.deepEqual(await image(), before, "drift refusal preserves exact protection definitions");
    if (kind === "security") await pool.query("ALTER FUNCTION guard_quote_closure_action() SECURITY INVOKER");
  }
});
test("missing prerequisite leaves predecessor and missing readiness unchanged", async () => {
  await reset();
  await pool.query("ALTER TABLE quotes DISABLE TRIGGER guard_quote_commercial");
  try {
    assert.equal(await ensureManualLossGuard(), "failed");
    assert.equal((await pool.query("SELECT to_regprocedure('quote_manual_loss_ready()') IS NULL AS absent")).rows[0].absent, true);
    assert.equal((await pool.query("SELECT prosrc FROM pg_proc WHERE oid='guard_quote_closure_action()'::regprocedure")).rows[0].prosrc,
      (await manualLossSources()).predecessor);
  } finally { await pool.query("ALTER TABLE quotes ENABLE TRIGGER guard_quote_commercial"); }
});
test("an absent closure guard or unreviewed legacy authority is never silently replaced", async () => {
  await reset();
  await pool.query("DROP TRIGGER guard_quote_closure_action ON quotes; DROP FUNCTION guard_quote_closure_action()");
  assert.equal(await ensureManualLossGuard(), "failed");
  assert.equal((await pool.query("SELECT to_regprocedure('guard_quote_closure_action()') IS NULL AS absent")).rows[0].absent, true);
  const finance = await readFile("migrations/0020_quote_finance.sql", "utf8");
  const legacy = finance.match(/CREATE OR REPLACE FUNCTION guard_quote_closure_action\(\)[\s\S]*?\$\$;/)![0];
  await pool.query(legacy);
  assert.equal(await ensureManualLossGuard(), "failed", "current-role prerequisite is not upgraded by a loss installer");
  await reset();
});
test("cross-instance lock waits are bounded and a later restart can repair safely", { timeout: 20_000 }, async () => {
  await reset();
  const holder = await pool.connect();
  await holder.query("SELECT pg_advisory_lock(hashtext('manual_quote_loss_install'))");
  try {
    const start = Date.now();
    assert.equal(await ensureManualLossGuard(), "failed");
    assert.ok(Date.now() - start < 15_000, "a competing startup cannot hold this installer indefinitely");
    assert.equal((await pool.query("SELECT to_regprocedure('quote_manual_loss_ready()') IS NULL AS absent")).rows[0].absent, true);
  } finally {
    await holder.query("SELECT pg_advisory_unlock(hashtext('manual_quote_loss_install'))");
    holder.release();
  }
  assert.equal(await ensureManualLossGuard(), "installed");
});
test("verification failure rolls back all installed definitions and trigger changes", async () => {
  await reset();
  // Rehearse interference after DDL: verification MUST run before COMMIT.
  await pool.query(`CREATE FUNCTION synthetic_loss_ddl() RETURNS event_trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF to_regprocedure('quote_manual_loss_ready()') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE quotes DISABLE TRIGGER guard_quote_closure_action';
      END IF;
    END $$;
    CREATE EVENT TRIGGER synthetic_loss_ddl ON ddl_command_end WHEN TAG IN ('CREATE FUNCTION')
      EXECUTE FUNCTION synthetic_loss_ddl()`);
  try {
    assert.equal(await ensureManualLossGuard(), "failed");
    assert.equal((await pool.query("SELECT to_regprocedure('quote_manual_loss_ready()') IS NULL AS absent")).rows[0].absent, true);
    assert.equal((await pool.query("SELECT prosrc FROM pg_proc WHERE oid='guard_quote_closure_action()'::regprocedure")).rows[0].prosrc,
      (await manualLossSources()).predecessor);
    assert.equal((await pool.query("SELECT tgenabled FROM pg_trigger WHERE tgrelid='quotes'::regclass AND tgname='guard_quote_closure_action'")).rows[0].tgenabled, "O");
  } finally { await pool.query("DROP EVENT TRIGGER synthetic_loss_ddl; DROP FUNCTION synthetic_loss_ddl()"); }
});
test("installer works independently of repository migrations in a compiled release", async () => {
  await reset();
  const directory = await mkdtemp(path.join(tmpdir(), "manual-loss-release-"));
  try {
    await mkdir(path.join(directory, "dist/manual-loss"), { recursive: true });
    for (const file of MANUAL_LOSS_SOURCES)
      await copyFile(`migrations/${file}`, path.join(directory, "dist/manual-loss", file));
    const { build } = await import("esbuild");
    await build({ entryPoints: ["server/manualLossGuardInstall.ts"], bundle: true, platform: "node", format: "cjs",
      packages: "external", outfile: path.join(directory, "installer.cjs") });
    // External packages resolve relative to the project, while the release cwd
    // contains only its packaged assets and no source migrations.
    const result = execFileSync(process.execPath, ["-e", `
      const Module=require('module'); process.env.NODE_PATH=${JSON.stringify(path.resolve("node_modules"))}; Module._initPaths();
      require(${JSON.stringify(path.join(directory, "installer.cjs"))}).ensureManualLossGuard()
        .then(result=>{ if(result!=='installed') process.exitCode=1; });`],
      { cwd: directory, env: { ...process.env, NODE_ENV: "production" }, encoding: "utf8" });
    assert.match(result, /installed/);
    assert.deepEqual(await capability(), { ready: true });
    const buildSource = await readFile("script/build.ts", "utf8");
    for (const file of MANUAL_LOSS_SOURCES) assert.ok(buildSource.includes(file), "release build explicitly packages reviewed source");
  } finally { await rm(directory, { recursive: true, force: true }); }
});
