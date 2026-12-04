import { mkdtemp, readdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import pg from "pg";

// Do not propagate workspace credentials, restored database URLs, NODE_OPTIONS,
// or outbound service settings into tests or fixture setup.
const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG"].flatMap(key =>
  process.env[key] ? [[key, process.env[key]]] : []));
Object.assign(env, { NODE_ENV: "test", MIGRATION_MODE: "true", APP_URL: "https://application.example.test" });
// Explicit, boolean-only browser test selectors; never inherit arbitrary
// workspace environment or credentials to request a bounded regression run.
for (const key of ["QUOTE_STARTED_MATRIX_ONLY", "QUOTE_INTAKE_MATRIX_ONLY", "QUOTE_COMMERCIAL_MATRIX_ONLY", "QUOTE_CLOSED_MATRIX_ONLY", "QUOTE_ADMIN_PLACEMENT_ONLY", "QUOTE_DETAILS_MATRIX_ONLY", "QUOTE_PRESENTATION_BASELINE"]) {
  if (process.env[key] === "true") env[key] = "true";
}
const runId = randomBytes(16).toString("hex");
const root = await mkdtemp(join(tmpdir(), "isolated-tests-"));
const data = join(root, "postgres");
let started = false;
let active;
let stopping = false;

function command(bin, args, childEnv = env, capture = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { env: childEnv, stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" });
    active = child;
    let stdout = "", stderr = "";
    if (capture) {
      child.stdout.on("data", chunk => { stdout += chunk; });
      child.stderr.on("data", chunk => { stderr += chunk; });
    }
    child.on("error", reject);
    child.on("exit", code => {
      if (active === child) active = undefined;
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}
async function required(bin, args, childEnv = env, capture = false) {
  const result = await command(bin, args, childEnv, capture);
  if (result.code !== 0) throw new Error(`${bin} failed (${result.code}): ${result.stderr}`);
  return result.stdout;
}
async function cleanup() {
  if (stopping) return;
  stopping = true;
  active?.kill("SIGTERM");
  if (started) {
    await required("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"], env, true);
  }
  // Only remove the directory minted by mkdtemp for this run, never database rows.
  await rm(root, { recursive: true, force: true });
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, async () => {
  try { await cleanup(); } finally { process.exit(130); }
});
async function findTests(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(entries.map(entry => entry.isDirectory()
    ? findTests(join(dir, entry.name))
    : entry.name.endsWith(".test.ts") ? [join(dir, entry.name)] : []));
  return nested.flat();
}
try {
  const allTests = (await Promise.all([
    "server", "shared", "client/src/components/quote", "client/src/components/dispatch", "client/src/components/services", "client/src/components/admin/email-inbox", "client/src/pages/mover", "client/src/pages/admin", "client/src/lib",
  ].map(findTests))).flat().sort();
  const args = process.argv.slice(2);
  // Pass Node's standard test-name filter through without weakening target isolation.
  const namePatterns = args.filter(arg => arg.startsWith("--test-name-pattern="));
  if (namePatterns.length > 1 || namePatterns.some(arg => !arg.slice("--test-name-pattern=".length)))
    throw new Error("Pass one nonempty --test-name-pattern=expression");
  const productionSmoke = args.includes("--production-smoke");
  const preview = args.includes("--preview");
  const missingRoles = args.includes("--fixture-profile=missing-platform-roles");
  const requested = args.filter(arg => !namePatterns.includes(arg) && !["--fixture-profile=missing-platform-roles", "--production-smoke", "--preview"].includes(arg));
  if (productionSmoke && namePatterns.length) throw new Error("Production smoke cannot filter tests");
  if (productionSmoke && (requested.length || missingRoles)) throw new Error("Production smoke uses its own standard fixture only");
  if (preview && !productionSmoke) throw new Error("--preview requires --production-smoke");
  if (requested.some(file => !allTests.includes(file))) throw new Error("Pass existing server/shared, client quote/dispatch/inbox-component, mover/admin-page or client-library .test.ts paths only");
  const tests = productionSmoke ? ["scripts/production-smoke.mjs"] : requested.length ? requested : allTests;
  const port = await new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
  });
  await required("initdb", ["-D", data, "-A", "trust", "-U", "fixture_runner", "--no-locale", "--encoding=UTF8"], env, true);
  await required("pg_ctl", ["-D", data, "-l", join(root, "postgres.log"),
    "-o", `-h 127.0.0.1 -p ${port} -k ${root}`, "-w", "start"], env, true);
  started = true;
  const admin = new pg.Client({ connectionString: `postgresql://fixture_runner@127.0.0.1:${port}/postgres` });
  await admin.connect();
  let failed = 0;
  try {
    const schema = await required(process.execPath, ["node_modules/drizzle-kit/bin.cjs", "export",
      "--dialect", "postgresql", "--schema", "./shared/schema.ts"], env, true);
    for (const [index, file] of tests.entries()) {
      const database = `fixture_${runId}_${index}`;
      await admin.query(`CREATE DATABASE "${database}"`);
      const url = `postgresql://fixture_runner@127.0.0.1:${port}/${database}`;
      const manifest = join(root, `target-${index}.json`);
      await writeFile(manifest, JSON.stringify({ url, runId }), { mode: 0o600 });
      const testEnv = { ...env, DATABASE_URL: url, TEST_DATABASE_URL: url, ISOLATED_TEST_MANIFEST: manifest,
        ISOLATED_FIXTURE_PROFILE: missingRoles ? "missing-platform-roles" : "standard",
        ...(preview ? { SMOKE_PREVIEW_SECONDS: "45" } : {}) };
      const client = new pg.Client({ connectionString: url });
      await client.connect();
      try {
        await client.query(schema);
        await client.query("BEGIN");
        await client.query(await readFile("migrations/0081_operational_service_numbers.sql", "utf8"));
        await client.query(await readFile("migrations/0082_manual_deferred_sourcing.sql", "utf8"));
        await client.query(await readFile("migrations/0083_city_truck_quoting.sql", "utf8"));
        await client.query("COMMIT");
        await client.query("CREATE TABLE isolated_test_marker (run_id text NOT NULL)");
        await client.query("INSERT INTO isolated_test_marker VALUES ($1)", [runId]);
      } finally { await client.end(); }
      await required(process.execPath, ["--import", "tsx", "scripts/test-fixtures.ts"], testEnv);
      console.log(`\n=== ${file} (fresh synthetic database) ===`);
      const result = await command(process.execPath, ["--import", "tsx", "--import",
        resolve("scripts/test-preload.mjs"), ...(productionSmoke ? [] : ["--test", ...namePatterns]), file], testEnv);
      if (result.code !== 0) failed++;
      // Even failed assertions/cleanup leave nothing shared with the next file.
      await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);
    }
    console.log(`\nIsolated test files: ${tests.length - failed} passed, ${failed} failed. No restored data used.`);
    process.exitCode = failed ? 1 : 0;
  } finally { await admin.end(); }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Isolated test setup failed");
  process.exitCode = 1;
} finally {
  await cleanup();
}
