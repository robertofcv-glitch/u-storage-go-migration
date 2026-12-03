// Connected acceptance harness: only session identity and unrelated catalog
// reads are synthetic. Service commands, authorization, dossier and projections
// run through the production routers against the isolated PostgreSQL database.
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import sharp from "sharp";
import PDFDocument from "pdfkit";
import { eq } from "drizzle-orm";
import { db } from "../db";
import * as s from "@shared/schema";
import { PLATFORM_CAPABILITIES as C } from "@shared/platformAdmin";
import { registerServiceOperationsRouter } from "../serviceOperationsRouter";
import { dossierRouter } from "../dossierRouter";
import { getPlatformAdminAccess } from "../authMiddleware";

export async function preparationJourneys(makeFixture: () => Promise<any>) {
  const directory = await mkdtemp(path.join(tmpdir(), "connected-preparation-"));
  const app = express(), server = createServer(app);
  const sessions: Record<string, { user: any; role?: string }> = {};
  app.use(express.json({ limit: "15mb" }));
  app.use((req: any, _res, next) => {
    const actor = /journey_actor=(\w+)/.exec(req.headers.cookie || "")?.[1];
    const session = actor && sessions[actor];
    if (session) {
      req.clerkLocalUserId = session.user.id;
      req.session = { activePlatformRole: session.role };
    }
    next();
  });
  app.get("/__fixture/provider-session", (_req, res) =>
    res.json({ isLoaded: true, isSignedIn: true, sessionId: "isolated-identity" }));
  app.get("/api/impersonate/current", async (req: any, res) => {
    const user = sessions[/journey_actor=(\w+)/.exec(req.headers.cookie || "")?.[1] || ""];
    const access = await getPlatformAdminAccess(user.user.id, user.role);
    res.json({ user: { ...user.user, roles: [{ role: "admin" }], ...access } });
  });
  app.use("/api", registerServiceOperationsRouter(), dossierRouter());
  // Deliberately bounded, read-only supporting catalogs; no command fallback.
  app.get("/api/ustorage/branches", (_req, res) => res.json({ branches: [] }));
  app.get(["/api/scheduling/cities", "/api/inventory-categories", "/api/truck-types",
    "/api/preset-inventories"], (_req, res) => res.json([]));
  app.get("/api/admin/dispatch/quotes/:id/detail", async (req, res) =>
    res.json({ quote: await db.query.quotes.findFirst({ where: eq(s.quotes.id, req.params.id) }), assignments: [] }));
  app.get("/api/admin/quotes/:id/partner-workspace", (_req, res) => res.status(409).json({ message: "Not used by this journey" }));
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"),
    optimizeDeps: { entries: [path.resolve("server/testSupport/paidHandoffBrowser.tsx")] },
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/admin/dashboard/services/:id", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/paidHandoffBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext();
  await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("dialog", dialog => dialog.accept());
  const request = (actor: string, url: string, body?: any) => fetch(origin + url, {
    method: body ? "POST" : "GET", headers: { Cookie: `journey_actor=${actor}`, Origin: origin, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = async (actor: string, url: string, body?: any) => {
    const response = await request(actor, url, body);
    assert.ok(response.ok, `${response.status}: ${await response.clone().text()}`);
    return response.json();
  };
  const as = async (actor: string, id: string, space = "stage") => {
    await context.addCookies([{ name: "journey_actor", value: actor, url: origin }]);
    await page.goto(`${origin}/admin/dashboard/services/${id}?lang=es&workspace=${actor === "cx" ? "admin-customer-care" : "admin-operations"}&space=${space}`);
  };
  const open = async (section: string) => {
    const step = page.getByTestId(`guided-step-${section === "appointment" ? "estimate" : section === "price" ? "delivery" : section}`);
    if (await step.getAttribute("aria-expanded") !== "true") await step.click();
  };
  const clickCommand = async (testId: string, command: string) => {
    const response = page.waitForResponse(r => r.url().endsWith(`/commands/${command}`) && r.request().method() === "POST");
    await page.getByTestId(testId).click();
    const result = await response;
    assert.equal(result.status(), 200, await result.text());
    // Await the actual refetched projection, not a locally flipped control.
    await page.waitForLoadState("networkidle");
  };
  try {
    for (const returned of [false, true]) {
      const f = await makeFixture(), base = `/api/admin/services/${f.service.id}`;
      for (const name of ["cx", "ops", "both", "admin", "finance"]) sessions[name] = { user: f[name], role: f.roles[name] };
      const [readerRole] = await db.insert(s.platformRoles).values({ slug: `journey_reader_${f.service.id}`, name: "Read only" }).returning();
      await db.insert(s.platformRoleModules).values({ roleId: readerRole.id, moduleKey: C.SERVICE_READ });
      await db.insert(s.userRoles).values([{ userId: f.finance.id, role: readerRole.slug }]);
      sessions.reader = { user: f.finance, role: readerRole.slug };
      const frozen = await db.select().from(s.quoteOfferRevisions).where(eq(s.quoteOfferRevisions.quoteId, f.q.id));
      await as("cx", f.service.id);
      await clickCommand("service-begin-preparation", "begin_preparation");
      await page.getByTestId("service-working-details-workspace").waitFor();
      const initial = (await json("cx", base)).preparation.workingDetails;
      // Save every section through HTTP and review all six in the rendered UI.
      // No change to the accepted quotation or a second service/payment identity.
      for (const section of ["contact", "route", "inventory", "appointment", "allocation", "price"]) {
        const detail = await json("cx", base);
        await json("cx", `${base}/commands/save_details`, { expectedVersion: detail.preparation.version,
          key: crypto.randomUUID(), section, details: initial[section] });
      }
      await page.reload();
      for (const section of ["contact", "route", "inventory", "appointment", "allocation", "price"]) {
        await open(section);
        await clickCommand(`service-working-review-${section}`, "review_section");
      }
      await clickCommand("service-complete-preparation", "complete_preparation");
      await page.getByTestId("service-operations-workspace").waitFor();
      assert.equal((await json("ops", base)).service.quoteId, f.q.id);
      assert.equal((await json("ops", base)).service.stage, "operations_preparing");
      assert.equal((await json("ops", base)).preparation.ready, false);
      // Persist genuine media in the same service; storage remains isolated.
      const moviePath = path.join(directory, `walkthrough-${returned}.mp4`);
      execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=purple:s=64x64:r=10:d=1",
        "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-threads", "1", moviePath]);
      const pdf = await new Promise<Buffer>(resolve => {
        const doc = new PDFDocument(), chunks: Buffer[] = [];
        doc.on("data", chunk => chunks.push(chunk)); doc.on("end", () => resolve(Buffer.concat(chunks)));
        doc.text("Isolated preparation instructions"); doc.end();
      });
      const image = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#9b65b0" } }).jpeg().toBuffer();
      for (const [fileName, mimeType, bytes] of [
        ["access.jpg", "image/jpeg", image], ["instructions.pdf", "application/pdf", pdf],
        ["walkthrough.mp4", "video/mp4", await readFile(moviePath)],
      ] as const) {
        await json("cx", base + "/dossier", { key: crypto.randomUUID(), fileName, mimeType,
          fileSize: bytes.length, dataBase64: bytes.toString("base64") });
      }
      const dossier = await json("ops", base + "/dossier");
      assert.equal(dossier.items.filter((i: any) => i.source === "service_file").length, 3);
      const mediaCounts = async () => ({
        files: (await db.select().from(s.serviceEvidenceFiles).where(eq(s.serviceEvidenceFiles.quoteId, f.q.id))).length,
        events: (await db.select().from(s.quoteActivityLog).where(eq(s.quoteActivityLog.quoteId, f.q.id))).filter(e => e.actionType === "dossier.uploaded").length,
      });
      const counts = await mediaCounts();
      assert.deepEqual(counts, { files: 3, events: 3 });
      const detailBeforeViews = await json("ops", base);
      await as("ops", f.service.id);
      await page.getByTestId("service-operations-workspace").waitFor();
      assert.match(await page.getByTestId("service-operations-workspace").innerText(), new RegExp(f.vehicle.name));
      for (const item of dossier.items.filter((i: any) => i.source === "service_file")) {
        await page.getByTestId(`dossier-item-${item.id}`).waitFor();
        assert.equal(item.provenance.originRecordId, f.service.id);
        assert.equal(item.provenance.actorId, f.cx.id);
        assert.equal(item.provenance.serviceStage, "operations_preparing");
        const response = await request("ops", item.contentUrl);
        assert.equal(response.status, 200);
        assert.equal((await request("anonymous", item.contentUrl)).status, 401);
      }
      const video = dossier.items.find((i: any) => i.mimeType === "video/mp4");
      await page.getByTestId(`dossier-item-${video.id}`).getByRole("button", { name: "Cargar reproductor" }).click();
      const player = page.getByTestId(`dossier-item-${video.id}`).locator("video");
      await player.evaluate(element => (element as HTMLVideoElement).play());
      await page.waitForFunction(() => (document.querySelector("video")?.currentTime || 0) > 0);
      await page.getByRole("tab", { name: "Actividad e historial", exact: true }).click();
      await page.getByTestId(`dossier-item-${video.id}`).filter({ visible: true }).waitFor();
      await page.reload();
      assert.deepEqual((await json("cx", base + "/dossier")).items.map((i: any) => [i.id, i.provenance]),
        dossier.items.map((i: any) => [i.id, i.provenance]));
      assert.deepEqual(await mediaCounts(), counts);
      assert.deepEqual((await json("ops", base)).preparation.preparationWorkflow, detailBeforeViews.preparation.preparationWorkflow);
      // Bypass attempts exercise the actual HTTP permission and version gates.
      for (const actor of ["cx", "reader", "both", "admin"]) {
        const current = await json(actor, base);
        const response = await request(actor, base + "/commands/complete_operations", {
          expectedVersion: current.preparation.version, key: crypto.randomUUID() });
        assert.equal(response.status, actor === "cx" || actor === "reader" ? 403 : 409);
      }
      for (const command of ["approve_operations", "approve_cx", "depart"]) {
        const current = await json("admin", base);
        assert.equal((await request("admin", `${base}/commands/${command}`, {
          expectedVersion: current.preparation.version, key: crypto.randomUUID(), evidenceReference: "Cannot bypass" })).status,
        command === "depart" ? 409 : 410);
      }
      assert.equal((await request("ops", base + "/transition", { toStage: "ready_for_service" })).status, 409);
      if (returned) {
        for (let cycle = 1; cycle <= 2; cycle++) {
          await as("ops", f.service.id);
          const panel = page.getByTestId("service-operations-review-contact");
          await panel.locator("summary").click();
          await clickCommand("service-operations-save-contact", "review_operations");
          const before = (await json("ops", base)).preparation;
          await page.getByTestId("service-return-section-route").check();
          assert.equal(await page.getByTestId("service-return-submit").isDisabled(), true);
          await page.getByTestId("service-return-explanation").fill(`Confirm access cycle ${cycle}`);
          await clickCommand("service-return-submit", "return_to_cx");
          await as("cx", f.service.id);
          await open("route");
          // A real persisted correction (not just re-checking a mocked button).
          const current = await json("cx", base);
          await json("cx", base + "/commands/save_details", { expectedVersion: current.preparation.version,
            key: crypto.randomUUID(), section: "route", details: {
              ...current.preparation.workingDetails.route, destinationAccess: `Guard access confirmed ${cycle}` } });
          await page.reload(); await open("route");
          await clickCommand("service-working-review-route", "review_section");
          // Route corrections also retire dependent allocation/price CX reviews.
          const corrected = (await json("cx", base)).preparation;
          for (const section of ["contact", "inventory", "appointment", "allocation", "price"]) {
            if (!corrected.workingDetails.reviews[section]) {
              await open(section); await clickCommand(`service-working-review-${section}`, "review_section");
            }
          }
          assert.deepEqual(corrected.workingDetails.reviews.contact, before.workingDetails.reviews.contact);
          await page.getByTestId("service-return-response").fill(`Access response ${cycle}`);
          await clickCommand("service-complete-preparation", "complete_preparation");
          const after = (await json("ops", base)).preparation;
          assert.deepEqual(after.preparationWorkflow.reviews.contact, before.preparationWorkflow.reviews.contact);
          assert.deepEqual(after.preparationWorkflow.history.slice(0, before.preparationWorkflow.history.length),
            before.preparationWorkflow.history);
        }
      }
      await as("ops", f.service.id);
      for (const section of ["contact", "route", "inventory", "appointment", "allocation", "handoff"]) {
        const panel = page.getByTestId(`service-operations-review-${section}`);
        if (!await panel.evaluate(element => (element as HTMLDetailsElement).open)) await panel.locator("summary").click();
        await clickCommand(`service-operations-save-${section}`, "review_operations");
      }
      await clickCommand("service-complete-operations", "complete_operations");
      await page.getByTestId("service-ready-waiting").waitFor();
      await page.reload(); await page.getByTestId("service-ready-waiting").waitFor();
      const ready = await json("ops", base);
      assert.equal(ready.service.stage, "ready_for_service");
      assert.equal(ready.preparation.ready, true);
      assert.equal(ready.preparation.preparationWorkflow.approval.actorId, f.ops.id);
      if (returned) {
        const history = ready.preparation.preparationWorkflow.history;
        assert.equal(history.filter((h: any) => h.action === "return_to_cx").length, 2);
        assert.equal(history.filter((h: any) => h.action === "cx_submitted").length, 3);
        assert.ok(history.every((h: any) => h.actorId && h.activeRole && Number.isFinite(Date.parse(h.at))));
      }
      assert.deepEqual(await mediaCounts(), counts);
      assert.deepEqual(await db.select().from(s.quoteOfferRevisions).where(eq(s.quoteOfferRevisions.quoteId, f.q.id)), frozen);
      assert.equal((await db.select().from(s.operationalServices).where(eq(s.operationalServices.quoteId, f.q.id))).length, 1);
      await f.command("depart"); await f.command("start");
      await f.command("perform", { outstandingItems: [], incidents: [] });
      assert.equal((await json("ops", base)).service.stage, "service_performed");
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
}
