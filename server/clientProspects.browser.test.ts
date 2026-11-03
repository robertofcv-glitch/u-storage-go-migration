import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { DEFAULT_ADMIN_WORKSPACE_LAYOUT } from "@shared/adminWorkspaces";

// Real routed admin components and CSS; synthetic identity/API responses only.
test("canonical Usuarios distinguishes unclaimed, verified and review from suspension and shows every association in ES/EN", { timeout: 180_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "prospects-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(dir, "cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get(/^\/admin\/dashboard\/.*/, async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/adminDeletionBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const errors: string[] = [];
  try {
    for (const lang of ["en", "es"]) {
      const context = await browser.newContext();
      const users = [
        { id: "unclaimed", fullName: "Synthetic phone-only", phone: "5591112222", email: null, clientAccessState: "unclaimed", isActive: true, status: "active" },
        { id: "verified", fullName: "Synthetic verified", email: "verified@example.test", clientAccessState: "verified", isActive: false, status: "suspended" },
        { id: "review", fullName: "Synthetic review", email: null, intakeEmail: "needs-review@example.test", intakePhone: "5593334444", clientAccessState: "review", isActive: true, status: "active" },
      ].map(u => ({ ...u, userType: "client", profiles: ["client"], platformRoles: [], memberships: [], createdAt: "2026-01-01" }));
      await context.route("**/*", async route => {
        const url = new URL(route.request().url()), p = url.pathname;
        if (url.origin !== origin) return route.abort();
        const send = (json: unknown) => route.fulfill({ json });
        if (p === "/__fixture/provider-session") return send({ isLoaded: true, isSignedIn: true, sessionId: "prospect-fixture" });
        if (!p.startsWith("/api/")) return route.continue();
        if (p === "/api/impersonate/current") return send({ user: { id: "admin", fullName: "Synthetic Operator", email: "operator@example.test", roles: [{ role: "admin" }],
          platformRoles: ["super_admin"], activePlatformRole: "super_admin", effectivePermissions: ["*"] }, isImpersonated: false });
        if (p === "/api/admin/workspace-layout") return send({ layout: DEFAULT_ADMIN_WORKSPACE_LAYOUT });
        if (p === "/api/admin/organization/users" || p === "/api/admin/users") return send({ users });
        if (p === "/api/admin/users/review") return send({ user: users[2] });
        if (p === "/api/admin/users/review/roles") return send({ roles: [{ role: "client", isActive: true }], platformRoles: [] });
        if (p === "/api/admin/users/review/quotes") return send({ quotes: Array.from({ length: 7 }, (_, i) => ({
          id: `q${i}`, quoteNumber: `RK-PROSPECT-${i}`, fromAddress: "Origin", toAddress: "Destination",
          workflowStatus: "intake", prospectOnly: i !== 0, createdAt: "2026-01-01",
        })) });
        if (p.endsWith("/ratings")) return send({ receivedRatings: [], givenRatings: [] });
        if (p.endsWith("/memberships")) return send({ memberships: [] });
        if (p.endsWith("/addresses")) return send({ addresses: [] });
        if (p.endsWith("/activity")) return send({ logs: [] });
        if (p === "/api/admin/platform-roles") return send({ roles: [] });
        if (p.endsWith("/companies") || p.endsWith("/organization/companies")) return send({ companies: [], activeCompanyId: null });
        if (p === "/api/admin/deletion-capabilities") return send({ canDelete: false, reason: "not-enabled" });
        if (p === "/api/admin/staff-access-requests") return send({ requests: [] });
        if (p === "/api/admin/platform-invitations") return send({ invitations: [] });
        if (p === "/api/admin/organization/reconciliation") return send({ parity: "ok", discrepancies: [], readOnly: true });
        return send({});
      });
      const page = await context.newPage();
      page.on("pageerror", error => errors.push(error.stack || error.message));
      await page.goto(`${origin}/admin/dashboard/usuarios?tab=users&lang=${lang}`);
      await page.getByText("Synthetic phone-only", { exact: true }).waitFor({ timeout: 10_000 }).catch(async error => {
        console.error({ errors, body: (await page.locator("body").innerText()).slice(0, 3500) });
        throw error;
      });
      await page.getByText(lang === "es" ? "Contacto sin reclamar" : "Unclaimed contact", { exact: true }).waitFor();
      await page.getByText(lang === "es" ? "Cuenta registrada" : "Registered account", { exact: true }).waitFor();
      const verifiedRow = page.locator("article").filter({ hasText: "Synthetic verified" });
      await verifiedRow.getByText(lang === "es" ? "Suspendida" : "Suspended", { exact: true }).waitFor();
      await page.getByText("needs-review@example.test", { exact: false }).first().waitFor();
      await page.goto(`${origin}/admin/dashboard/users/review?lang=${lang}`);
      await page.getByText(lang === "es" ? "En revisión" : "Under review", { exact: true }).waitFor();
      const quotes = page.getByTestId("card-user-quotes");
      await quotes.getByText("RK-PROSPECT-6", { exact: true }).waitFor();
      assert.equal(await quotes.getByText(lang === "es" ? "Solo contacto asociado" : "Contact association only", { exact: true }).count(), 6);
      assert.equal(await quotes.getByText(lang === "es" ? "Titular autorizado" : "Authorized customer", { exact: true }).count(), 1);
      await page.getByText(lang === "es" ? "Contacto de captura (no es correo de cuenta): needs-review@example.test"
        : "Intake contact (not account email): needs-review@example.test", { exact: true }).waitFor();
      await context.close();
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await vite.close();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});
