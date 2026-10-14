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
  for (const path of ["/", "/QR", "/login", "/admin/dashboard", "/mover/dashboard"]) {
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
  for (const path of ["/api/auth/user", "/api/client/quotes", "/api/quotes/synthetic", "/api/admin/users", "/api/admin/service-readiness",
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
      assert.equal(body.migrationBlocked, true);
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
