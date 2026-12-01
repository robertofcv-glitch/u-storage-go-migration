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
  let currentPreview: ContestEmailPreview | null = null;
  let failTest = false;
  const errors: string[] = [], requests: string[] = [];
  const participants: Participant[] = ["branch", "other", "third", "fourth", "agent"].map(id => ({
    id, userId: id, contestId: id === "agent" ? "call_center" : "branches", email: `${id}@staff.test`,
    name: ({ branch: "Roma", other: "Condesa", third: "Polanco", fourth: "Narvarte", agent: "Agente de ejemplo" } as Record<string, string>)[id],
    teamKey: id, teamName: ({ branch: "Roma", other: "Condesa", third: "Polanco", fourth: "Narvarte", agent: "Call center" } as Record<string, string>)[id],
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
  await page.route("**/*", async route => {
    const url = new URL(route.request().url()), p = url.pathname, method = route.request().method();
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: admin ? "admin-session" : "staff-session" } });
    if (!p.startsWith("/api/")) return url.origin === base ? route.continue() : route.abort();
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "branch", fullName: "Synthetic branch",
      roles: [{ role: "admin" }], platformRoles: ["super_admin"], activePlatformRole: "super_admin", effectivePermissions: ["*"] } } });
    if (p === "/api/admin/contests") {
      assert.equal(url.search, "", "main ranking never requests a historical as-of or selected photo");
      const view: ContestView = { schemaReady: true, initialized: true, canManage: admin, canInitialize: false, viewerId: "branch",
        report: projectContest(displayReport, "branch", admin),
        snapshots: photo ? [{ id: photo.id, label: photo.label, cutAt: photo.cutAt, capturedAt: photo.capturedAt, isFinal: false }] : [],
        selectedSnapshotId: null, unmatched: [], unassigned: [] };
      return route.fulfill({ json: view });
    }
    if (p === "/api/admin/contests/snapshots" && method === "POST") {
      const body = route.request().postDataJSON(); assert.deepEqual(Object.keys(body), ["id"]);
      photo = { id: body.id, label: "Foto 30 nov, 2:00 pm", cutAt: report.asOf, capturedAt: report.capturedAt, isFinal: false, data: report };
      requests.push("photo"); return route.fulfill({ json: { id: photo.id } });
    }
    if (p === `/api/admin/contests/snapshots/${photo?.id}`) return route.fulfill({ json: photo });
    if (p === "/api/admin/contests/emails/preview") {
      const body = route.request().postDataJSON(); assert.equal(body.snapshotId, photo.id);
      previewed = true; requests.push("preview");
      const messages = composeContestMessages(report, body.contestId, body.participantIds, body.cc, { subject: body.subject, intro: body.intro });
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
        status: failTest ? "failed" : "accepted", reason: failTest ? "El proveedor rechazó la prueba. Revisa la conexión." : "Aceptado por Gmail; revisa tu bandeja." }] } });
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
    await page.getByRole("button", { name: "Tomar foto y enviar al equipo", exact: true }).click();
    await page.locator("iframe[title^='Vista previa']").first().waitFor();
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
    failTest = true;
    await page.getByRole("button", { name: "Enviar prueba", exact: true }).click();
    await page.getByText(/El proveedor rechazó la prueba/).waitFor();
    assert.equal(await page.getByRole("button", { name: "Enviar al equipo", exact: true }).isDisabled(), true);
    failTest = false;
    await page.getByRole("button", { name: "Enviar prueba", exact: true }).click();
    await page.getByRole("button", { name: "Enviar al equipo", exact: true }).waitFor();
    await page.waitForFunction(() => ![...document.querySelectorAll("button")].find(b => b.textContent === "Enviar al equipo")?.disabled);
    assert.equal(tests, 2);
    await page.getByLabel("Introducción breve", { exact: true }).fill("Hoy seguimos avanzando juntos.");
    assert.equal(await page.getByRole("button", { name: "Enviar al equipo", exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: "Generar vista previa", exact: true }).click();
    await page.getByRole("button", { name: "Enviar prueba", exact: true }).click();
    await page.waitForFunction(() => ![...document.querySelectorAll("button")].find(b => b.textContent === "Enviar al equipo")?.disabled);
    await page.getByRole("button", { name: "Enviar al equipo", exact: true }).click();
    assert.equal(sends, 0, "opening confirmation cannot send");
    await page.getByRole("dialog").getByText(/4 correos/).waitFor();
    await page.getByRole("button", { name: "Confirmar y enviar", exact: true }).click();
    await page.getByText(/branch@staff.test: accepted/).waitFor();
    assert.equal(sends, 1);
    const history = page.locator("details").filter({ has: page.getByText("Fotos del ranking", { exact: true }) });
    if (await history.count()) await history.locator("summary").click();
    await page.getByRole("button", { name: "Abrir", exact: true }).click();
    await page.getByRole("region", { name: "Foto del ranking", exact: true }).waitFor();
    await page.getByText("Ranking en vivo · Actualizado", { exact: false }).waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(), /private-customer@example|5512345678/);
    await page.setViewportSize({ width: 390, height: 844 });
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
    assert.equal(await page.getByRole("button", { name: "Condesa", exact: true }).count(), 0, "peer aggregate has no lead-detail control");
    await page.getByRole("button", { name: "Roma", exact: true }).click();
    await page.getByText("RK-TEST", { exact: true }).waitFor();
    assert.equal((await page.locator("body").innerText()).includes("@private-customer.example.test"), false);
    admin = true;
    displayReport = structuredClone(report);
    const branchRows = displayReport.contests[0].rows;
    branchRows[1] = { ...branchRows[1], rank: branchRows[0].rank, points: branchRows[0].points,
      leads: branchRows[0].leads, conversion: branchRows[0].conversion };
    await page.goto(`${base}/admin/dashboard/commercial-overview?tab=reto&lang=es`);
    const podium = page.getByLabel("Podio de tres posiciones");
    await podium.waitFor();
    assert.equal(await podium.locator("article").count(), 3);
    assert.equal(await podium.locator("article").filter({ hasText: "#1" }).getByRole("button").count(), 2,
      "co-ranked entrants share the first-place card");
    displayReport = structuredClone(report);
    displayReport.contests.forEach(contest => contest.rows.forEach(row => {
      row.points = 0; row.rank = 1; row.eligible = false; row.winner = false;
    }));
    displayReport.goal.moves = 0;
    await page.goto(`${base}/admin/dashboard/commercial-overview?tab=reto&lang=es`);
    await page.getByText("Aún no hay mudanzas, ¡sé el primero!", { exact: true }).waitFor();
    assert.equal(await podium.locator("article").count(), 3);
    assert.equal((await podium.innerText()).includes("0 mudanzas"), false, "empty podium does not invent zero-point medalists");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
