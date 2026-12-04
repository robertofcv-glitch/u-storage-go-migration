import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { db, pool } from "./db";
import { ensureServicePhysicalProgression, servicePhysicalProgressionReady } from "./servicePhysicalProgressionInstall";
import { ensureServicePreparationGuard } from "./servicePreparationGuardInstall";

const install = () => ensureServicePhysicalProgression(process.env.DATABASE_URL);
const originalBody = async () => (await pool.query(`SELECT prosrc FROM pg_proc
  WHERE oid='guard_commercial_physical_completion()'::regprocedure`)).rows[0].prosrc;

test.before(async () => {
  for (const file of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0062_service_execution.sql", "0063_commercial_outcomes.sql", "0091_service_working_details.sql",
    "0092_service_subsection_completion.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
});
test.after(() => pool.end());

test("physical progression upgrades once, survives older startup checks and refuses trigger drift", async () => {
  assert.equal(await servicePhysicalProgressionReady(db), false);
  const before = await originalBody();
  await pool.query("ALTER FUNCTION guard_service_outcome() SECURITY DEFINER");
  await assert.rejects(install(), /DRIFT/);
  assert.equal(await originalBody(), before, "a later refusal rolls back the earlier physical-guard update");
  await pool.query("ALTER FUNCTION guard_service_outcome() SECURITY INVOKER");
  await install();
  await install();
  assert.equal(await servicePhysicalProgressionReady(db), true);
  assert.equal(await ensureServicePreparationGuard(), "ready", "older startup cannot downgrade the physical progression contract");
  assert.equal(await servicePhysicalProgressionReady(db), true);
  await pool.query("ALTER TABLE operational_services DISABLE TRIGGER service_outcome_guard");
  assert.equal(await servicePhysicalProgressionReady(db), false);
  await assert.rejects(install(), /PREREQUISITES/);
  await pool.query("ALTER TABLE operational_services ENABLE TRIGGER service_outcome_guard");
  assert.equal(await servicePhysicalProgressionReady(db), true);
});
