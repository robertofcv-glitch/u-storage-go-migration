import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { DEFAULT_CONTESTS, type ContestView, type Participant } from "@shared/contest";
import { calculateContest } from "./services/contestCalculation";
import { composeContestMessages } from "./services/contestEmail";
import { projectContest } from "./services/contestStore";
import type { ContestEmailPreview } from "@shared/contest";
import { composeGenericContestMessages } from "./services/contestGenericPresentation";
import { getContestBranches, normalizeContestBranchName } from "@shared/contestBranches";

test("commercial overview contest: live-only photos, preview-before-send, Spanish/mobile and contestant privacy", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "contest-browser-"));
  const app = express(), server = createServer(app);
  const entry = path.resolve("server/testSupport/quoteWorkspaceBrowser.tsx");
  const vite = await (await import("vite")).createServer({
    configFile: false, cacheDir: path.join(directory, "cache"), publicDir: path.resolve("client/public"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } }, optimizeDeps: { entries: [entry] },
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") },
      { find: "@", replacement: path.resolve("client/src") }, { find: "@shared", replacement: path.resolve("shared") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get(/^\/admin\/dashboard(?:\/.*)?$/, async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${entry}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"], headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } }); page.setDefaultTimeout(20000);
  let admin = true, photo: any = null, previewed = false, sends = 0, tests = 0;
  let identityDelay = 0, identityReads = 0, contestReads = 0;
  let currentPreview: ContestEmailPreview | null = null;
  let failTest = false;
  let failPhotoDelete = false, photoDeletes = 0;
  let failRosterSave = false, failBranchSave = false;
  const genericRecipient = { id: "generic:logistics", userId: "logistics", name: "Equipo Logistics", email: "ops@u-storagelogistics.com" };
  const errors: string[] = [], requests: string[] = [];
  const participants: Participant[] = ["branch", "other", "third", "fourth", "agent"].map(id => ({
    id, userId: id, contestId: id === "agent" ? "call_center" : "branches", email: `${id}@staff.test`,
    name: ({ branch: "Roma", other: "Condesa", third: "Polanco", fourth: "Narvarte", agent: "Agente de ejemplo" } as Record<string, string>)[id],
    teamKey: ({ branch: "branch-1", other: "branch-5", third: "branch-14", fourth: "branch-2", agent: "agent" } as Record<string, string>)[id],
    teamName: ({ branch: "Roma", other: "Condesa", third: "Polanco", fourth: "Narvarte", agent: "Call center" } as Record<string, string>)[id],
    kind: "competitor", matchStatus: "matched",
  }));
  const report = calculateContest({ contests: DEFAULT_CONTESTS, participants, overrides: [],
    leads: participants.flatMap((person, index) => Array.from({ length: [3, 7, 5, 4, 3][index] }, (_, i) => ({
      id: `${person.id}-${i}`, reference: person.id === "branch" && i === 0 ? "RK-TEST" : `RK-FIXTURE-${index}-${i}`,
      generatorId: person.id, generatorName: person.name, submittedAt: "2026-11-25T18:00:00Z",
      programmedAt: i > 0 ? "2026-11-26T18:00:00Z" : null, stage: i > 0 ? "confirmed" : "sent",
      inventory: true, email: `${person.id}-${i}@private-customer.example.test`, phone: null,
    }))),
    asOf: "2026-11-30T20:00:00Z", capturedAt: "2026-11-30T20:00:00Z" });
  let displayReport = report;
  const liveRoster: Participant[] = [...structuredClone(participants), {
    id: "pending-person", userId: "pending-person", contestId: "branches", email: "personal@staff.test",
    name: "Cuenta pendiente", teamKey: "pending:pending-person", teamName: "Personal (por confirmar)",
    kind: "competitor", matchStatus: "pending_branch",
  }];
  liveRoster.push({ id: "san-member", userId: "san-staff", contestId: "branches", email: "sanantonio@u-storage.com.mx",
    name: "San Antonio", teamKey: "branch-7", teamName: "Periférico San Antonio", kind: "competitor", matchStatus: "matched" },
    { id: "dual-first", userId: "dual-staff", contestId: "branches", email: "dual@staff.test", name: "Cuenta doble",
      teamKey: "branch-1", teamName: "Roma", kind: "competitor", matchStatus: "manual", multipleConfirmedBy: "branch: Synthetic approval" },
    { id: "dual-second", userId: "dual-staff", contestId: "branches", email: "dual@staff.test", name: "Cuenta doble",
      teamKey: "branch-2", teamName: "Narvarte", kind: "competitor", matchStatus: "manual", multipleConfirmedBy: "branch: Synthetic approval" });
  const branchCatalog = getContestBranches(undefined, liveRoster);
  report.contests[0].settings.ownerId = "branch";
  report.contests[0].settings.branchCatalog = branchCatalog;
  let unassigned = [{ userId: "new-staff", name: "Cuenta nueva", email: "new@staff.test" }];
  const rosterWrites: Array<{ method: string; id: string; body: any }> = [];
  await page.route("**/*", async route => {
    const url = new URL(route.request().url()), p = url.pathname, method = route.request().method();
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: admin ? "admin-session" : "staff-session" } });
    if (!p.startsWith("/api/")) return url.origin === base ? route.continue() : route.abort();
    if (p === "/api/impersonate/current") {
      identityReads++;
      if (identityDelay) await new Promise(resolve => setTimeout(resolve, identityDelay));
      return route.fulfill({ json: { user: { id: "branch", fullName: "Synthetic branch",
      roles: [{ role: admin ? "super_admin" : "commercial" }], platformRoles: [admin ? "super_admin" : "commercial"],
      activePlatformRole: admin ? "super_admin" : "commercial",
      effectivePermissions: admin ? ["*"] : ["module:quotes", "section:sales:overview"] } } });
    }
    if (p === "/api/admin/contests") {
      contestReads++;
      assert.equal(url.search, "", "main ranking never requests a historical as-of or selected photo");
      const view: ContestView = { schemaReady: true, initialized: true, canManage: admin, canInitialize: false, viewerId: "branch",
        report: projectContest({ ...displayReport, participants: liveRoster }, "branch", admin),
        snapshots: admin && photo ? [{ id: photo.id, label: photo.label, cutAt: photo.cutAt, capturedAt: photo.capturedAt, isFinal: false }] : [],
        selectedSnapshotId: null, unmatched: admin ? [{ ...liveRoster[0], id: "unmatched-person", userId: null,
          email: "unmatched@staff.test", name: "Sin registro", matchStatus: "unmatched" }] : [],
        unassigned: admin ? unassigned : [] };
      return route.fulfill({ json: view });
    }
    if (p.startsWith("/api/admin/contests/participants") && ["PUT", "POST"].includes(method)) {
      const body = route.request().postDataJSON();
      if (failRosterSave) return route.fulfill({ status: 503, json: { message: "No se pudo guardar la asignación sintética." } });
      const id = method === "PUT" ? decodeURIComponent(p.split("/").at(-1)!) : body.userId;
      rosterWrites.push({ method, id, body });
      if (method === "PUT") Object.assign(liveRoster.find(person => person.id === id)!, body, { matchStatus: "manual" });
      else {
        const account = unassigned.find(person => person.userId === body.userId) ?? liveRoster.find(person => person.userId === body.userId)!;
        liveRoster.push({ id, name: account.name, ...body, matchStatus: "manual" });
        unassigned = unassigned.filter(person => person.userId !== body.userId);
      }
      return route.fulfill({ json: { success: true } });
    }
    if (p === "/api/admin/contests/branches" && method === "POST") {
      if (failBranchSave) return route.fulfill({ status: 503, json: { message: "No se pudo crear la sucursal sintética." } });
      const { name } = route.request().postDataJSON();
      const existingBranch = branchCatalog.find(branch => normalizeContestBranchName(branch.name) === normalizeContestBranchName(name));
      if (existingBranch) return route.fulfill({ status: 409, json: { message: "La sucursal ya existe.", existingBranch } });
      const branch = { key: `challenge-synthetic-${branchCatalog.length}`, name: name.trim().replace(/\s+/g, " ") };
      branchCatalog.push(branch);
      return route.fulfill({ json: { branch } });
    }
    if (p === "/api/admin/contests/snapshots" && method === "POST") {
      const body = route.request().postDataJSON(); assert.deepEqual(Object.keys(body), ["id"]);
      photo = { id: body.id, label: "Foto 30 nov, 2:00 pm", cutAt: report.asOf, capturedAt: report.capturedAt, isFinal: false, data: report };
      requests.push("photo"); return route.fulfill({ json: { id: photo.id } });
    }
    if (p === `/api/admin/contests/snapshots/${photo?.id}`) {
      if (method === "DELETE") {
        if (failPhotoDelete) return route.fulfill({ status: 503, json: { message: "No se pudo eliminar la foto de prueba." } });
        photoDeletes++;
        photo = null;
        return route.fulfill({ json: { success: true } });
      }
      return route.fulfill({ json: photo });
    }
    if (p === "/api/admin/contests/emails/recipients") return route.fulfill({ json: { recipients: [genericRecipient], warnings: [] } });
    if (p === "/api/admin/contests/emails/preview") {
      const body = route.request().postDataJSON(); assert.equal(body.snapshotId, photo.id);
      previewed = true; requests.push("preview");
      const messages = composeContestMessages(report, body.contestId, body.participantIds, body.cc, { subject: body.subject, intro: body.intro });
      if (body.genericRecipientIds === "all" || body.genericRecipientIds?.includes(genericRecipient.id))
        messages.push(...composeGenericContestMessages(report, [genericRecipient], { subject: body.subject, intro: body.intro }));
      currentPreview = { previewToken: "12345678-1234-4234-8234-123456789abc", expiresAt: "2090-01-01T00:00:00Z",
        messages, readiness: { ready: true, reason: "" }, testApproved: false,
        testDefaultEmail: "contest-admin@staff.test", subject: messages[0].subject, intro: body.intro || "",
        contentRevision: "a".repeat(64) };
      return route.fulfill({ json: currentPreview });
    }
    if (p === "/api/admin/contests/emails/test") {
      const body = route.request().postDataJSON();
      assert.equal(body.previewToken, currentPreview!.previewToken);
      tests++; currentPreview!.testApproved = !failTest;
      return route.fulfill({ json: { testApproved: !failTest, results: [{ email: "contest-admin@staff.test",
        status: failTest ? "failed" : "accepted", supportReference: failTest ? "00000000-0000-4000-8000-000000000786" : undefined,
        reason: failTest ? "Bloqueado antes de enviar. La atención humana registrada bloquea la automatización." : "Aceptado por Gmail; revisa tu bandeja." }] } });
    }
    if (p === "/api/admin/contests/emails/send") {
      const body = route.request().postDataJSON();
      assert.equal(previewed && currentPreview!.testApproved, true); assert.equal(body.confirm, true);
      assert.equal(body.contentRevision, currentPreview!.contentRevision);
      sends++; requests.push("send"); return route.fulfill({ json: { results: [{ recipientId: "branch", status: "accepted" }] } });
    }
    if (p === "/api/admin/assisted-quotes/create-access") return route.fulfill({ json: { canCreate: true } });
    return route.fulfill({ json: {} });
  });
  page.on("pageerror", e => errors.push(e.message));
  page.on("dialog", d => d.accept());
  try {
    await page.goto(`${base}/admin/dashboard/commercial-overview?tab=reto&lang=es`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByRole("heading", { name: "Reto de Cierre de Año", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Tomar foto", exact: true }).count(), 0, "even superadmin gets a clean leaderboard");
    assert.equal(await page.getByText("Administrar el reto", { exact: true }).count(), 0);
    assert.equal(await page.getByText("Personas y equipos", { exact: true }).count(), 0);
    assert.equal(await page.getByText("Preparar comunicación", { exact: true }).count(), 0);
    await mkdir("generated-artifacts", { recursive: true });
    const standingsBox = (await page.getByRole("region", { name: "Reconocimiento de posiciones" }).boundingBox())!;
    await page.screenshot({ path: "generated-artifacts/contest-desktop.png", fullPage: true,
      clip: { x: 0, y: 0, width: 1440, height: Math.ceil(standingsBox.y + standingsBox.height + 15) } });
    await page.getByRole("button", { name: "Individual", exact: true }).click();
    await page.getByRole("heading", { name: "Top referidores", exact: true }).waitFor();
    await page.screenshot({ path: "generated-artifacts/contest-individual.png" });
    await page.getByRole("button", { name: "Sucursales", exact: true }).click();
    await page.getByRole("button", { name: "Encontrar mi posición", exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.tagName === "LI" && document.activeElement?.textContent?.includes("Roma"));
    assert.equal(await page.locator('input[type="datetime-local"]').count(), 0);
    await page.getByRole("tab", { name: "Configuración del reto", exact: true }).click();
    await page.getByRole("button", { name: "Tomar foto", exact: true }).waitFor();
    assert.match(page.url(), /tab=reto-configuracion/);
    assert.equal(await page.getByLabel("Podio de tres posiciones").count(), 0, "configuration does not repeat the leaderboard");
    const minimumLeads = page.getByLabel("Mínimo de leads", { exact: true }).first();
    await minimumLeads.fill("7");
    await minimumLeads.evaluate(element => { (window as any).configurationDraftInput = element; });
    const readsBeforeRefresh = contestReads;
    const identityReadsBefore = identityReads;
    identityDelay = 1200;
    await page.evaluate(() => { void (window as any).fixtureRefreshIdentity(); });
    await page.waitForFunction(() => document.querySelector('input[type="number"]') !== null);
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.ok(identityReads > identityReadsBefore, "a genuine identity recheck started");
    assert.equal(await page.getByRole("tab", { name: "Configuración del reto", exact: true }).count(), 1);
    assert.equal(await minimumLeads.inputValue(), "7", "draft stays visible during permission polling");
    const refreshedIdentity = page.waitForResponse(response => response.url().endsWith("/api/impersonate/current"));
    await refreshedIdentity;
    identityDelay = 0;
    assert.equal(await minimumLeads.evaluate(element => element === (window as any).configurationDraftInput), true,
      "a successful background check must not remount the configuration");
    assert.equal(await minimumLeads.inputValue(), "7");
    assert.equal(contestReads, readsBeforeRefresh, "routine identity checks must not reload contest data");
    await minimumLeads.fill("5");
    await page.getByRole("button", { name: "Tomar foto y enviar al equipo", exact: true }).click();
    await page.locator("iframe[title^='Vista previa']").first().waitFor();
    await page.getByRole("region", { name: "Destinatarios genéricos del equipo" }).getByText("Equipo Logistics", { exact: false }).waitFor();
    assert.match(await page.getByLabel("Mensaje para el equipo", { exact: true }).inputValue(), /qué sucursales van a la cabeza/);
    assert.equal(sends, 0, "taking a photo and previewing never auto-sends");
    assert.deepEqual(requests.slice(0, 2), ["photo", "preview"]);
    assert.equal(await page.getByRole("button", { name: "Enviar al equipo", exact: true }).isDisabled(), true);
    const previewFrame = page.frameLocator("iframe[title^='Vista previa']").first();
    await previewFrame.getByRole("heading", { name: /Así vamos al/ }).waitFor();
    const emailPage = await browser.newPage({ viewport: { width: 640, height: 1100 } });
    await emailPage.setContent(currentPreview!.messages[0].html, { waitUntil: "load" });
    await emailPage.screenshot({ path: "generated-artifacts/contest-email-preview.png", fullPage: true });
    await emailPage.close();
    await page.getByRole("button", { name: "Teléfono", exact: true }).click();
    assert.equal(await page.locator("iframe").first().evaluate(el => el.getBoundingClientRect().width <= 375), true);
    const genericPage = await browser.newPage({ viewport: { width: 640, height: 1100 } });
    await genericPage.setContent(currentPreview!.messages.find(message => message.recipientId === genericRecipient.id)!.html);
    await genericPage.screenshot({ path: "generated-artifacts/contest-generic-email-preview.png", fullPage: true });
    await genericPage.close();
    failTest = true;
    await page.getByRole("button", { name: "Enviar prueba", exact: true }).click();
    await page.getByText(/Bloqueado antes de enviar.*Referencia de soporte: 00000000-0000-4000-8000-000000000786/).waitFor();
    assert.equal(await page.getByRole("button", { name: "Enviar al equipo", exact: true }).isDisabled(), true);
    failTest = false;
    await page.getByRole("button", { name: "Enviar prueba", exact: true }).click();
    await page.getByRole("button", { name: "Enviar al equipo", exact: true }).waitFor();
    await page.waitForFunction(() => ![...document.querySelectorAll("button")].find(b => b.textContent === "Enviar al equipo")?.disabled);
    assert.equal(tests, 2);
    await page.getByLabel("Mensaje para el equipo", { exact: true }).fill("Hoy seguimos avanzando juntos.\nGracias por el esfuerzo de esta semana.");
    assert.equal(await page.getByRole("button", { name: "Enviar al equipo", exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: "Generar vista previa", exact: true }).click();
    await page.frameLocator("iframe[title^='Vista previa']").first().getByText("Hoy seguimos avanzando juntos.", { exact: false }).waitFor();
    assert.match(currentPreview!.messages[0].text, /Gracias por el esfuerzo de esta semana/);
    assert.match(currentPreview!.messages.find(message => message.recipientId === genericRecipient.id)!.text,
      /Gracias por el esfuerzo de esta semana/);
    await page.getByRole("button", { name: "Enviar prueba", exact: true }).click();
    await page.waitForFunction(() => ![...document.querySelectorAll("button")].find(b => b.textContent === "Enviar al equipo")?.disabled);
    await page.getByRole("button", { name: "Enviar al equipo", exact: true }).click();
    assert.equal(sends, 0, "opening confirmation cannot send");
    await page.getByRole("dialog").getByText(/5 correos/).waitFor();
    await page.getByRole("dialog").getByText("Equipo Logistics · Resumen general · ops@u-storagelogistics.com", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Confirmar y enviar", exact: true }).click();
    await page.getByText(/branch@staff.test: accepted/).waitFor();
    assert.equal(sends, 1);
    await minimumLeads.fill("7");
    const pendingAccounts = page.getByRole("region", { name: "Cuentas sin asignar", exact: true });
    const assignedAccounts = page.getByRole("region", { name: "Cuentas asignadas", exact: true });
    await pendingAccounts.getByText("Cuenta pendiente", { exact: true }).waitFor();
    assert.equal(await assignedAccounts.getByText("Cuenta pendiente", { exact: true }).count(), 0);
    await pendingAccounts.locator("li").filter({ hasText: "personal@staff.test" }).getByRole("button", { name: "Asignar cuenta", exact: true }).click();
    assert.equal(await page.getByText("Equipo (clave)", { exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Asignar cuenta", exact: true }).last().isDisabled(), true,
      "a real branch destination is required");
    await page.getByRole("combobox", { name: "Sucursal destino", exact: true }).click();
    await page.getByRole("option", { name: "Roma", exact: true }).click();
    await page.getByRole("button", { name: "Asignar cuenta", exact: true }).last().click();
    await assignedAccounts.getByText("Cuenta pendiente", { exact: true }).waitFor();
    assert.equal(await pendingAccounts.getByText("Cuenta pendiente", { exact: true }).count(), 0);
    assert.equal(rosterWrites.at(-1)!.method, "PUT", "pending roster entries are assigned in place, not duplicated");
    assert.equal(rosterWrites.at(-1)!.body.teamKey, "branch-1");
    await assignedAccounts.locator("li").filter({ hasText: "personal@staff.test" }).getByRole("button").click();
    await page.getByRole("combobox", { name: "Sucursal destino", exact: true }).click();
    await page.getByRole("option", { name: "Narvarte", exact: true }).click();
    await page.getByRole("button", { name: "Mover cuenta", exact: true }).click();
    await assignedAccounts.locator("li").filter({ hasText: "personal@staff.test" }).getByText("Narvarte", { exact: false }).waitFor();
    assert.equal(rosterWrites.at(-1)!.id, "pending-person");
    assert.equal(rosterWrites.at(-1)!.body.teamKey, "branch-2");
    assert.equal(liveRoster.filter(person => person.userId === "pending-person").length, 1);
    await pendingAccounts.locator("li").filter({ hasText: "new@staff.test" }).getByRole("button", { name: "Asignar cuenta", exact: true }).click();
    await page.getByRole("combobox", { name: "Sucursal destino", exact: true }).click();
    await page.getByRole("option", { name: "Tlalpan 949", exact: true }).click();
    await page.getByRole("button", { name: "Asignar cuenta", exact: true }).last().click();
    await assignedAccounts.getByText("Cuenta nueva", { exact: true }).waitFor();
    assert.equal(rosterWrites.at(-1)!.method, "POST");
    assert.equal(rosterWrites.at(-1)!.body.teamKey, "branch-3");
    assert.equal(await minimumLeads.inputValue(), "7", "saving roster changes must not reset unrelated settings drafts");
    assert.equal(await page.getByRole("region", { name: "Editor de asignación", exact: true }).count(), 0,
      "a saved assignment closes the editor instead of leaving a blank account");
    const editor = page.getByRole("region", { name: "Editor de asignación", exact: true });
    const chooseDestination = async (name: string) => {
      await page.getByRole("combobox", { name: "Sucursal destino", exact: true }).click();
      await page.getByRole("option", { name, exact: true }).click();
    };
    await assignedAccounts.locator("li").filter({ hasText: "sanantonio@" }).getByRole("button").click();
    assert.equal(await page.getByRole("combobox", { name: "Sucursal destino", exact: true }).isEnabled(), true);
    assert.equal(await editor.getByRole("button", { name: "Sin cambios", exact: true }).isDisabled(), true);
    await chooseDestination("Condesa");
    await editor.getByText("Origen de esta asignación", { exact: false }).waitFor();
    failRosterSave = true;
    await editor.getByRole("button", { name: "Mover cuenta", exact: true }).click();
    await page.getByText("No se pudo guardar la asignación sintética.", { exact: true }).waitFor();
    assert.equal(await editor.isVisible(), true, "failed transfer keeps exact selected member");
    assert.equal(await page.getByRole("combobox", { name: "Sucursal destino", exact: true }).innerText(), "Condesa");
    failRosterSave = false;
    await editor.getByRole("button", { name: "Mover cuenta", exact: true }).click();
    await editor.waitFor({ state: "hidden" });
    assert.equal(rosterWrites.at(-1)!.id, "san-member");
    assert.equal(rosterWrites.at(-1)!.method, "PUT");
    assert.equal(rosterWrites.at(-1)!.body.confirmMultiple, undefined);
    assert.equal(liveRoster.filter(person => person.userId === "san-staff").length, 1);
    await assignedAccounts.locator("li").filter({ hasText: "dual@staff.test" }).filter({ hasText: "Narvarte" }).getByRole("button").click();
    await chooseDestination("Viaducto");
    await editor.getByRole("button", { name: "Mover cuenta", exact: true }).click();
    await editor.waitFor({ state: "hidden" });
    assert.equal(rosterWrites.at(-1)!.id, "dual-second", "selected second membership, not first account match");
    assert.equal(liveRoster.find(person => person.id === "dual-first")!.teamKey, "branch-1");
    assert.equal(liveRoster.filter(person => person.userId === "dual-staff").length, 2);
    await assignedAccounts.locator("li").filter({ hasText: "sanantonio@" }).getByRole("button").click();
    const createName = page.getByRole("textbox", { name: "Crear sucursal", exact: true });
    await createName.fill("Equipo Vacío");
    failBranchSave = true;
    await page.getByRole("button", { name: "Crear sucursal", exact: true }).click();
    await page.getByText("No se pudo crear la sucursal sintética.", { exact: true }).waitFor();
    assert.equal(await createName.inputValue(), "Equipo Vacío");
    failBranchSave = false;
    await page.getByRole("button", { name: "Crear sucursal", exact: true }).click();
    await page.getByText(/Sucursal “Equipo Vacío” creada/).waitFor();
    assert.match(await editor.innerText(), /San Antonio/);
    assert.equal(await minimumLeads.inputValue(), "7", "creation retains unrelated draft");
    assert.match(await page.getByRole("combobox", { name: "Sucursal destino", exact: true }).innerText(), /Equipo Vacío/);
    assert.equal(liveRoster.some(person => person.teamName === "Equipo Vacío"), false, "creation never invents staff");
    await createName.fill(" equipo   vacio ");
    await page.getByRole("button", { name: "Crear sucursal", exact: true }).click();
    await page.getByText(/Ese nombre ya existe.*Equipo Vacío/).waitFor();
    assert.equal(branchCatalog.filter(branch => normalizeContestBranchName(branch.name) === "equipo vacio").length, 1);
    const secondSection = editor.locator("details");
    await secondSection.locator("summary").click();
    await page.getByRole("combobox", { name: "Segunda sucursal", exact: true }).click();
    await page.getByRole("option", { name: "Revolución", exact: true }).click();
    await page.getByRole("textbox", { name: "Motivo obligatorio", exact: true }).fill("Aprobación sintética de prueba");
    await secondSection.getByRole("checkbox").check();
    await secondSection.getByRole("button", { name: "Agregar segunda sucursal", exact: true }).click();
    await editor.waitFor({ state: "hidden" });
    assert.equal(rosterWrites.at(-1)!.method, "POST");
    assert.equal(rosterWrites.at(-1)!.body.confirmMultiple, true);
    assert.equal(liveRoster.filter(person => person.userId === "san-staff").length, 2);
    assert.equal(sends, 1, "branch commands never trigger email");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Crear sucursal", exact: true }).waitFor();
    await assignedAccounts.locator("li").filter({ hasText: "sanantonio@" }).filter({ hasText: "Condesa" }).getByRole("button").click();
    await chooseDestination("Equipo Vacío");
    assert.equal(branchCatalog.some(branch => branch.name === "Equipo Vacío"), true, "empty catalog branch survives reload");
    await page.getByRole("listbox").waitFor({ state: "hidden" });
    await page.waitForTimeout(350); // Let the platform selector's exit animation finish before evidence capture.
    await editor.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "generated-artifacts/contest-branches-desktop.png", animations: "disabled" });
    await page.setViewportSize({ width: 390, height: 844 });
    await editor.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1);
    await page.screenshot({ path: "generated-artifacts/contest-branches-mobile.png" });
    await page.setViewportSize({ width: 1440, height: 1100 });
    await editor.getByRole("button", { name: "Cerrar editor", exact: true }).click();
    await minimumLeads.fill("5");
    await assignedAccounts.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "generated-artifacts/contest-roster-desktop.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1);
    await assignedAccounts.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "generated-artifacts/contest-roster-mobile.png" });
    await page.setViewportSize({ width: 1440, height: 1100 });
    const history = page.locator("details").filter({ has: page.getByText("Fotos del ranking", { exact: true }) });
    if (await history.count() && !await history.evaluate(element => (element as HTMLDetailsElement).open)) await history.locator("summary").click();
    await page.getByRole("button", { name: "Abrir", exact: true }).click();
    const savedPhoto = page.getByRole("region", { name: "Foto guardada del ranking", exact: true });
    await savedPhoto.waitFor();
    await savedPhoto.getByLabel("Cómo se cuentan los puntos").waitFor();
    assert.match(await savedPhoto.locator("[data-contest-totals]").first().innerText(), /7 leads válidos · 6 mudanzas que suman · 6 puntos/);
    assert.equal(await savedPhoto.locator('[data-medal="1"]').count(), 1);
    await savedPhoto.getByRole("button", { name: "Individual", exact: true }).click();
    await savedPhoto.getByRole("heading", { name: "Top referidores", exact: true }).waitFor();
    await savedPhoto.getByRole("button", { name: "Sucursales", exact: true }).click();
    await page.screenshot({ path: "generated-artifacts/contest-configuration-desktop.png" });
    await history.getByRole("button", { name: "Eliminar", exact: true }).click();
    const deleteDialog = page.getByRole("dialog", { name: "Eliminar foto del ranking", exact: true });
    await deleteDialog.waitFor();
    await deleteDialog.getByRole("button", { name: "Cancelar", exact: true }).click();
    assert.equal(photoDeletes, 0, "opening or cancelling deletion cannot remove a snapshot");
    await history.getByRole("button", { name: "Eliminar", exact: true }).click();
    failPhotoDelete = true;
    await deleteDialog.getByRole("button", { name: "Eliminar foto", exact: true }).click();
    await deleteDialog.getByRole("alert").waitFor();
    assert.equal(await deleteDialog.isVisible(), true, "deletion failure keeps confirmation available to retry");
    failPhotoDelete = false;
    await deleteDialog.getByRole("button", { name: "Eliminar foto", exact: true }).click();
    await deleteDialog.waitFor({ state: "hidden" });
    await history.getByText("Aún no hay fotos. Toma una cuando quieras guardar el ranking.", { exact: true }).waitFor();
    assert.equal(photoDeletes, 1);
    assert.equal(await savedPhoto.count(), 0);
    assert.equal(await page.locator("iframe[title^='Vista previa']").count(), 0, "deleted snapshot cannot keep an active email preview");
    assert.equal(sends, 1, "deleting a snapshot never dispatches an email");
    await page.getByRole("tab", { name: "Reto de Cierre de Año", exact: true }).click();
    await page.getByText("Ranking en vivo · Actualizado", { exact: false }).waitFor();
    assert.equal(await page.getByRole("region", { name: "Foto guardada del ranking", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Enviar prueba", exact: true }).count(), 0);
    assert.doesNotMatch(await page.locator("body").innerText(), /private-customer@example|5512345678/);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator("[data-contest-metric]").evaluateAll(metrics => metrics.every(metric => {
      const label = metric.children[0].getBoundingClientRect(), value = metric.children[1].getBoundingClientRect();
      return label.right + 2 <= value.left || label.bottom <= value.top;
    })), true, "phone metric labels must not overlap their values");
    const layout = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth, viewport: innerWidth,
      offenders: [...document.querySelectorAll("body *")].filter(e => e.getBoundingClientRect().right > innerWidth + 2)
        .slice(0, 12).map(e => ({ tag: e.tagName, class: e.className, width: e.getBoundingClientRect().width })),
    }));
    assert.equal(layout.width <= layout.viewport + 1, true, JSON.stringify(layout));
    await page.setViewportSize({ width: 390, height: 2400 });
    await page.getByRole("region", { name: "Reconocimiento de posiciones" }).evaluate(element => {
      for (let node: HTMLElement | null = element.parentElement; node; node = node.parentElement)
        node.scrollTo({ top: 0, left: 0, behavior: "instant" });
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    });
    await page.screenshot({ path: "generated-artifacts/contest-mobile.png", animations: "disabled" });
    await page.setViewportSize({ width: 390, height: 844 });
    admin = false;
    await page.goto(`${base}/admin/dashboard/commercial-overview?tab=reto&lang=es`, { timeout: 60000 });
    await page.getByRole("heading", { name: "Reto de Cierre de Año", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Tomar foto", exact: true }).count(), 0);
    assert.equal(await page.getByRole("tab", { name: "Configuración del reto", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Condesa", exact: true }).count(), 0, "peer aggregate has no lead-detail control");
    await page.getByRole("button", { name: "Roma", exact: true }).click();
    await page.getByText("RK-TEST", { exact: true }).waitFor();
    assert.equal((await page.locator("body").innerText()).includes("@private-customer.example.test"), false);
    await page.goto(`${base}/admin/dashboard/commercial-overview?tab=reto-configuracion&lang=es`, { timeout: 60000 });
    assert.equal(await page.getByRole("tab", { name: "Configuración del reto", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Tomar foto", exact: true }).count(), 0);
    assert.equal(await page.getByText("Preparar comunicación", { exact: true }).count(), 0);
    assert.equal(await page.getByText("Personas y equipos", { exact: true }).count(), 0);
    admin = true;
    displayReport = structuredClone(report);
    const branchRows = displayReport.contests[0].rows;
    branchRows[1] = { ...branchRows[1], rank: branchRows[0].rank, points: branchRows[0].points,
      leads: branchRows[0].leads, conversion: branchRows[0].conversion };
    await page.goto(`${base}/admin/dashboard/commercial-overview?tab=reto&lang=es`);
    const ranking = page.getByRole("list", { name: "Clasificación" });
    const rankingRows = ranking.locator("[data-contest-ranking-row]");
    await ranking.waitFor();
    await page.getByLabel("Cómo se cuentan los puntos").getByText("1 punto = 1 mudanza que cumple las reglas del reto", { exact: true }).waitFor();
    const leadingTotals = await rankingRows.first().locator("[data-contest-totals]").innerText();
    assert.match(leadingTotals, /7 leads válidos/);
    assert.match(leadingTotals, /6 mudanzas que suman · 6 puntos/);
    assert.match(await rankingRows.first().innerText(), /Para el premio: 7 de 5 leads · 6 de 5 mudanzas/,
      "show actual totals even above the prize minimums");
    assert.equal(await ranking.locator('[data-contest-ranking-row][data-rank="1"]').count(), 2,
      "co-ranked entrants have separate first-place rows");
    await page.setViewportSize({ width: 1440, height: 1100 });
    const assertOrderedRows = async () => {
      const sizes = await rankingRows.evaluateAll(elements => elements.map(element => ({
        rank: Number(element.getAttribute("data-rank")),
        width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height,
        top: element.getBoundingClientRect().top,
        padding: getComputedStyle(element).padding,
        background: getComputedStyle(element).backgroundColor,
      })));
      assert.deepEqual(sizes.map(row => row.rank), sizes.map(row => row.rank).sort((a, b) => a - b));
      assert.equal(sizes.every((row, i) => !i || row.top > sizes[i - 1].top), true,
        "every participant is in a full-width row below the previous participant");
      const medalRows = sizes.filter(row => row.rank <= 3);
      for (const rank of [1, 2, 3]) {
        const tied = medalRows.filter(row => row.rank === rank);
        if (!tied.length) continue;
        assert.equal(new Set(tied.map(row => row.background)).size, 1, "ties have the same medal color");
        assert.equal(new Set(tied.map(row => row.padding)).size, 1,
          "tied participants use identical row sizing; longer text may wrap on phones");
      }
      assert.equal(await page.getByLabel("Podio de tres posiciones").count(), 0, "no podium remains");
    };
    await assertOrderedRows();
    // A large third-place tie stays in the same ordered list, without an inner scroll area.
    displayReport = structuredClone(report);
    displayReport.contests[0].rows[2].rank = 3;
    const bronze = displayReport.contests[0].rows[2];
    displayReport.contests[0].rows.push(...Array.from({ length: 9 }, (_, index) => ({
      ...bronze, teamKey: `tied-${index}`, userIds: [`tied-${index}`],
      name: `Sucursal empatada ${index + 1}`,
    })));
    await page.goto(`${base}/admin/dashboard/commercial-overview?tab=reto&lang=es`);
    await ranking.waitFor();
    await assertOrderedRows();
    assert.equal(await ranking.getByText("Sucursal empatada 9", { exact: true }).count(), 1,
      "every tied participant remains in the list");
    const colors = await rankingRows.evaluateAll(elements => [...new Set(elements
      .filter(element => Number(element.getAttribute("data-rank")) <= 3)
      .map(element => getComputedStyle(element).backgroundColor))]);
    assert.equal(colors.length, 3, "gold, silver and bronze remain distinct");
    const captureRanking = async (width: number, file: string) => {
      // Copy the real rendered component and its actual CSS into a screenshot-only
      // document, avoiding sticky shell/chat overlays obscuring the podium.
      const markup = await ranking.evaluate(element => ({
        html: element.outerHTML,
        styles: [...document.querySelectorAll("style,link[rel='stylesheet']")].map(style => style.outerHTML).join(""),
      }));
      const capture = await browser.newPage({ viewport: { width, height: 1100 } });
      await capture.setContent(`<html><head><base href="${base}">${markup.styles}</head><body style="margin:0;background:#fffdf8;padding:16px">${markup.html}</body></html>`);
      await capture.getByRole("list", { name: "Clasificación" }).screenshot({ path: file, animations: "disabled" });
      await capture.close();
    };
    await captureRanking(1080, "generated-artifacts/contest-rows-desktop.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1);
    await assertOrderedRows();
    const tiedLayout = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth, viewport: innerWidth,
      offenders: [...document.querySelectorAll("body *")].filter(element => element.getBoundingClientRect().right > innerWidth + 2)
        .slice(0, 8).map(element => ({ tag: element.tagName, class: element.className, width: element.getBoundingClientRect().width })),
    }));
    assert.equal(tiedLayout.width <= tiedLayout.viewport + 1, true, JSON.stringify(tiedLayout));
    await captureRanking(390, "generated-artifacts/contest-rows-mobile.png");
    displayReport = structuredClone(report);
    displayReport.contests.forEach(contest => contest.rows.forEach(row => {
      row.points = 0; row.rank = 1; row.eligible = false; row.winner = false;
    }));
    displayReport.goal.moves = 0;
    await page.goto(`${base}/admin/dashboard/commercial-overview?tab=reto&lang=es`);
    await page.getByText("Aún no hay mudanzas, ¡sé el primero!", { exact: true }).waitFor();
    assert.equal(await ranking.locator('[data-medal]').count(), 0, "zero-point rows have no medal treatment");
    await page.getByRole("tab", { name: "Configuración del reto", exact: true }).click();
    await page.getByRole("button", { name: "Tomar foto", exact: true }).waitFor();
    admin = false;
    await page.evaluate(() => { void (window as any).fixtureRefreshIdentity(); });
    await page.getByRole("heading", { name: "Acceso no disponible", exact: true }).waitFor();
    assert.equal(await page.getByRole("tab", { name: "Configuración del reto", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Tomar foto", exact: true }).count(), 0,
      "actual role revocation still removes configuration controls immediately");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
