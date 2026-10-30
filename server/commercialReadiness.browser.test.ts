import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

test("detail evidence failure recovers to historical Nueva without a mutation in ES/EN", { timeout: 90000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "commercial-readiness-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite-cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/fixture", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/commercialReadinessBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    args: ["--no-sandbox"], headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  let available = false, reads = 0;
  const mutations: string[] = [], errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const url = new URL(route.request().url()), p = url.pathname;
    if (url.origin !== base) return route.abort();
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "fixture-session" } });
    if (!p.startsWith("/api/")) return route.continue();
    if (route.request().method() !== "GET") {
      mutations.push(p); return route.fulfill({ status: 403, json: {} });
    }
    if (p.endsWith("/commercial")) {
      reads++;
      return route.fulfill({ status: available ? 200 : 503, json: available ? {
        stage: "submitted_new", fallback: true, version: 1, ownerId: null,
        safeguards: { evidenceUnavailable: true }, transitions: [], audit: [], intakeBlockedReason: null,
      } : { code: "commercial_evidence_schema_unavailable" } });
    }
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "admin-fixture",
      roles: [{ role: "super_admin" }], platformRoles: ["super_admin"], activePlatformRole: "super_admin", effectivePermissions: ["*"] } } });
    if (p.endsWith("/review-workspace")) return route.fulfill({ json: { editable: false } });
    if (p.endsWith("/eligible-owners")) return route.fulfill({ json: { teamMembers: [] } });
    if (p.endsWith("/attachments")) return route.fulfill({ json: { attachments: [] } });
    if (p.endsWith("/addon-catalog")) return route.fulfill({ json: { addOns: [] } });
    if (p.endsWith("/intake-availability")) return route.fulfill({ json: { status: "unknown", windows: [] } });
    if (p === "/api/admin/services") return route.fulfill({ json: { services: [] } });
    if (p === "/api/ustorage/branches") return route.fulfill({ json: { branches: [] } });
    if (p.endsWith("/final-review")) return route.fulfill({ json: {} });
    return route.fulfill({ json: [] });
  });
  try {
    for (const lang of ["es", "en"]) {
      const es = lang === "es";
      available = false; await page.goto(`${base}/fixture?lang=${lang}`);
      await page.getByText(es ? "Etapa no verificada" : "Stage unverified", { exact: true }).waitFor();
      assert.equal(await page.getByTestId("historical-evidence-warning").count(), 0);
      assert.equal(await page.getByRole("button", { name: es ? "Pasar a Revisión" : "Move to review", exact: true }).count(), 0);
      available = true;
      const before = reads;
      await page.getByRole("alert").filter({ hasText: es ? "No se pudo verificar la etapa comercial." : "Commercial stage could not be verified." })
        .getByRole("button", { name: es ? "Reintentar" : "Retry", exact: true }).click();
      await page.getByTestId("historical-evidence-warning").waitFor();
      assert.ok(reads > before);
      const reviewEntry = page.getByRole("button", { name: es ? "Pasar a Revisión" : "Move to review", exact: true });
      await reviewEntry.waitFor();
      assert.equal(await reviewEntry.isEnabled(), true, "optional evidence warning cannot prevent ownership");
      assert.equal(await page.getByText(/if there are no outstanding commitments|si no hay compromisos pendientes/).count(), 0);
      assert.equal(await page.getByText(es ? "Etapa no verificada" : "Stage unverified", { exact: true }).count(), 0);
    }
    assert.deepEqual(mutations, []);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Synthetic detail errors:", errors, "Rendered:", (await page.locator("body").innerText()).slice(0, 4500));
    throw error;
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
