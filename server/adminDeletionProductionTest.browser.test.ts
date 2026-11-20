import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { pool, closeAccountDatabase } from "./db";
import { AdminDeletionService } from "./adminDeletion/service";
import { initializeAdminDeletion } from "./adminDeletion/schema";
import { registerAdminDeletionRouter } from "./adminDeletion/router";
import { prepareCleanupBrowserFixture, createCleanupBrowserOpportunity } from "./testSupport/productionTestCleanupFixture";

test("routed production test cleanup requires exact target, both attestations and fresh mode; real Toku remains protected", { timeout: 120_000 }, async () => {
  process.env.SESSION_SECRET = "synthetic_cleanup_browser_secret";
  await prepareCleanupBrowserFixture({ legacyHistory: true });
  const offer = await createCleanupBrowserOpportunity("synthetic-quotes", true);
  await initializeAdminDeletion();
  const app = express(), server = createServer(app), dir = await mkdtemp(path.join(tmpdir(), "test-cleanup-browser-"));
  const service = new AdminDeletionService(async () => { throw new Error("No identity provider calls"); });
  let denied = false, impersonating = false;
  app.use(express.json());
  app.use("/api", (req, _res, next) => {
    (req as any).clerkLocalUserId = "sa";
    (req as any).session = { activePlatformRole: denied ? "ventas" : "super_admin" };
    next();
  }, registerAdminDeletionRouter(service));
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(dir, "cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/__deletion-fixture", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/adminDeletionBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 402, height: 874 } });
    let writes = 0;
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "cleanup-browser" } });
      if (url.pathname === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "sa",
        activePlatformRole: denied ? "ventas" : "super_admin", platformRoles: ["super_admin"], effectivePermissions: ["*"] },
      isImpersonated: impersonating } });
      if (route.request().method() === "DELETE") writes++;
      return route.continue();
    });
    await page.goto(`${base}/__deletion-fixture?lang=es`);
    await page.getByRole("button", { name: "Eliminar cotización permanentemente", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: "Eliminar prueba de producción", exact: true }).check();
    await dialog.getByText("TEST-synthetic-quotes", { exact: true }).first().waitFor();
    const confirm = dialog.locator("input[id^='delete-confirm-']");
    const reason = dialog.locator("textarea");
    const final = dialog.getByRole("button", { name: "Eliminar prueba", exact: true });
    await confirm.fill("ELIMINAR PRUEBA TEST-synthetic-quotes synthetic-quotes");
    await reason.fill("Synthetic no-real-money browser regression");
    assert.equal(await final.isEnabled(), false, "attestations required in addition to phrase and reason");
    await dialog.getByRole("checkbox", { name: /Entiendo que eliminar/ }).check();
    assert.equal(await final.isEnabled(), false);
    await dialog.getByRole("checkbox", { name: /Atestiguo que/ }).check();
    assert.equal(await final.isEnabled(), true);
    // A mode change must clear both attestations and the signed confirmation.
    await dialog.getByRole("radio", { name: "Eliminación ordinaria", exact: true }).check();
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith("/api/admin/deletions/quotes/synthetic-quotes?mode=production_test") && r.status() === 200),
      dialog.getByRole("radio", { name: "Eliminar prueba de producción", exact: true }).check(),
    ]);
    await page.waitForFunction(() => Array.from(document.querySelectorAll("button")).some(b =>
      b.textContent?.includes("Actualizar vista previa") && !b.disabled));
    await page.waitForFunction(() => (document.querySelector("input[id^='delete-confirm-']") as HTMLInputElement)?.value === "");
    assert.equal(await dialog.getByRole("checkbox", { name: /Atestiguo que/ }).isChecked(), false);
    await confirm.fill("ELIMINAR PRUEBA TEST-synthetic-quotes synthetic-quotes");
    await reason.fill("Synthetic no-real-money browser regression");
    await dialog.getByRole("checkbox", { name: /Entiendo que eliminar/ }).check();
    await dialog.getByRole("checkbox", { name: /Atestiguo que/ }).check();
    assert.equal(await final.isEnabled(), true);
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/production-test-cleanup-es.jpg", fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await final.click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(writes, 1);
    assert.equal((await pool.query("SELECT id FROM quotes WHERE id='synthetic-quotes'")).rowCount, 0);
    assert.equal((await pool.query("SELECT id FROM admin_deletion_operations WHERE target_id='synthetic-quotes' AND details->>'mode'='production_test'")).rowCount, 1);
    assert.equal((await pool.query("SELECT id FROM quote_activity_log WHERE id='legacy-original-activity' AND actor_id='sa'")).rowCount, 1);
    assert.equal((await pool.query("SELECT id FROM quote_history_references WHERE id='synthetic-legacy-history'")).rowCount, 1);
    // Independent new target: no real provider requests, only synthetic facts.
    const realOffer = await createCleanupBrowserOpportunity("synthetic-real", false);
    await pool.query(`INSERT INTO toku_links(id,key,payload_hash,token_hash,token,customer_name,customer_email,customer_phone,
      concept,amount,quote_id,offer_revision_id,creator_id,status,dry_run,methods,delivery,wants_factura,publico_general,fiscal,expires_at)
      VALUES('synthetic-link','synthetic-link','x','synthetic-link','x','Test','test@example.test','+525555555555',
        'Synthetic',10000,'synthetic-real',$1,'sa','approval_required',false,'[]','copy',false,true,'{}',now()+interval '1 day')`, [realOffer.id]);
    await pool.query(`INSERT INTO toku_transactions(provider_id,link_id,event_id,customer_id,account_id,amount,currency,method,status,effective_at)
      VALUES('synthetic-TOKU-reference','synthetic-link','event','customer','account',10000,'MXN','card','refunded',now())`);
    const response = await page.request.get(`${base}/api/admin/deletions/quotes/synthetic-real?mode=production_test`);
    const blocked = await response.json();
    assert.equal(blocked.canDelete, false);
    assert.ok(blocked.blockers.some((b: any) => b.detail === "synthetic-TOKU-reference · refunded"));
    await page.goto(`${base}/__deletion-fixture?lang=es&quoteId=synthetic-real`);
    await page.getByRole("button", { name: "Eliminar cotización permanentemente", exact: true }).click();
    await dialog.getByRole("radio", { name: "Eliminar prueba de producción", exact: true }).check();
    await dialog.getByText(/synthetic-TOKU-reference · refunded/).waitFor();
    assert.equal(await final.isEnabled(), false);
    denied = true;
    assert.equal((await page.request.get(`${base}/api/admin/deletions/quotes/synthetic-real?mode=production_test`)).status(), 403);
    denied = false; impersonating = true;
    await Promise.all([page.waitForResponse(r => r.url().endsWith("/api/impersonate/current")), page.reload()]);
    assert.equal(await page.getByRole("button", { name: "Eliminar cotización permanentemente", exact: true }).count(), 0);
    assert.ok(offer.id);
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    await service.close(); await closeAccountDatabase(); await pool.end(); await rm(dir, { recursive: true, force: true });
  }
});
