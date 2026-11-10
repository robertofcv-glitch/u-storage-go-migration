import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium, firefox, webkit } from "playwright";
import { existsSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { registerCompanyRouter } from "./companyRouter";
import { registerDispatchRouter } from "./dispatchRouter";
import { registerOperationsPartnersRouter } from "./operationsPartnersRouter";
import { companies, companyMemberships, moverProfiles, partnerCompanyMemberships, truckTypes, users, userRoles, documentTypes } from "@shared/schema";
import { selectPlatformOption } from "./testSupport/platformSelect";

test("activated unfinished Mover saves real fleet, personnel and explicit availability through ES/EN portal", { timeout: 480_000 }, async t => {
  process.env.FRESH_LAUNCH_MODE = "false";
  await db.execute(sql.raw(await readFile("migrations/0069_mover_lifecycle.sql", "utf8")));
  const [owner, staff, administrator] = await db.insert(users).values([
    { email: `${randomUUID()}@example.test`, isActive: true },
    { email: `${randomUUID()}@example.test`, isActive: true },
    { email: `${randomUUID()}@example.test`, isActive: true },
  ]).returning();
  await db.insert(userRoles).values([{ userId: owner.id, role: "mover" }, { userId: staff.id, role: "super_admin" },
    { userId: administrator.id, role: "mover" }]);
  const membershipId = randomUUID();
  const [company] = await db.insert(moverProfiles).values({
    userId: owner.id, companyName: "", partnerStatus: "pending", onboardingComplete: false,
  }).returning();
  await db.insert(companies).values({ id: company.id, moverProfileId: company.id, name: "Synthetic partner",
    ownerUserId: owner.id, classification: "partner" });
  const membership = { id: membershipId, companyId: company.id, userId: owner.id, role: "owner", status: "active" };
  await db.insert(companyMemberships).values(membership);
  await db.insert(partnerCompanyMemberships).values(membership);
  const adminMembership = { id: randomUUID(), companyId: company.id, userId: administrator.id, role: "admin", status: "active" };
  await db.insert(companyMemberships).values(adminMembership);
  await db.insert(partnerCompanyMemberships).values(adminMembership);
  const [other] = await db.insert(moverProfiles).values({ userId: owner.id, companyName: "Other synthetic company",
    partnerStatus: "active", onboardingComplete: true }).returning();
  await db.insert(companies).values({ id: other.id, moverProfileId: other.id, name: other.companyName,
    ownerUserId: owner.id, classification: "partner" });
  const otherMembership = { ...membership, id: randomUUID(), companyId: other.id };
  await db.insert(companyMemberships).values(otherMembership);
  await db.insert(partnerCompanyMemberships).values(otherMembership);
  await db.insert(documentTypes).values({ key: `portal-missing-${randomUUID()}`, nameEs: "Documento pendiente",
    nameEn: "Missing company document", scope: "company", isRequired: true });
  await db.insert(truckTypes).values({ name: "Synthetic truck", nameEs: "Camión sintético",
    capacityKg: 1500, capacityTons: "1.5", baseRate: "100", hourlyRate: "50", perKmRate: "10" });
  const directory = await mkdtemp(path.join(tmpdir(), "activated-mover-portal-"));
  const app = express(), server = createServer(app);
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-test-user") || owner.id;
    req.session = { activePartnerCompanyId: company.id, save: (cb: any) => cb() };
    next();
  });
  app.use("/api", registerCompanyRouter());
  app.use("/api", registerDispatchRouter());
  app.use("/api", registerOperationsPartnersRouter());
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
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl, `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script>window.setupTestCompany=${JSON.stringify(company.id)};window.setupTestMembershipIds=${JSON.stringify({ [company.id]: req.header("x-test-user") === administrator.id ? adminMembership.id : membershipId, [other.id]: otherMembership.id })}</script><script type="module" src="/@fs/${fixture}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const lifecycleUrl = `${base}/api/admin/operations/partners/${company.id}/lifecycle`;
    const initialResponse = await fetch(lifecycleUrl, { headers: { "x-test-user": staff.id } });
    assert.equal(initialResponse.status, 200);
    const initial = await initialResponse.json();
    const activated = await fetch(lifecycleUrl, { method: "POST",
      headers: { "content-type": "application/json", "x-test-user": staff.id },
      body: JSON.stringify({ action: "activate", bypassRequirements: true,
        expectedVersion: initial.history.version, expectedUpdatedAt: initial.activation.updatedAt,
        reason: "Synthetic portal activation through the administrative API" }),
    });
    assert.equal(activated.status, 200, await activated.text());
    for (const engine of [chromium, firefox, webkit]) {
      const executablePath = engine === chromium
        ? execFileSync("which", ["chromium"], { encoding: "utf8" }).trim() : engine.executablePath();
      await t.test(engine.name(), { skip: !existsSync(executablePath) ? `${engine.name()} executable unavailable` : false }, async () => {
      const browser = await engine.launch({ executablePath, headless: true,
        ...(engine === chromium ? { args: ["--no-sandbox"] } : {}) });
      try {
    for (const [language, width] of [["en", 1280], ["es", 390]] as const) {
      const es = language === "es", page = await browser.newPage({ viewport: { width, height: 900 } });
      // Browser traffic is separately constrained: Node's socket guard cannot
      // intercept browser processes. No provider or public requests are allowed.
      await page.route("**/*", route => {
        const host = new URL(route.request().url()).hostname;
        return ["127.0.0.1", "localhost", "[::1]"].includes(host) ? route.continue() : route.abort();
      });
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
      const suffix = `${engine.name()} ${language}`;
      await dialog.getByLabel(es ? "Nombre o alias" : "Name or alias").fill(`Portal truck ${suffix}`);
      await dialog.getByRole("button", { name: es ? "Guardar" : "Save", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      const fleet = await (await page.request.get(`${base}/api/partner/dispatch/fleet`)).json();
      const truck = fleet.find((v: any) => v.name === `Portal truck ${suffix}`);
      assert.equal(truck.availabilityPattern, null, "activation/creation never publishes a schedule");
      await page.getByRole("button", { name: es ? "Editar vehículo" : "Edit vehicle", exact: true }).last().click();
      dialog = page.getByRole("dialog");
      await dialog.getByLabel(es ? "Nombre o alias" : "Name or alias").fill(`Saved truck ${suffix}`);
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
      // Company selection must drive the actual API, not just a fixture boolean.
      await page.goto(`${base}/mover/dashboard/fleet?language=${language}&partnerCompany=${other.id}`);
      await page.getByRole("button", { name: es ? "Agregar vehículo" : "Add vehicle", exact: true }).first().waitFor();
      assert.equal(await page.getByText(`Saved truck ${suffix}`, { exact: true }).count(), 0);
      await page.goto(url("fleet", `&tab=availability&vehicleId=${truck.id}&date=2040-06-04`));
      await page.getByRole("button", { name: /Editar bloque 1.*Bloqueado|Edit block 1.*Blocked/ }).waitFor();
      const persistedFleet = await (await page.request.get(`${base}/api/partner/dispatch/fleet`,
        { headers: { "X-Partner-Company": company.id } })).json();
      assert.equal(persistedFleet.find((v: any) => v.id === truck.id).name, `Saved truck ${suffix}`);
      assert.equal(persistedFleet.find((v: any) => v.id === truck.id).availabilityPattern.baseline, "available");
      await page.goto(url("drivers"));
      await page.getByLabel(es ? "Nombre completo" : "Full name").fill(`Portal person ${suffix}`);
      await page.getByRole("button", { name: es ? "Guardar perfil" : "Save profile", exact: true }).click();
      await page.getByText(`Portal person ${suffix}`, { exact: true }).waitFor();
      await page.getByRole("button", { name: es ? "Editar" : "Edit", exact: true }).last().click();
      await page.getByLabel(es ? "Nombre completo" : "Full name").fill(`Saved person ${suffix}`);
      await page.getByRole("button", { name: es ? "Guardar perfil" : "Save profile", exact: true }).click();
      await page.getByText(`Saved person ${suffix}`, { exact: true }).waitFor();
      await page.reload();
      await page.getByText(`Saved person ${suffix}`, { exact: true }).waitFor();
      await noSetupWarning();
      // Same company, separate account and existing admin membership after reload.
      await page.setExtraHTTPHeaders({ "x-test-user": administrator.id });
      for (const route of ["fleet", "drivers", "calendar", "company"]) {
        await page.goto(url(route, "&role=admin"));
        await page.reload();
        if (route === "fleet") {
          await page.getByText(`Saved truck ${suffix}`, { exact: true }).waitFor();
          assert.equal(await page.getByRole("button",
            { name: es ? "Agregar vehículo" : "Add vehicle", exact: true }).first().isEnabled(), true);
        }
        if (route === "drivers") await page.getByText(`Saved person ${suffix}`, { exact: true }).waitFor();
        if (route === "calendar") await page.getByText(es ? "Calendario operativo" : "Operations calendar", { exact: true }).waitFor();
        if (route === "company") await page.getByLabel(es ? "Correo electrónico" : "Email address", { exact: true }).waitFor();
        await noSetupWarning();
      }
      const [stored] = await db.select().from(moverProfiles).where(eq(moverProfiles.id, company.id));
      assert.equal(stored.onboardingComplete, false);
      assert.equal(stored.companyName, "");
      const [retained] = await db.select().from(partnerCompanyMemberships).where(eq(partnerCompanyMemberships.id, membershipId));
      assert.equal(retained.companyId, company.id);
      assert.equal(retained.userId, owner.id);
      assert.equal(retained.role, "owner");
      assert.equal(retained.status, "active");
      assert.deepEqual(errors, []);
      await page.close();
    }
      } finally { await browser.close(); }
      });
    }
  } finally {
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true }); await pool.end();
  }
});
