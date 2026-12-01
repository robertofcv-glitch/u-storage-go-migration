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

test("commercial overview contest: live-only photos, preview-before-send, Spanish/mobile and contestant privacy", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "contest-browser-"));
  const app = express(), server = createServer(app);
  const entry = path.resolve("server/testSupport/quoteWorkspaceBrowser.tsx");
  const vite = await (await import("vite")).createServer({
    configFile: false, cacheDir: path.join(directory, "cache"),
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
  const page = await browser.newPage(); page.setDefaultTimeout(20000);
  let admin = true, photo: any = null, previewed = false, sends = 0;
  const errors: string[] = [], requests: string[] = [];
  const participants: Participant[] = ["branch", "other"].map(id => ({
    id, userId: id, contestId: "branches", email: `${id}@staff.test`, name: id === "branch" ? "Roma" : "Condesa",
    teamKey: id, teamName: id === "branch" ? "Roma" : "Condesa", kind: "competitor", matchStatus: "matched",
  }));
  const report = calculateContest({ contests: DEFAULT_CONTESTS, participants, overrides: [],
    leads: [{ id: "own-lead", reference: "RK-TEST", generatorId: "branch", generatorName: "Roma",
      submittedAt: "2026-11-25T18:00:00Z", programmedAt: "2026-11-26T18:00:00Z", stage: "confirmed",
      inventory: true, email: "private-customer@example.test", phone: "5512345678" }],
    asOf: "2026-11-30T20:00:00Z", capturedAt: "2026-11-30T20:00:00Z" });
  await page.route("**/*", async route => {
    const url = new URL(route.request().url()), p = url.pathname, method = route.request().method();
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: admin ? "admin-session" : "staff-session" } });
    if (!p.startsWith("/api/")) return url.origin === base ? route.continue() : route.abort();
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "branch", fullName: "Synthetic branch",
      roles: [{ role: "admin" }], platformRoles: ["super_admin"], activePlatformRole: "super_admin", effectivePermissions: ["*"] } } });
    if (p === "/api/admin/contests") {
      assert.equal(url.search, "", "main ranking never requests a historical as-of or selected photo");
      const view: ContestView = { schemaReady: true, initialized: true, canManage: admin, canInitialize: false, viewerId: "branch",
        report: { ...report, participants: admin ? participants : participants.slice(0, 1), general: admin ? report.general : [] },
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
      return route.fulfill({ json: { previewToken: "12345678-1234-4234-8234-123456789abc", expiresAt: "2090-01-01T00:00:00Z",
        messages: composeContestMessages(report, "branches", "all"), readiness: { ready: true, reason: "" } } });
    }
    if (p === "/api/admin/contests/emails/send") {
      assert.equal(previewed, true); sends++; requests.push("send"); return route.fulfill({ json: { results: [{ recipientId: "branch", status: "accepted" }] } });
    }
    if (p === "/api/admin/assisted-quotes/create-access") return route.fulfill({ json: { canCreate: true } });
    return route.fulfill({ json: {} });
  });
  page.on("pageerror", e => errors.push(e.message));
  page.on("dialog", d => d.accept());
  try {
    await page.goto(`${base}/admin/dashboard/commercial-overview?tab=reto&lang=es`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByRole("heading", { name: "Reto de Cierre de Año", exact: true }).waitFor();
    assert.equal(await page.locator('input[type="datetime-local"]').count(), 0);
    await page.getByRole("button", { name: "Tomar foto y enviar al equipo", exact: true }).click();
    await page.locator("iframe[title^='Vista previa']").first().waitFor();
    assert.equal(sends, 0, "taking a photo and previewing never auto-sends");
    assert.deepEqual(requests.slice(0, 2), ["photo", "preview"]);
    await page.getByRole("button", { name: "Enviar correos", exact: true }).click();
    await page.getByText(/branch: accepted/).waitFor();
    assert.equal(sends, 1);
    await page.getByRole("button", { name: "Abrir", exact: true }).click();
    await page.getByRole("region", { name: "Foto del ranking", exact: true }).waitFor();
    await page.getByText("Ranking en vivo · Actualizado", { exact: false }).waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(), /private-customer@example|5512345678/);
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/contest-desktop.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: "generated-artifacts/contest-mobile.png" });
    const layout = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth, viewport: innerWidth,
      offenders: [...document.querySelectorAll("body *")].filter(e => e.getBoundingClientRect().right > innerWidth + 2)
        .slice(0, 12).map(e => ({ tag: e.tagName, class: e.className, width: e.getBoundingClientRect().width })),
    }));
    assert.equal(layout.width <= layout.viewport + 1, true, JSON.stringify(layout));
    admin = false;
    await page.goto(`${base}/admin/dashboard/commercial-overview?tab=reto&lang=es`, { timeout: 60000 });
    await page.getByRole("heading", { name: "Reto de Cierre de Año", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Tomar foto", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Condesa", exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: /Roma.*Tú/ }).click();
    await page.getByText("RK-TEST", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
