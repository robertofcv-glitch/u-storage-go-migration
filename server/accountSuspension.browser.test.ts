import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { sql } from "drizzle-orm";
import { pool, closeAccountDatabase } from "./db";
import { suspensionFixture } from "./testSupport/accountSuspension";

test("routed suspension confirmation, open private tab, fresh navigation and explicit reactivation", { timeout: 240000 }, async () => {
  const { app, db, writes } = await suspensionFixture();
  // Administration's surrounding read endpoints are not under test; directory,
  // identity, impact preview and PATCH are real.
  app.get("/api/staff-access/reviewer", (_req, res) => res.json({ canReview: false }));
  app.get(["/api/admin/access-requests", "/api/admin/platform-invitations"], (_req, res) => res.json({ requests: [], invitations: [] }));
  const server = createServer(app);
  const dir = await mkdtemp(path.join(tmpdir(), "suspension-browser-"));
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(dir, "cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    plugins: [{
      name: "suspension-layout", enforce: "pre",
      resolveId(source) { if (source === "@/components/layout/DashboardLayout") return "\0suspension-layout"; },
      load(id) { if (id === "\0suspension-layout") return "export function DashboardLayout({children}) { return children; }"; },
    }],
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get(/^\/(?:admin|dashboard|mover|sign-in|account).*/, async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/accountSuspensionBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const root = await browser.newContext(), commercial = await browser.newContext();
  await root.addCookies([{ name: "fixture_provider", value: "root", url: base }]);
  await commercial.addCookies([{ name: "fixture_provider", value: "commercial", url: base }]);
  const admin = await root.newPage(), open = await commercial.newPage();
  const errors: string[] = [];
  for (const page of [admin, open]) page.on("pageerror", error => errors.push(error.message));
  try {
    await open.goto(`${base}/dashboard`);
    await open.getByRole("heading", { name: "Trabajo privado sintético" }).waitFor();
    await admin.goto(`${base}/admin/dashboard/usuarios?tab=administration`);
    const staff = admin.locator("div.rounded-lg.border").filter({ hasText: "Synthetic Commercial" }).filter({ has: admin.getByRole("button", { name: "Abrir persona" }) }).last();
    await staff.getByRole("button", { name: "Abrir persona" }).click();
    await admin.getByTestId("button-user-lifecycle").click();
    const dialog = admin.getByRole("alertdialog");
    await dialog.getByText(/No se elimina la cuenta ni la información ya descargada/).waitFor();
    await dialog.getByRole("button", { name: "Confirmar suspensión" }).click();
    await dialog.waitFor({ state: "hidden" });
    await admin.getByTestId("card-user-identity-summary").getByText("Suspendido", { exact: true }).waitFor();
    await open.getByRole("heading", { name: "Tu cuenta no está disponible." }).waitFor({ timeout: 25000 });
    assert.equal(await open.getByRole("button", { name: "Guardar trabajo" }).count(), 0);
    const denial = await commercial.request.post(`${base}/api/private/write`);
    assert.equal(denial.status(), 401); assert.equal(writes(), 0);
    for (const url of ["/dashboard", "/mover/dashboard", "/admin/dashboard", "/sign-in", "/account", "/admin-invitation"]) {
      await open.goto(base + url);
      await open.getByRole("heading", { name: "Tu cuenta no está disponible." }).waitFor();
      assert.equal(await open.getByTestId("controlled-sign-in").count(), 0);
    }
    await admin.reload();
    await admin.getByTestId("card-user-identity-summary").getByText("Suspendido", { exact: true }).waitFor();
    assert.equal((await db.execute(sql`SELECT count(*) AS n FROM company_memberships WHERE user_id='commercial' AND status='active'`)).rows[0].n, "1");
    await admin.getByTestId("button-user-lifecycle").click();
    await admin.getByRole("alertdialog").getByRole("button", { name: "Confirmar reactivación" }).click();
    await admin.getByRole("alertdialog").waitFor({ state: "hidden" });
    await open.getByRole("button", { name: "Comprobar acceso" }).click();
    await open.getByRole("heading", { name: "Trabajo privado sintético" }).waitFor();
    // Last-superadmin rejection is actionable, not a generic retry message.
    await admin.goto(`${base}/admin/dashboard/users/root`);
    await admin.getByTestId("button-user-lifecycle").click();
    await admin.getByRole("alertdialog").getByRole("button", { name: "Confirmar suspensión" }).click();
    await admin.getByText(/Asigna y verifica otro superadministrador/).first().waitFor();
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error({ browserErrors: errors, url: admin.url(), text: (await admin.locator("body").innerText()).slice(-5000) });
    throw error;
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    mock.restoreAll(); await closeAccountDatabase(); await pool.end();
    await rm(dir, { recursive: true, force: true });
  }
});
