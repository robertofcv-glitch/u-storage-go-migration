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
import { authIdentities, companies, companyMemberships, moverProfiles, partnerCompanyMemberships, users } from "@shared/schema";

test("owner completes missing and stale profiles, explicitly retries admin invitation, and keeps company scope in both languages", { timeout: 240_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.APP_URL = "https://company.example.test";
  await db.execute(sql.raw(await readFile("migrations/admin_deletion_operations.sql", "utf8")));
  const owner = randomUUID(), recipient = randomUUID();
  const company = randomUUID(), other = randomUUID();
  for (const id of [owner, recipient]) {
    await db.insert(users).values({ id, email: `${id}@example.test`, isActive: true });
    await db.insert(authIdentities).values({ userId: id, subject: `fixture-${id}`, initialVerifiedEmail: `${id}@example.test` });
  }
  for (const id of [company, other]) {
    await db.insert(moverProfiles).values({ id, userId: owner, companyName: id === company ? "" : "Stale valid Mover", partnerStatus: "active", onboardingComplete: false });
    await db.insert(companies).values({ id, name: "Synthetic Mover", classification: "partner", moverProfileId: id, ownerUserId: owner });
    const row = { id: randomUUID(), companyId: id, userId: owner, role: "owner", status: "active" };
    await db.insert(companyMemberships).values(row);
    await db.insert(partnerCompanyMemberships).values(row);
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
  app.use("/api", registerCompanyRouter());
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
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl, `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script>window.setupTestCompany=${JSON.stringify(company)}</script><script type="module" src="/@fs/${path.resolve("client/src/pages/mover/MoverSetup.browser.fixture.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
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
    await page.getByText("Only an active owner can invite or manage access. Ask the owner for help.", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Email address", { exact: true }).count(), 0);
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
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    mock.restoreAll();
    await rm(directory, { recursive: true, force: true });
    await pool.end();
  }
});
