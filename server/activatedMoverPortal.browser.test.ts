import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { registerCompanyRouter } from "./companyRouter";
import { registerDispatchRouter } from "./dispatchRouter";
import { setMoverOperatingAccess } from "./services/moverOperatingAccess";
import { companies, companyMemberships, moverProfiles, partnerCompanyMemberships, truckTypes, users, userRoles } from "@shared/schema";
import { selectPlatformOption } from "./testSupport/platformSelect";

test("activated unfinished Mover saves real fleet, personnel and explicit availability through ES/EN portal", { timeout: 240_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "false";
  await db.execute(sql.raw(await readFile("migrations/0069_mover_lifecycle.sql", "utf8")));
  const [owner, staff] = await db.insert(users).values([
    { email: `${randomUUID()}@example.test`, isActive: true },
    { email: `${randomUUID()}@example.test`, isActive: true },
  ]).returning();
  await db.insert(userRoles).values([{ userId: owner.id, role: "mover" }, { userId: staff.id, role: "super_admin" }]);
  const membershipId = randomUUID();
  const [company] = await db.insert(moverProfiles).values({
    userId: owner.id, companyName: "", partnerStatus: "pending", onboardingComplete: false,
  }).returning();
  await db.insert(companies).values({ id: company.id, moverProfileId: company.id, name: "Synthetic partner",
    ownerUserId: owner.id, classification: "partner" });
  const membership = { id: membershipId, companyId: company.id, userId: owner.id, role: "owner", status: "active" };
  await db.insert(companyMemberships).values(membership);
  await db.insert(partnerCompanyMemberships).values(membership);
  await db.insert(truckTypes).values({ name: "Synthetic truck", nameEs: "Camión sintético",
    capacityKg: 1500, capacityTons: "1.5", baseRate: "100", hourlyRate: "50", perKmRate: "10" });
  await setMoverOperatingAccess(company.id, { userId: staff.id, role: "super_admin" }, {
    action: "activate", bypassRequirements: true, expectedVersion: 0, expectedUpdatedAt: company.updatedAt.toISOString(),
    reason: "Synthetic portal activation",
  });
  const directory = await mkdtemp(path.join(tmpdir(), "activated-mover-portal-"));
  const app = express(), server = createServer(app);
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = owner.id;
    req.session = { activePartnerCompanyId: company.id, save: (cb: any) => cb() };
    next();
  });
  app.use("/api", registerCompanyRouter());
  app.use("/api", registerDispatchRouter());
  const { createServer: createVite } = await import("vite");
  const fixture = path.resolve("client/src/pages/mover/MoverSetup.browser.fixture.tsx");
  const context = path.resolve("client/src/pages/mover/MoverSetup.browser.context.tsx");
  const vite = await createVite({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "cache"),
    css: { postcss: { plugins: [] } }, optimizeDeps: { entries: [fixture] },
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    resolve: { alias: [
      { find: "@/contexts/PartnerCompanyContext", replacement: context },
      { find: "@/components/layout/DashboardLayout", replacement: context },
      { find: "@shared", replacement: path.resolve("shared") }, { find: "@", replacement: path.resolve("client/src") },
    ] },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.use(async (req, res, next) => {
    if (!req.headers.accept?.includes("text/html")) return next();
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl, `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script>window.setupTestCompany=${JSON.stringify(company.id)};window.setupTestMembershipIds=${JSON.stringify({ [company.id]: membershipId })}</script><script type="module" src="/@fs/${fixture}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  try {
    for (const [language, width] of [["en", 1280], ["es", 390]] as const) {
      const es = language === "es", page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(15000);
      page.setDefaultNavigationTimeout(60000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      const url = (route: string, extra = "") => `${base}/mover/dashboard/${route}?language=${language}&partnerCompany=${company.id}${extra}`;
      const noSetupWarning = async () => {
        assert.equal(await page.getByRole("button", { name: /Refresh requirements|Actualizar requisitos/ }).count(), 0);
        assert.equal(await page.getByText(/Operational tool access|Acceso a herramientas operativas/).count(), 0);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      };
      await page.goto(url("fleet"));
      const add = page.getByRole("button", { name: es ? "Agregar vehículo" : "Add vehicle", exact: true }).first();
      await add.waitFor();
      await noSetupWarning();
      await add.focus(); await page.keyboard.press("Enter");
      let dialog = page.getByRole("dialog");
      await dialog.getByLabel(es ? "Nombre o alias" : "Name or alias").fill(`Portal truck ${language}`);
      await dialog.getByRole("button", { name: es ? "Guardar" : "Save", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      const fleet = await (await page.request.get(`${base}/api/partner/dispatch/fleet`)).json();
      const truck = fleet.find((v: any) => v.name === `Portal truck ${language}`);
      assert.equal(truck.availabilityPattern, null, "activation/creation never publishes a schedule");
      await page.getByRole("button", { name: es ? "Editar vehículo" : "Edit vehicle", exact: true }).last().click();
      dialog = page.getByRole("dialog");
      await dialog.getByLabel(es ? "Nombre o alias" : "Name or alias").fill(`Saved truck ${language}`);
      await dialog.getByRole("button", { name: es ? "Guardar" : "Save", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.goto(url("fleet", `&tab=availability&vehicleId=${truck.id}&date=2040-06-04`));
      const baseline = page.getByLabel(es ? "Disponibilidad habitual" : "Usual availability", { exact: true });
      await baseline.waitFor();
      await selectPlatformOption(baseline, "available");
      await page.locator('input[type="date"]').last().fill("2040-06-04");
      await page.getByRole("button", { name: es ? "Previsualizar cambios" : "Preview changes", exact: true }).click();
      await page.getByRole("button", { name: es ? "Guardar patrón" : "Save pattern", exact: true }).click();
      await page.waitForResponse(r => r.url().includes("/effective-availability") && r.ok());
      await page.reload();
      await baseline.waitFor();
      assert.match((await baseline.textContent()) || "", es ? /Normalmente disponible/ : /Normally available/);
      await page.getByRole("button", { name: /Editar bloque 1|Edit block 1/ }).click();
      dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: es ? "Confirmar excepción" : "Confirm exception", exact: true }).click();
      await dialog.getByRole("button", { name: es ? "Confirmar" : "Confirm", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await page.getByRole("button", { name: /Editar bloque 1.*Bloqueado|Edit block 1.*Blocked/ }).waitFor();
      await noSetupWarning();
      await page.goto(url("drivers"));
      await page.getByLabel(es ? "Nombre completo" : "Full name").fill(`Portal person ${language}`);
      await page.getByRole("button", { name: es ? "Guardar perfil" : "Save profile", exact: true }).click();
      await page.getByText(`Portal person ${language}`, { exact: true }).waitFor();
      await page.getByRole("button", { name: es ? "Editar" : "Edit", exact: true }).last().click();
      await page.getByLabel(es ? "Nombre completo" : "Full name").fill(`Saved person ${language}`);
      await page.getByRole("button", { name: es ? "Guardar perfil" : "Save profile", exact: true }).click();
      await page.getByText(`Saved person ${language}`, { exact: true }).waitFor();
      await page.reload();
      await page.getByText(`Saved person ${language}`, { exact: true }).waitFor();
      await noSetupWarning();
      const [stored] = await db.select().from(moverProfiles).where(eq(moverProfiles.id, company.id));
      assert.equal(stored.onboardingComplete, false);
      assert.equal(stored.companyName, "");
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true }); await pool.end();
  }
});
