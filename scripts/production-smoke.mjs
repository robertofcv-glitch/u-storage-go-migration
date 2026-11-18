import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import pg from "pg";
import { assertIsolatedTestTarget } from "../server/testSupport/databaseTarget.ts";

assertIsolatedTestTarget(process.env);
await readFile("dist/index.cjs"); // Explicitly fail if build is absent.
const manifest = JSON.parse(await readFile(process.env.ISOLATED_TEST_MANIFEST, "utf8"));
const evidencePath = join(dirname(process.env.ISOLATED_TEST_MANIFEST), "network.txt");
await writeFile(evidencePath, "", { mode: 0o600 });
const port = await new Promise((resolvePort, reject) => {
  const server = createServer();
  server.on("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const port = server.address().port;
    server.close(() => resolvePort(port));
  });
});
const base = `http://127.0.0.1:${port}`;
const checks = [];
const syntheticWorkerToken = randomBytes(32).toString("hex");
const database = new pg.Client({ connectionString: manifest.url });
await database.connect();
let child;
let output = "";
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => {
  child?.kill("SIGTERM");
  process.exit(130); // Parent runner stops/removes its own cluster.
});
try {
  const marker = await database.query("SELECT run_id FROM isolated_test_marker");
  assert.deepEqual(marker.rows, [{ run_id: manifest.runId }]);
  const before = await database.query("SELECT (SELECT count(*)::int FROM users) AS users, (SELECT count(*)::int FROM crm_outbox) AS outbox");
  child = spawn(process.execPath, ["--import", "tsx", "--import", resolve("scripts/production-smoke-preload.mjs"), "dist/index.cjs"], {
    env: { ...process.env, NODE_ENV: "production", PORT: String(port),
      SESSION_SECRET: randomBytes(32).toString("hex"), REPL_ID: "synthetic-staging-client",
      WORKER_INVOCATION_TOKEN: syntheticWorkerToken,
      SMOKE_NETWORK_EVIDENCE: evidencePath },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.on("error", error => { output += error.message; });
  child.stdout.on("data", chunk => { output += chunk; });
  child.stderr.on("data", chunk => { output += chunk; });
  let ready = false;
  for (let attempt = 0; attempt < 150; attempt++) {
    if (child.exitCode !== null) throw new Error(`Compiled startup exited: ${output}`);
    try {
      const response = await fetch(base, { signal: AbortSignal.timeout(1000) });
      if (response.status === 200) { ready = true; break; }
    } catch {}
    await new Promise(resolveWait => setTimeout(resolveWait, 200));
  }
  assert.ok(ready, `Compiled startup timed out: ${output}`);
  checks.push("compiled production startup");
  // Exercise the actual publish artifact against old and new database states.
  // Maintenance SQL below is restricted to this marker-verified disposable
  // fixture, never the preview/source/production connection.
  const expectedServices = [
    ["ancillary-insurance", "Seguro adicional"],
    ["ancillary-boxes", "Cajas"],
    ["ancillary-disassembly-packing", "Servicio de desarmado y empaque"],
    ["ancillary-arranging", "Servicio de Acomodo"],
  ];
  await database.query(`INSERT INTO add_ons(id,name,name_es,description,description_es,price,active)
    VALUES ('smoke-legacy-insurance','Old insurance','Seguro de Mudanza','','',50,true),
      ('smoke-legacy-boxes','Old boxes','Cajas de Mudanza','','',75,true),
      ('smoke-legacy-storage','Old storage','Almacenamiento (1 mes)','','',100,true)`);
  const historyBefore = (await database.query("SELECT * FROM add_ons WHERE id LIKE 'smoke-legacy-%' ORDER BY id")).rows;
  const catalog = async (label, insuranceName = "Seguro adicional", insuranceAvailable = false) => {
    const response = await fetch(base + "/api/addons");
    assert.equal(response.status, 200, label);
    assert.match(response.headers.get("cache-control"), /no-store/, label);
    const result = await response.json();
    assert.deepEqual(result.addOns.map(service => [service.id, service.nameEs]),
      expectedServices.filter(([id]) => insuranceAvailable && id === "ancillary-insurance")
        .map(([id, name]) => [id, id === "ancillary-insurance" ? insuranceName : name]), label);
    assert.ok(result.addOns.every(service => service.active && service.customerVisible && !service.retired), label);
    assert.deepEqual((await database.query("SELECT * FROM add_ons WHERE id LIKE 'smoke-legacy-%' ORDER BY id")).rows,
      historyBefore, `${label}: historical records and sample prices unchanged`);
    checks.push(label);
    return result;
  };
  const tableBefore = (await database.query("SELECT to_regclass('public.ancillary_service_config') AS name")).rows[0].name;
  const unconfigured = await catalog("published catalog keeps unconfigured services inactive without optional setup");
  assert.equal(unconfigured.ready, false);
  assert.equal(unconfigured.addOns.length, 0, "Unpriced defaults are not new quote options");
  assert.equal((await database.query("SELECT to_regclass('public.ancillary_service_config') AS name")).rows[0].name, tableBefore,
    "Catalog reads must not install optional schema");
  await database.query(await readFile("migrations/0025_ancillary_service_config.sql", "utf8"));
  const legacyBefore = (await database.query("SELECT * FROM ancillary_service_config ORDER BY id")).rows;
  const legacy = await catalog("published catalog hides unpriced and historical options before the separately approved transition");
  assert.equal(legacy.ready, false);
  assert.deepEqual((await database.query("SELECT * FROM ancillary_service_config ORDER BY id")).rows, legacyBefore,
    "New labels and retirement are read projections, not writes to old configuration");
  await database.query(`UPDATE ancillary_service_config
    SET configuration=configuration || '{"name":"Company insurance","nameEs":"Seguro personalizado","pricingMode":"fixed","fixedAmount":"125.50"}'::jsonb
    WHERE id='ancillary-insurance'`);
  const customized = await catalog("incomplete catalog stays unavailable while preserving custom labels and configured prices");
  assert.equal(customized.ready, false);
  const customInsurance = customized.currentServices.find(service => service.id === "ancillary-insurance");
  assert.equal(customInsurance.nameEs, "Seguro personalizado");
  assert.equal(customInsurance.fixedAmount, "125.50");
  await database.query(`UPDATE ancillary_service_config
    SET configuration=configuration || '{"name":"Insurance","nameEs":"Seguro"}'::jsonb
    WHERE id='ancillary-insurance'`);
  await database.query(await readFile("migrations/0026_simplified_ancillary_services.sql", "utf8"));
  const transitionedBefore = (await database.query("SELECT * FROM ancillary_service_config ORDER BY id")).rows;
  const transitioned = await catalog("published catalog enables only configured services after explicit fixture activation", "Seguro adicional", true);
  assert.equal(transitioned.ready, true);
  assert.equal(transitioned.addOns.find(service => service.id === "ancillary-insurance").fixedAmount, "125.50");
  assert.deepEqual((await database.query("SELECT * FROM ancillary_service_config ORDER BY id")).rows, transitionedBefore);
  await database.query(`UPDATE ancillary_service_config SET configuration=configuration ||
    CASE id WHEN 'ancillary-boxes' THEN '{"active":true,"customerVisible":true,"pricingMode":"fixed","fixedAmount":"40.00","sortOrder":10}'::jsonb
    ELSE '{"sortOrder":50}'::jsonb END WHERE id IN ('ancillary-boxes','ancillary-insurance')`);
  const ordered = await (await fetch(base + "/api/addons")).json();
  assert.deepEqual(ordered.addOns.map(service => service.id), ["ancillary-boxes", "ancillary-insurance"]);
  checks.push("compiled quote options follow configured service ordering and exclude unpriced services");
  for (const [token, expected] of [[undefined, 401], ["wrong", 401], [syntheticWorkerToken, 423]]) {
    const response = await fetch(base + "/api/internal/workers/run", {
      method: "POST", headers: token ? { "X-Worker-Authorization": `Bearer ${token}` } : {},
    });
    assert.equal(response.status, expected);
    checks.push(expected === 423 ? "authenticated worker remains migration-blocked" : "unauthorized worker denied");
  }
  for (const [token, expected] of [[undefined, 401], ["wrong", 401], [syntheticWorkerToken, 423]]) {
    const response = await fetch(base + "/api/internal/workers/email-sync", {
      method: "POST", headers: token ? { "X-Worker-Authorization": `Bearer ${token}` } : {},
    });
    assert.equal(response.status, expected);
    checks.push(expected === 423 ? "email intake worker requires its approved mailbox" : "unauthorized email worker denied");
  }
  for (const path of ["/", "/QR", "/login", "/admin/dashboard", "/admin/dashboard/ancillary-services", "/mover/dashboard"]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
    const html = await response.text();
    assert.match(html, /<div id="root">/);
    assert.doesNotMatch(html, /Migration setup is paused safely|@vite\/client/);
    assert.equal(response.headers.get("x-frame-options"), "SAMEORIGIN");
    checks.push(`SPA shell + production headers ${path}`);
    if (path === "/") {
      const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map(match => match[1]);
      assert.ok(assets.some(asset => asset.endsWith(".js")));
      assert.ok(assets.some(asset => asset.endsWith(".css")));
      for (const asset of assets) {
        const built = await fetch(base + asset);
        assert.equal(built.status, 200);
        assert.match(built.headers.get("content-type"), asset.endsWith(".js") ? /javascript/ : /css/);
        assert.ok((await built.arrayBuffer()).byteLength > 0);
      }
      checks.push("built JavaScript and CSS assets");
    }
  }
  assert.equal((await fetch(base + "/api/admin/addons/translate", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  })).status, 401);
  checks.push("anonymous catalog translation denied without provider calls");
  assert.equal((await fetch(base + "/api/admin/addons/reorder", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  })).status, 401);
  checks.push("anonymous catalog reorder denied");
  for (const path of ["/api/auth/user", "/api/client/quotes", "/api/quotes/synthetic", "/api/admin/users", "/api/admin/service-readiness",
    "/api/admin/addons", "/api/admin/addons/readiness",
    "/api/admin/email-inbox/status", "/api/admin/email-inbox/tickets", "/api/admin/email-inbox/staff",
    "/api/admin/email-inbox/messages/00000000-0000-4000-8000-000000000000/attachments/00000000-0000-4000-8000-000000000000"]) {
    assert.equal((await fetch(base + path)).status, 401, path);
    checks.push(`anonymous denied ${path}`);
  }
  for (const path of ["/api/website-config", "/api/ustorage/branches", "/api/inventory-categories", "/api/features"]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-type"), /application\/json/, path);
    const body = await response.json();
    if (path === "/api/ustorage/branches") assert.match(JSON.stringify(body), /Synthetic test branch/);
    if (path === "/api/features") {
      assert.equal(body.outboundPaused, true);
      for (const service of ["email", "whatsapp", "crm", "payments"]) assert.equal(body.features[service].available, false, service);
    }
    checks.push(`essential read ${path}`);
  }
  for (const [method, path] of [
    ["GET", "/api/stripe/config"], ["POST", "/api/stripe/create-payment-intent"],
    ["POST", "/api/admin/email-templates/send-manual"],
    ["POST", "/api/admin/email-campaigns/synthetic/send"],
    ["POST", "/api/admin/whatsapp/send"],
    ["POST", "/api/admin/whatsapp/conversations/synthetic/reply"],
    ["POST", "/api/admin/conversations/synthetic/messages"],
    ["POST", "/api/admin/crm/outbox/process"],
    ["POST", "/api/admin/crm/outbox/synthetic/retry"],
    ["POST", "/api/webhooks/whatsapp/inbound"], ["POST", "/api/webhooks/whatsapp/status"],
    ["POST", "/api/auth/forgot-password"],
  ]) {
    const response = await fetch(base + path, { method });
    assert.equal(response.status, 503, path);
    assert.equal((await response.json()).code, "MIGRATION_PAUSED");
    checks.push(`outbound blocked ${method} ${path}`);
  }
  const csrf = await fetch(base + "/api/auth/email-login", {
    method: "POST", headers: { Origin: "https://example.invalid", "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(csrf.status, 403);
  checks.push("production cross-origin write rejected");
  const after = await database.query("SELECT (SELECT count(*)::int FROM users) AS users, (SELECT count(*)::int FROM crm_outbox) AS outbox");
  assert.deepEqual(after.rows, before.rows, "no startup user seeding or outbox writes");
  checks.push("no startup user seeding or outbox writes");
  const network = (await readFile(evidencePath, "utf8")).trim().split("\n").filter(Boolean);
  // Clerk anonymous startup requires configured synthetic SDK keys, not the
  // removed Replit Auth discovery or any external authentication/delivery call.
  assert.deepEqual(network, [], "no attempted external authentication, delivery or provider calls");
  checks.push("anonymous Clerk startup; no external provider or transport attempts");
  await mkdir("reports/staging-smoke", { recursive: true });
  await writeFile("reports/staging-smoke/result.json", JSON.stringify({
    checkedAt: new Date().toISOString(), mode: "compiled-production", migrationMode: true,
    data: "fresh guarded synthetic cluster", checks,
    limits: ["OIDC discovery metadata controlled; no OAuth live verification", "Anonymous shells do not verify signed-in UI", "No published HTTPS/proxy/provider/data verification", "No publication or customer-launch approval"],
  }, null, 2) + "\n");
  console.log(`Compiled staging smoke passed: ${checks.length} checks. Synthetic preview port: ${port}`);
  if (process.env.SMOKE_PREVIEW_SECONDS) await new Promise(resolveWait =>
    setTimeout(resolveWait, Number(process.env.SMOKE_PREVIEW_SECONDS) * 1000));
} finally {
  if (child && child.exitCode === null) {
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
    await exited;
    clearTimeout(timer);
  }
  await database.end();
}
