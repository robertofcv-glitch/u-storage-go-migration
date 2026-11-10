import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { selectPlatformOption } from "./testSupport/platformSelect";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { registerCompanyRouter } from "./companyRouter";
import { enforcePartnerSurface } from "./partnerTeamRouter";
import { partnerMembershipAccountColumns } from "./accountSchemaContract";
import { companyInvitationTransport } from "./services/companyInvitationDelivery";
import { authIdentities, companies, companyMemberships, moverProfiles, partnerCompanyMemberships, users, userRoles } from "@shared/schema";
import { registerOperationsPartnersRouter } from "./operationsPartnersRouter";
import { grantFixtureRolePermissions } from "./testSupport/currentRoleFixtures";

test("owner completes missing and stale profiles, explicitly retries admin invitation, and keeps company scope in both languages", { timeout: 240_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.APP_URL = "https://company.example.test";
  await db.execute(sql.raw(await readFile("migrations/admin_deletion_operations.sql", "utf8")));
  const owner = randomUUID(), recipient = randomUUID(), viewer = randomUUID();
  const company = randomUUID(), other = randomUUID();
  const administrator = randomUUID();
  await db.insert(users).values({ id: administrator, email: "activation-browser@example.test", isActive: true });
  await db.insert(userRoles).values({ userId: administrator, role: "operations" });
  await grantFixtureRolePermissions("operations", ["action:companies:manage", "capability:movers:lifecycle_manage"]);
  for (const id of [owner, recipient, viewer]) {
    await db.insert(users).values({ id, email: `${id}@example.test`, isActive: true });
    await db.insert(authIdentities).values({ userId: id, subject: `fixture-${id}`, initialVerifiedEmail: `${id}@example.test` });
  }
  for (const id of [company, other]) {
    await db.insert(moverProfiles).values({ id, userId: owner, companyName: id === company ? "" : "Stale valid Mover", partnerStatus: "active", onboardingComplete: false });
    await db.insert(companies).values({ id, name: "Synthetic Mover", classification: "partner", moverProfileId: id, ownerUserId: owner });
    const row = { id: randomUUID(), companyId: id, userId: owner, role: "owner", status: "active" };
    await db.insert(companyMemberships).values(row);
    await db.insert(partnerCompanyMemberships).values(row);
    const viewerRow = { id: randomUUID(), companyId: id, userId: viewer, role: "viewer", status: "active" };
    await db.insert(companyMemberships).values(viewerRow);
    await db.insert(partnerCompanyMemberships).values(viewerRow);
  }
  await db.execute(sql`ALTER TABLE partner_company_memberships RENAME COLUMN personnel_id TO fixture_personnel_id`);
  let sendAttempts = 0;
  mock.method(companyInvitationTransport, "send", async () => { sendAttempts++; throw Object.assign(new Error("Synthetic delivery pause"), { status: 423 }); });
  const directory = await mkdtemp(path.join(tmpdir(), "mover-setup-browser-"));
  const app = express();
  const server = createServer(app);
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.headers["x-test-user"] || owner;
    req.session = { activePartnerCompanyId: company, save: (cb: any) => cb() };
    next();
  });
  app.use(enforcePartnerSurface);
  // Bounded resource fixtures; company readiness and profile writes use real APIs.
  const resourceReads: string[] = [];
  let resourceUnavailable = false;
  let managementUnavailable = false;
  app.get("/api/partner/dispatch/:resource", (req, res) => {
    resourceReads.push(req.params.resource);
    if (resourceUnavailable || managementUnavailable && req.params.resource === "personnel")
      return res.status(503).json({ message: "Technical prerequisite unavailable", code: "DISPATCH_SCHEMA_UNAVAILABLE" });
    if (req.params.resource === "fleet") return res.json([{ id: "fixture-truck", name: "Synthetic visible truck", isActive: true, availabilityRevision: 1 }]);
    if (["crews", "personnel"].includes(req.params.resource)) return res.json([{ id: "fixture-person", name: "Synthetic visible person", role: "driver", identityKind: "individual", isActive: true }]);
    if (req.params.resource === "effective-availability") return res.json({ vehicles: [] });
    if (req.params.resource === "calendar") return res.json({ crews: [], assignments: [], exceptions: [] });
    return res.json([]);
  });
  app.use("/api", registerCompanyRouter());
  app.use("/api", registerOperationsPartnersRouter());
  const { createServer: createVite } = await import("vite");
  const context = path.resolve("client/src/pages/mover/MoverSetup.browser.context.tsx");
  const vite = await createVite({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "cache"),
    css: { postcss: { plugins: [] } },
    optimizeDeps: { entries: [path.resolve("client/src/pages/mover/MoverSetup.browser.fixture.tsx")] },
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    resolve: { alias: [
      { find: "@/contexts/PartnerCompanyContext", replacement: context },
      { find: "@/components/layout/DashboardLayout", replacement: context },
      { find: "@shared", replacement: path.resolve("shared") },
      { find: "@", replacement: path.resolve("client/src") },
    ] },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.use(async (req, res, next) => {
    if (!req.headers.accept?.includes("text/html")) return next();
    const memberships = await db.select(partnerMembershipAccountColumns).from(partnerCompanyMemberships).where(eq(partnerCompanyMemberships.userId, String(req.headers["x-test-user"] || owner)));
    const ids = Object.fromEntries(memberships.map(row => [row.companyId, row.id]));
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl, `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script>window.setupTestCompany=${JSON.stringify(company)};window.setupTestMembershipIds=${JSON.stringify(ids)}</script><script type="module" src="/@fs/${path.resolve("client/src/pages/mover/MoverSetup.browser.fixture.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(15000);
    // Basic views survive incomplete setup; management queries do not run.
    for (const [language, width, id] of [["en", 1280, company], ["es", 390, other]] as const) {
      const es = language === "es";
      await page.setViewportSize({ width, height: 850 });
      for (const route of ["fleet", "drivers", "calendar"]) {
        resourceReads.length = 0;
        await page.goto(`${base}/mover/dashboard/${route}?language=${language}&partnerCompany=${id}`);
        await page.getByRole("link", { name: es ? "Completar perfil de empresa" : "Complete company profile" }).waitFor();
        if (route === "fleet") {
          await page.getByText("Synthetic visible truck", { exact: true }).waitFor();
          assert.equal(await page.getByRole("button", { name: es ? "Agregar vehículo" : "Add vehicle", exact: true }).isDisabled(), true);
        }
        if (route === "drivers") {
          await page.getByText("Synthetic visible person", { exact: true }).waitFor();
          assert.equal(resourceReads.includes("personnel"), false);
          assert.equal(resourceReads.includes("personnel-schedules"), false);
        }
        assert.equal(await page.locator("body").evaluate(node => node.scrollWidth <= window.innerWidth), true);
        const [profile] = await db.select().from(moverProfiles).where(eq(moverProfiles.id, id));
        assert.equal(profile.onboardingComplete, false, "Viewing never reconciles setup");
      }
      // Simultaneous setup and technical failures remain independently explained.
      resourceUnavailable = true;
      await page.goto(`${base}/mover/dashboard/fleet?language=${language}&partnerCompany=${id}`);
      await page.getByRole("link", { name: es ? "Completar perfil de empresa" : "Complete company profile" }).waitFor();
      await page.getByRole("alert").filter({ hasText: es ? "problema técnico" : "technical or database" }).waitFor();
      resourceUnavailable = false;
      // Explicit authorized save returns to the same company and restores only eligible controls.
      await page.getByRole("link", { name: es ? "Completar perfil de empresa" : "Complete company profile" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await dialog.getByLabel(es ? "Buffer entre servicios (min)" : "Turnaround buffer (min)").fill("45");
      await dialog.locator("input").first().fill(es ? "Mover válido" : "Valid Mover");
      await dialog.getByRole("button", { name: es ? "Guardar" : "Save", exact: true }).click();
      await page.getByText("Synthetic visible truck", { exact: true }).waitFor();
      assert.equal(new URL(page.url()).pathname, "/mover/dashboard/fleet");
      assert.equal(new URL(page.url()).searchParams.get("partnerCompany"), id);
      assert.equal((await db.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, id) }))?.turnaroundBufferMinutes, 45);
      await page.getByRole("button", { name: es ? "Agregar vehículo" : "Add vehicle", exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: es ? "Agregar vehículo" : "Add vehicle", exact: true }).isEnabled(), true);
      // Management-only failure must not suppress the safe directory.
      managementUnavailable = true;
      await page.goto(`${base}/mover/dashboard/drivers?language=${language}&partnerCompany=${id}`);
      await page.getByRole("alert").filter({ hasText: es ? "problema técnico" : "technical or database" }).waitFor();
      await page.getByText("Synthetic visible person", { exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: es ? "Agregar persona" : "Add a person", exact: true }).isDisabled(), true);
      managementUnavailable = false;
      await db.update(moverProfiles).set({ onboardingComplete: false, companyName: id === company ? "" : "Stale valid Mover" }).where(eq(moverProfiles.id, id));
    }
    // Changing company while editing retires the unsaved profile and readiness.
    await page.goto(`${base}/mover/dashboard/profile?partnerCompany=${company}&completeSetup=fleet`);
    await page.getByRole("dialog").waitFor();
    await page.getByRole("dialog").locator("input").first().fill("Unsent company A draft");
    await page.evaluate(id => {
      window.history.pushState(null, "", `/mover/dashboard/profile?partnerCompany=${id}&completeSetup=fleet`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, other);
    await page.waitForFunction(() => document.querySelector('[role="dialog"] input')?.getAttribute("value") === "Stale valid Mover");
    assert.equal(await page.getByRole("dialog").locator("input").first().inputValue(), "Stale valid Mover");
    await page.evaluate(id => {
      window.history.pushState(null, "", `/mover/dashboard/fleet?partnerCompany=${id}`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, other);
    await page.getByText(/The profile meets the requirements/).waitFor();
    const colleagueSave = await page.request.patch(`${base}/api/partner/company`, {
      headers: { "X-Partner-Company": other }, data: { expectedCompanyId: other, companyName: "Stale valid Mover", onboardingComplete: true },
    });
    assert.equal(colleagueSave.status(), 200);
    await page.getByRole("button", { name: "Refresh requirements", exact: true }).click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll("button")).some(button => button.textContent?.trim() === "Add vehicle" && !button.disabled));
    await db.update(moverProfiles).set({ onboardingComplete: false }).where(eq(moverProfiles.id, other));
    // A member without profile-edit authority sees colleague guidance, not an unusable link.
    await page.setExtraHTTPHeaders({ "x-test-user": viewer });
    await page.goto(`${base}/mover/dashboard/fleet?partnerCompany=${company}&role=viewer`);
    await page.getByText("Synthetic visible truck", { exact: true }).waitFor();
    await page.getByText("Ask an owner or administrator with profile editing permission to complete setup.", { exact: true }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Complete company profile" }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Add vehicle", exact: true }).isDisabled(), true);
    await page.setExtraHTTPHeaders({ "x-test-user": owner });
    for (const status of ["pending", "documents_review", "suspended"]) {
      await db.update(moverProfiles).set({ partnerStatus: status }).where(eq(moverProfiles.id, company));
      resourceReads.length = 0;
      await page.goto(`${base}/mover/dashboard/fleet?partnerCompany=${company}`);
      await page.getByRole("button", { name: "Refresh requirements", exact: true }).waitFor();
      await page.getByText(status === "suspended" ? /Access denied. An authorized active membership/ : /The company needs active platform approval/).waitFor();
      if (status === "suspended") {
        assert.deepEqual(resourceReads, []);
        assert.equal(await page.getByText("Synthetic visible truck", { exact: true }).count(), 0);
      } else {
        await page.getByText("Synthetic visible truck", { exact: true }).waitFor();
        assert.equal(await page.getByRole("button", { name: "Add vehicle", exact: true }).isDisabled(), true);
      }
    }
    await db.update(moverProfiles).set({ partnerStatus: "active" }).where(eq(moverProfiles.id, company));
    for (const [language, width, id] of [["en", 1280, company], ["es", 390, other]] as const) {
      await page.setViewportSize({ width, height: 850 });
      await page.goto(`${base}/mover/dashboard/company?language=${language}&partnerCompany=${id}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      const es = language === "es";
      await page.getByRole("heading", { name: es ? "Empresa y equipo" : "Company & team", exact: true }).waitFor();
      await page.getByText(es ? /El perfil cumple los requisitos/ : /Complete these company profile details/).waitFor();
      if (!es) await page.getByText("Company name (1–200 nonblank characters)", { exact: true }).waitFor();
      await page.getByLabel(es ? "Correo electrónico" : "Email address", { exact: true }).fill(`${recipient}@example.test`);
      await selectPlatformOption(page.getByLabel(es ? "Nivel de acceso" : "Access level"), "admin");
      const submitName = es ? "Enviar invitación" : "Send invitation";
      assert.equal(await page.getByRole("button", { name: submitName, exact: true }).isDisabled(), true);
      await page.getByRole("link", { name: es ? "Completar perfil de empresa" : "Complete company profile" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      const name = dialog.locator("input").first();
      await name.fill(" ");
      const save = dialog.getByRole("button", { name: es ? "Guardar" : "Save", exact: true });
      assert.equal(await save.isDisabled(), true);
      await name.fill(es ? "Mover válido" : "Valid Mover");
      await dialog.locator('input[type="number"]').first().fill("-1");
      await save.click();
      await dialog.getByRole("alert").waitFor();
      assert.equal(sendAttempts, es ? 1 : 0, "Profile errors cannot send invitations");
      await dialog.locator('input[type="number"]').first().fill("1");
      await save.click();
      await page.getByRole("heading", { name: es ? "Empresa y equipo" : "Company & team", exact: true }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get("partnerCompany"), id);
      assert.equal(await page.getByLabel(es ? "Correo electrónico" : "Email address", { exact: true }).inputValue(), `${recipient}@example.test`);
      assert.equal((await page.getByLabel(es ? "Nivel de acceso" : "Access level").textContent())?.trim(), es ? "Administrador" : "Administrator");
      await page.getByRole("button", { name: submitName, exact: true }).waitFor();
      assert.equal(sendAttempts, es ? 1 : 0, "Saving never auto-sends");
      await page.getByRole("button", { name: submitName, exact: true }).click();
      await page.getByText(es ? "El envío de correo fue bloqueado." : "Email sending was blocked.", { exact: true }).waitFor();
      await page.getByRole("heading", { name: es ? "Invitaciones pendientes" : "Pending invitations", exact: true }).waitFor();
      await page.getByText(`${recipient}@example.test`, { exact: true }).waitFor();
      assert.equal(await page.locator("body").evaluate(node => node.scrollWidth <= window.innerWidth), true);
      const members = await db.select(partnerMembershipAccountColumns).from(partnerCompanyMemberships).where(eq(partnerCompanyMemberships.companyId, id));
      assert.ok(members.some(m => m.invitedEmail === `${recipient}@example.test` && m.status === "invited" && !m.userId));
      const link = await page.getByLabel(es ? "Enlace de invitación" : "Invitation link").inputValue();
      const accepted = await page.request.post(`${base}/api/partner/company/invitations/${new URL(link).pathname.split("/").pop()}/accept`, {
        headers: { "x-test-user": recipient }, data: {},
      });
      assert.equal(accepted.status(), 200);
      assert.equal((await accepted.json()).membership.status, "active");
      assert.equal(await page.getByRole("button", { name: es ? "Enviar invitación" : "Send invitation", exact: true }).isDisabled(), true, "Form requires explicit new details");
    }
    assert.equal(sendAttempts, 2);
    // Returning through another company must not restore a retained invitation.
    await db.update(moverProfiles).set({ onboardingComplete: false }).where(eq(moverProfiles.id, company));
    await page.goto(`${base}/mover/dashboard/company?partnerCompany=${company}`);
    await page.getByLabel("Email address", { exact: true }).fill("unsent@example.test");
    await page.getByRole("link", { name: "Complete company profile" }).click();
    await page.getByRole("dialog").waitFor();
    await page.evaluate(id => {
      window.history.pushState(null, "", `/mover/dashboard/company?partnerCompany=${id}`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, other);
    await page.getByRole("heading", { name: "Company & team", exact: true }).waitFor();
    assert.equal(await page.getByLabel("Email address", { exact: true }).inputValue(), "");
    await page.setExtraHTTPHeaders({ "x-test-user": recipient });
    await page.goto(`${base}/mover/dashboard/company?partnerCompany=${company}&role=admin`);
    await page.getByLabel("Email address", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Email address", { exact: true }).count(), 1,
      "an accepted administrator retains team-management access, independently of operational function");
    // Management authority does not waive setup without administrative activation.
    assert.equal(await page.getByRole("button", { name: "Send invitation", exact: true }).isDisabled(), true);
    await page.setExtraHTTPHeaders({ "x-test-user": viewer });
    await page.goto(`${base}/mover/dashboard/company?partnerCompany=${company}&role=viewer`);
    await page.getByText("Only an active owner or administrator can invite or manage access. Ask an administrator for help.", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Email address", { exact: true }).count(), 0);
    assert.equal(sendAttempts, 2, "Admin review and denied viewer access never send invitations");
    await page.setExtraHTTPHeaders({ "x-test-user": owner });
    for (const [language, width] of [["en", 1280], ["es", 390]] as const) {
      const es = language === "es";
      await page.setViewportSize({ width, height: 850 });
      await db.update(moverProfiles).set({ partnerStatus: "pending", onboardingComplete: true }).where(eq(moverProfiles.id, other));
      await page.goto(`${base}/mover/dashboard/company?partnerCompany=${other}&language=${language}`);
      await page.getByText(es
        ? "La empresa necesita aprobación activa de la plataforma. Guardar el perfil no aprueba la empresa."
        : "The company needs active platform approval. Saving the profile does not approve the company.", { exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: es ? "Enviar invitación" : "Send invitation", exact: true }).isDisabled(), true);
      const forged = await page.request.patch(`${base}/api/partner/company`, {
        headers: { "X-Partner-Company": company }, data: { expectedCompanyId: company, onboardingComplete: true },
      });
      assert.equal(forged.status(), 400);
      await db.update(moverProfiles).set({ partnerStatus: "suspended" }).where(eq(moverProfiles.id, other));
      await page.reload();
      await page.getByText(es ? "No se pudo cargar el equipo." : "Could not load the team.", { exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: es ? "Enviar invitación" : "Send invitation", exact: true }).isDisabled(), true);
      await db.update(moverProfiles).set({ partnerStatus: "active" }).where(eq(moverProfiles.id, other));
      await page.reload();
      await selectPlatformOption(page.getByLabel(es ? "Nivel de acceso" : "Access level"), "operative");
      await page.getByText(es ? "Configuración de personal operativo requerida" : "Operational personnel setup required", { exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: es ? "Enviar invitación" : "Send invitation", exact: true }).isDisabled(), true);
    }
    // Real administrative command on an Active, valid but unconfirmed profile.
    // The company page/fleet notice must recognize the stored exception after
    // reload, without an owner resaving the profile.
    await db.update(moverProfiles).set({ onboardingComplete: false }).where(eq(moverProfiles.id, other));
    await db.execute(sql.raw(await readFile("migrations/0069_mover_lifecycle.sql", "utf8")));
    await page.setExtraHTTPHeaders({ "x-test-user": owner });
    await page.goto(`${base}/mover/dashboard/fleet?partnerCompany=${other}&language=en`);
    await page.getByText(/The profile meets the requirements/).waitFor();
    assert.equal(await page.getByRole("button", { name: "Add vehicle", exact: true }).isDisabled(), true);
    const lifecycleUrl = `${base}/api/admin/operations/partners/${other}/lifecycle`;
    const initialActivation = await page.request.get(lifecycleUrl, { headers: { "x-test-user": administrator } });
    assert.equal(initialActivation.status(), 200);
    const initialState = await initialActivation.json();
    assert.equal(initialState.activation.enabled, true);
    assert.equal(initialState.activation.bypassed, false);
    assert.equal(initialState.capabilities.canActivate, true);
    const confirmation = await page.request.post(lifecycleUrl, {
      headers: { "x-test-user": administrator },
      data: { action: "activate", bypassRequirements: true, reason: "Browser fixture administrative confirmation",
        expectedUpdatedAt: initialState.activation.updatedAt, expectedVersion: initialState.history.version },
    });
    assert.equal(confirmation.status(), 200, await confirmation.text());
    await page.reload();
    await page.waitForFunction(() => Array.from(document.querySelectorAll("button")).some(button => button.textContent?.trim() === "Add vehicle" && !button.disabled));
    assert.equal(await page.getByText(/The profile meets the requirements/).count(), 0);
    for (const [language, width] of [["en", 1280], ["es", 390]] as const) {
      await page.setViewportSize({ width, height: 850 });
      for (const route of ["fleet", "drivers", "calendar", "company"]) {
        await page.goto(`${base}/mover/dashboard/${route}?partnerCompany=${other}&language=${language}`);
        await page.getByText(route === "fleet" ? "Synthetic visible truck" : route === "drivers" ? "Synthetic visible person"
          : route === "calendar" ? (language === "es" ? "Calendario operativo" : "Operations calendar")
          : (language === "es" ? "Empresa y equipo" : "Company & team"), { exact: true }).first().waitFor();
        await page.getByRole("button", { name: /Refresh requirements|Actualizar requisitos/ }).waitFor({ state: "hidden" });
        assert.equal(await page.getByRole("button", { name: /Refresh requirements|Actualizar requisitos/ }).count(), 0);
        assert.equal(await page.getByText(/Tools enabled by administration|Herramientas habilitadas por administración/).count(), 0);
        assert.equal(await page.getByRole("link", { name: /Complete company profile|Completar perfil de empresa/ }).count(), 0);
        assert.equal(await page.locator("body").evaluate(node => node.scrollWidth <= window.innerWidth), true);
      }
    }
    await page.goto(`${base}/mover/dashboard/fleet?partnerCompany=${other}&language=en`);
    const persisted = await page.request.get(lifecycleUrl, { headers: { "x-test-user": administrator } });
    assert.equal((await persisted.json()).activation.bypassed, true);
    assert.equal((await db.select().from(moverProfiles).where(eq(moverProfiles.id, other)))[0].onboardingComplete, false);
    resourceUnavailable = true;
    await page.reload();
    await page.getByRole("alert").filter({ hasText: "technical or database" }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    mock.restoreAll();
    await rm(directory, { recursive: true, force: true });
    await pool.end();
  }
});
