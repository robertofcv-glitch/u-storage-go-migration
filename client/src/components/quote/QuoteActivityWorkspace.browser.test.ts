import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";
import tailwindcss from "@tailwindcss/vite";
import { manualActivityCommand } from "@shared/quoteManualActivity";

test("composed activity tab preserves manual evidence and customer-wide email with container-responsive working panels and final history", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "quote-activity-browser-"));
  const app = express();
  const server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const fixture = path.resolve("client/src/components/quote/QuoteActivityWorkspace.browser.fixture.tsx");
  const vite = await createVite({
    configFile: false,
    root: process.cwd(),
    cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), tailwindcss()],
    css: { postcss: { plugins: [] } },
    resolve: {
      alias: [
        { find: "@/hooks/useAuth", replacement: path.resolve("client/src/components/quote/QuoteActivityWorkspace.browser.auth.ts") },
         { find: "react-i18next", replacement: path.resolve("client/src/components/quote/QuoteActivityWorkspace.browser.i18n.ts") },
        { find: "@", replacement: path.resolve("client/src") },
        { find: "@shared", replacement: path.resolve("shared") },
      ],
    },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } },
    appType: "custom",
    optimizeDeps: { entries: [fixture] },
  });
  const submitted: Array<Record<string, unknown>> = [];
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${fixture}"></script></body></html>`)));
   let customerId: string | null = "22222222-2222-4222-8222-222222222222";
   let canManage = true;
   let failSave = false;
   let failTimeline = false;
   let failManual = false;
   let failDossier = false;
   let serviceUploaded = false;
   const activities: any[] = [];
   const dossierBases = ["/api/admin/quotes/activity-fixture/dossier", "/api/admin/services/service-fixture/dossier"];
   const historicalImage = { id: "intake:before-service", source: "intake", sourceId: "before-service", fileName: "Before service.png",
     mimeType: "image/png", fileSize: 68, createdAt: "2025-01-01T12:00:00Z", version: null, documentState: null,
     provenance: { module: "quote", originRecordId: "activity-fixture", actorId: "staff", actorName: "Original author",
       operation: "upload", section: "inventory", commercialStage: "under_review", createdAt: "2025-01-01T12:00:00Z", timezone: "UTC", system: false },
     contentUrl: "/api/fixture-image", thumbnailUrl: "/api/fixture-image" };
   const serviceFile = { ...historicalImage, id: "service_file:after-service", source: "service_file", sourceId: "after-service",
     fileName: "After service.txt", mimeType: "text/plain", thumbnailUrl: null,
     provenance: { ...historicalImage.provenance, module: "service", originRecordId: "service-fixture", section: "history", serviceStage: "in_progress" } };
   const document = { ...historicalImage, id: "legacy_pdf:original", source: "legacy_pdf", sourceId: "original",
     fileName: "Original document.pdf", mimeType: "application/pdf", thumbnailUrl: null, provenance: null };
   app.get("/api/fixture-image", (_req, res) => res.type("png").send(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64")));
   app.get(dossierBases, (req, res) => failDossier ? res.status(503).json({ message: "Synthetic dossier interruption" }) : res.json({
     items: req.query.kind === "documents" ? [document] : [historicalImage, ...(serviceUploaded ? [serviceFile] : [])],
     unavailable: [], canUpload: req.path.includes("/services/"), nextOffset: null, quoteReviewVersion: 1,
   }));
   app.post(dossierBases[1], express.raw({ type: "application/octet-stream" }), (_req, res) => {
     serviceUploaded = true; res.status(201).json({ id: "after-service", quoteReviewVersion: 1 });
   });
   app.get("/api/admin/quotes/activity-fixture/timeline", (_req, res) => failTimeline ? res.status(403).json({ message: "Quote history access denied" }) : res.json({
      events: [...activities.map(item => ({ id: item.id, occurredAt: item.metadata.occurredAt,
       actor: { kind: "staff", name: "Fixture staff", availability: "resolved" },
       title: { en: "Manual evidence", es: "Evidencia manual" }, details: [{ en: item.metadata.notes, es: item.metadata.notes }],
        category: "activity", sources: [] })),
        ...(serviceUploaded ? [{ id: "service-upload", occurredAt: "2025-01-04T12:00:00Z", category: "activity",
          actor: { kind: "staff", name: "Original author", availability: "resolved" }, title: { en: "Uploaded service file", es: "Archivo del servicio" },
          details: [], sources: [], dossierItem: { source: "service_file", sourceId: "after-service" } }] : []),
        ...(new URL(_req.headers.referer || "http://fixture/").searchParams.has("dossierItem") ? [{
          id: "dossier-link", occurredAt: "2025-01-03T12:00:00.000Z",
          actor: { kind: "staff", name: "Fixture staff", availability: "resolved" },
          title: { en: "Source evidence attached", es: "Evidencia de origen adjunta" },
          details: [], category: "activity", sources: [],
          dossierItem: { source: "intake", sourceId: "source-17" },
        }] : []),
      ],
     sources: { activity: "ok", history: "ok", audit: "ok", platform: "ok", actors: "ok" },
   }));
   app.get("/api/admin/quotes/activity-fixture/manual-activities", (_req, res) => failManual ? res.status(503).json({ message: "Synthetic manual interruption" }) : res.json({
     canManage, customerId, activities,
    followupAttempts: [{ id: "11111111-1111-4111-8111-111111111111", channel: "phone", outcome: "contacted", offerRevisionId: "revision-fixture", evidenceReference: "call-note-14", createdAt: "2025-01-02T12:00:00.000Z" }],
  }));
  app.post("/api/admin/quotes/activity-fixture/manual-activities", express.json(), (req, res) => {
    const parsed = manualActivityCommand.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.message });
    submitted.push(req.body);
     if (failSave) { failSave = false; return res.status(503).json({ message: "Synthetic save interruption" }); }
     if (req.body.operation === "void") {
       activities.find(item => item.id === req.body.targetId).state = "voided";
     } else {
       if (req.body.operation === "correct") activities.find(item => item.id === req.body.targetId).state = "superseded";
       activities.push({ id: `00000000-0000-4000-8000-${String(activities.length).padStart(12, "0")}`, actorName: "Fixture staff", actorId: "staff", createdAt: new Date().toISOString(),
         metadata: { ...req.body.activity, operation: req.body.operation }, state: "active" });
     }
    res.json({ activity: { id: "recorded-fixture" } });
  });
  app.use(vite.middlewares);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const watchdog = setTimeout(() => { void browser.close(); }, 160_000);
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(15_000);
    page.setDefaultNavigationTimeout(30_000);
    await page.goto(`http://127.0.0.1:${address.port}/`);
     await page.getByTestId("activity-recording").waitFor();
    await page.getByText("Conversation access unavailable", { exact: true }).waitFor();
    assert.equal(await page.getByText("Conversations", { exact: true }).count(), 0);
    await page.getByRole("button", { name: "Record activity" }).first().click();
    await page.locator("#activity-type").click();
    await page.getByRole("option", { name: "Follow-up" }).click();
    await page.locator("#activity-followup-attempt").click();
    await page.getByRole("option", { name: /phone · contacted/ }).click();
    await page.locator("#activity-notes").fill("Called to confirm the preferred move date.");
    await page.getByRole("button", { name: "Record activity" }).last().click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(submitted.length, 1);
    assert.match(String(submitted[0].key), /^[0-9a-f-]{36}$/i);
    assert.equal(submitted[0].operation, "record");
    assert.equal((submitted[0].activity as Record<string, unknown>).type, "follow_up");
    assert.equal((submitted[0].activity as Record<string, unknown>).channel, "phone");
    assert.equal((submitted[0].activity as Record<string, unknown>).outcome, "contacted");
    assert.equal((submitted[0].activity as Record<string, unknown>).followupAttemptId, "11111111-1111-4111-8111-111111111111");
    await page.getByRole("button", { name: "Record activity" }).first().click();
    await page.locator("#activity-notes").fill("A separate call without any follow-up ledger link.");
    await page.getByRole("button", { name: "Record activity" }).last().click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(submitted.length, 2);
    assert.equal((submitted[1].activity as Record<string, unknown>).followupAttemptId, undefined);
    assert.notEqual(submitted[0].key, submitted[1].key);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "activity fits mobile width");
     await page.getByTestId("activity-recording").waitFor();
     await page.getByTestId("activity-manual-history").locator("summary").click();
     await page.getByTestId("manual-activity-00000000-0000-4000-8000-000000000000").getByRole("button", { name: "Correct", exact: true }).click();
     await page.locator("#activity-correction-reason").fill("Correct the recorded call details.");
     await page.locator("#activity-notes").fill("Corrected call details retained in the history.");
     failSave = true;
     await page.getByRole("button", { name: "Save correction" }).click();
     await page.getByText("Synthetic save interruption").waitFor();
     assert.equal(await page.locator("#activity-notes").inputValue(), "Corrected call details retained in the history.");
     await page.getByRole("button", { name: "Save correction" }).click();
     await page.getByRole("dialog").waitFor({ state: "hidden" });
     assert.equal(submitted[2].key, submitted[3].key, "save recovery keeps the command identity");
     assert.equal((submitted[3].activity as any).occurredAt, (submitted[0].activity as any).occurredAt, "correction retains occurrence time");
     await page.getByTestId("manual-activity-00000000-0000-4000-8000-000000000002").getByRole("button", { name: "Void", exact: true }).click();
     await page.locator("#activity-void-reason").fill("Recorded under the wrong customer interaction.");
     await page.getByRole("button", { name: "Confirm void" }).click();
     await page.getByRole("dialog").waitFor({ state: "hidden" });
     await page.getByTestId("manual-activity-00000000-0000-4000-8000-000000000002").getByText("Voided", { exact: true }).waitFor();

     const inboxRequests: URL[] = [];
     let preview = false;
     const emailCommands: string[] = [];
     await page.route("**/api/admin/email-inbox/**", async route => {
       const url = new URL(route.request().url());
       inboxRequests.push(url);
       const ticket = { id: "thread-a", channel: "email", subject: "Another quote conversation", participants: ["customer@example.test"], status: "open", assignedTo: null, humanTakeover: false, updatedAt: "2025-01-02T12:00:00Z", quoteId: "other-quote", contactId: customerId };
       const pathname = url.pathname;
       if (route.request().method() === "POST") {
         emailCommands.push(pathname);
         return route.fulfill({ json: { id: "accepted", ticketId: "thread-a", state: "accepted" } });
       }
       if (pathname.endsWith("/status")) return route.fulfill({ json: {
         storeReady: !preview, readReady: !preview, sendReady: !preview, readEnabled: true, sendEnabled: true,
         generalReleaseApproved: true, environment: preview ? "development" : "production", reason: preview ? "production_only_paused" : "ready",
         from: "staff@example.test", replyTo: "staff@example.test",
       } });
       if (pathname.endsWith("/staff")) return route.fulfill({ json: { staff: [] } });
       if (pathname.endsWith("/customer-recipients")) return route.fulfill({ json: { to: ["customer@example.test"], customerId } });
       if (pathname.endsWith("/recipients")) return route.fulfill({ json: { to: ["customer@example.test"], cc: [], parentId: "parent-a", subject: ticket.subject } });
       if (pathname.endsWith("/tickets/thread-a")) return route.fulfill({ json: {
         ticket, notes: [], customer: { id: customerId, name: "Fixture customer", email: "customer@example.test" },
         capabilities: { reply: true, privateNotes: true, status: true, assignment: true, attachments: true },
         messages: [{ id: "inbound", ticketId: ticket.id, origin: "customer", direction: "inbound", from: "customer@example.test",
           senderName: "Fixture customer", to: ["staff@example.test"], cc: [], subject: ticket.subject,
           body: "Please review my other quote.", createdAt: ticket.updatedAt, state: "received", attachments: [] }],
       } });
       return route.fulfill({ json: { tickets: [ticket], hasMore: false } });
     });
      await page.goto(`http://127.0.0.1:${address.port}/?inbox=1&dossierItem=1`);
     await page.getByRole("button", { name: /Another quote conversation/ }).waitFor();
     await page.getByText("All conversations for this customer", { exact: true }).waitFor();
     assert.ok(await page.getByText(/Customer-wide view: includes conversations/).isVisible());
      assert.equal(await page.getByTestId("timeline-event-dossier-link").getByRole("link", { name: "Open linked file" }).getAttribute("href"),
        "/api/admin/quotes/activity-fixture/dossier/intake/source-17/content");
     assert.equal(await page.getByTestId("activity-working-area").locator("ol").count(), 0, "no historical list precedes the working panels");
     assert.ok(await page.getByTestId("activity-final-timeline").evaluate(el => el === el.parentElement?.lastElementChild), "timeline is the final subsection");
     assert.equal(await page.getByTestId("activity-final-timeline").getByText("Called to confirm the preferred move date.", { exact: true }).count(), 1, "manual evidence is not duplicated in the timeline");
     for (const link of await page.getByRole("navigation", { name: "Activity sections" }).getByRole("link").all()) {
       await page.keyboard.press("Tab");
       assert.equal(await link.evaluate(el => el === document.activeElement), true, "section shortcuts precede the working controls");
     }
     await page.keyboard.press("Tab");
     assert.equal(await page.getByRole("button", { name: "Record activity", exact: true }).evaluate(el => el === document.activeElement), true);
     await page.keyboard.press("Tab");
     assert.equal(await page.getByRole("button", { name: "Open stage", exact: true }).evaluate(el => el === document.activeElement), true);
     await page.keyboard.press("Tab");
     assert.equal(await page.getByRole("button", { name: "New email", exact: true }).evaluate(el => el === document.activeElement), true);
     for (const [width, rootFont, split] of [[1600, 16, true], [1280, 16, true], [1100, 16, false], [768, 16, false], [390, 16, false], [1280, 24, false]] as const) {
       await page.setViewportSize({ width, height: 900 });
       await page.evaluate(font => { document.documentElement.style.fontSize = `${font}px`; }, rootFont);
       const record = await page.getByTestId("activity-recording").boundingBox();
       const inbox = await page.getByTestId("activity-inbox").boundingBox();
       const work = await page.getByTestId("activity-working-area").boundingBox();
       const docs = await page.getByTestId("activity-documents").boundingBox();
       const history = await page.getByTestId("activity-final-timeline").boundingBox();
       assert.ok(record && inbox && work && docs && history);
       assert.equal(Math.abs(record.y - inbox.y) < 2, split, `work area layout at ${width}px / ${rootFont}px text`);
       assert.ok(split ? inbox.x > record.x + record.width : inbox.y >= record.y + record.height);
       assert.ok(docs.y >= work.y + work.height && history.y > docs.y, "documents precede final history");
       assert.ok(Math.abs(history.width - work.width) < 2, "final timeline uses full width");
       assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no overflow at ${width}/${rootFont}`);
     }
     await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
     await page.setViewportSize({ width: 1280, height: 900 });
     await page.getByRole("button", { name: /Another quote conversation/ }).click();
     await page.getByText("Please review my other quote.", { exact: true }).waitFor();
     await page.getByRole("button", { name: "Back to list", exact: true }).waitFor({ state: "visible" });
     assert.equal(await page.getByRole("button", { name: /Another quote conversation/ }).isVisible(), false, "narrow embedded inbox uses full thread width on desktop");
     await page.setViewportSize({ width: 1600, height: 900 });
     assert.equal(await page.getByRole("button", { name: /Another quote conversation/ }).isVisible(), true, "wide inbox fits list beside thread");
     const wideList = await page.getByRole("button", { name: /Another quote conversation/ }).boundingBox();
     const wideComposer = await page.getByPlaceholder(/^Write a reply/).boundingBox();
     assert.ok(wideList && wideComposer && wideComposer.x > wideList.x + wideList.width && wideComposer.width >= 400, "wide thread retains usable composer space");
     for (const [width, font] of [[320, 16], [390, 16], [768, 20], [1280, 24]] as const) {
       await page.setViewportSize({ width, height: 900 });
       await page.evaluate(value => { document.documentElement.style.fontSize = `${value}px`; }, font);
       assert.ok(await page.getByRole("button", { name: "Back to list" }).isVisible());
       const composer = await page.getByPlaceholder(/^Write a reply/).boundingBox();
       assert.ok(composer && composer.width > width * 0.6, "narrow thread gives composer the available width");
       assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `thread does not overflow at ${width}/${font}`);
     }
     await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
     await page.setViewportSize({ width: 1280, height: 900 });
     await page.getByPlaceholder(/^Write a reply/).fill("We will review both quotes.");
     await page.getByRole("button", { name: "Send reply", exact: true }).click();
     await page.getByText("Message accepted for processing").waitFor();
     await page.getByRole("button", { name: "New email", exact: true }).click();
     await page.locator("#new-mail-subject").fill("Customer-wide update");
     await page.getByPlaceholder("Write the message", { exact: true }).fill("Here is the update for your requests.");
     await page.getByRole("button", { name: "Create & send", exact: true }).click();
     await page.getByRole("dialog").waitFor({ state: "hidden" });
     assert.equal(emailCommands.length, 2);
     assert.ok(inboxRequests.every(url => url.searchParams.get("customerId") === customerId && url.searchParams.get("customerContextQuoteId") === "activity-fixture" && !url.searchParams.has("quoteId")), "every read and command retains canonical customer-wide scope");
     preview = true;
     await page.reload();
     await page.getByText("Preview is inactive", { exact: true }).waitFor();
     assert.equal(await page.getByRole("button", { name: "New email" }).isDisabled(), true);
     await page.goto(`http://127.0.0.1:${address.port}/?inbox=1&lang=es`);
     await page.getByRole("button", { name: "Registrar actividad", exact: true }).waitFor();
     await page.getByRole("heading", { name: "Bandeja unificada", exact: true }).waitFor();
     await page.getByText("Todas las conversaciones de este cliente", { exact: true }).waitFor();
     await page.getByText("Vista previa inactiva", { exact: true }).waitFor();
     await page.getByTestId("activity-final-timeline").getByText("Actividad e historial", { exact: true }).waitFor();
     await page.goto(`http://127.0.0.1:${address.port}/?inbox=1`);
     await page.getByText("Preview is inactive", { exact: true }).waitFor();
     inboxRequests.length = 0;
     customerId = null;
     await page.reload();
     await page.getByText("No linked customer", { exact: true }).waitFor();
     assert.equal(inboxRequests.length, 0, "unresolved customer must never query general inbox");
     canManage = false;
     await page.reload();
     await page.getByText(/Read-only view/).waitFor();
     assert.equal(await page.getByRole("button", { name: "Record activity", exact: true }).count(), 0);
     // The exact same component, populated with pre-handoff evidence, in both
     // contexts. Missing inbox identity must not suppress the lower sections.
     for (const width of [1440, 390, 768]) {
       await page.setViewportSize({ width, height: 844 });
       const structures: string[][] = [];
       for (const suffix of ["", "&service=1"]) {
         await page.goto(`http://127.0.0.1:${address.port}/?inbox=1${suffix}`);
         if (width === 768) await page.addStyleTag({ content: "html { font-size: 32px; }" });
         await page.getByText("No linked customer", { exact: true }).waitFor();
         await page.getByRole("navigation", { name: "Activity sections" }).getByRole("link", { name: "Photos, files & documents" }).click();
         await page.getByRole("tab", { name: "Photos & videos", exact: true }).click();
         await page.getByTestId("dossier-item-intake:before-service").waitFor();
         // At 200% text the service uploader puts the lazy image below the
         // browser's loading threshold. Reveal it before awaiting its decoder.
         await page.getByRole("img", { name: "Before service.png" }).scrollIntoViewIfNeeded();
         await page.getByRole("img", { name: "Before service.png" }).evaluate((img: HTMLImageElement) => img.decode());
         assert.equal(await page.getByRole("img", { name: "Before service.png" }).evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), true);
         await page.getByRole("tab", { name: "Documents", exact: true }).click();
         await page.getByText("Original document.pdf", { exact: true }).waitFor();
         structures.push(await page.locator(".quote-activity-workspace h2, .quote-activity-workspace summary").allTextContents());
         await page.getByRole("navigation", { name: "Activity sections" }).getByRole("link", { name: "Activity & history", exact: true }).focus();
         await page.keyboard.press("Enter");
         const visibleHistory = await page.getByTestId("activity-final-timeline").evaluate(el => {
           const r = el.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight;
         });
         assert.equal(visibleHistory, true, "keyboard section link reaches history");
         assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
         if (width === 390 && suffix) {
           await mkdir("generated-artifacts", { recursive: true });
           await page.screenshot({ path: "generated-artifacts/service-shared-history.jpg", fullPage: true });
         }
       }
       assert.deepEqual(structures[0], structures[1], `RK/USG section parity at ${width}px`);
     }
     await page.goto(`http://127.0.0.1:${address.port}/?service=1`);
     await page.getByRole("tab", { name: "Photos & videos", exact: true }).click();
     await page.getByLabel("Files to upload", { exact: true }).setInputFiles({ name: "After service.txt", mimeType: "text/plain", buffer: Buffer.from("Service evidence") });
     await page.getByRole("button", { name: "Upload ready files" }).click();
     await page.getByTestId("dossier-item-service_file:after-service").waitFor();
     await page.getByTestId("timeline-event-service-upload").waitFor();
     await page.goto(`http://127.0.0.1:${address.port}/`);
     await page.getByTestId("dossier-item-service_file:after-service").waitFor();
     assert.equal(await page.getByTestId("dossier-item-service_file:after-service").count(), 1);
     await page.getByTestId("timeline-event-service-upload").waitFor();
     failTimeline = true; failManual = true;
     await page.goto(`http://127.0.0.1:${address.port}/?service=1`);
     await page.getByText("Independent service history", { exact: true }).waitFor();
     await page.getByTestId("dossier-item-intake:before-service").waitFor();
     await page.getByTestId("activity-manual-history").locator("summary").click();
     await page.getByText(/Manual records could not be retrieved/).waitFor();
     assert.equal(await page.getByText("No manual records yet", { exact: true }).count(), 0);
     failTimeline = false; failManual = false; failDossier = true;
     await page.reload();
     await page.getByText("Synthetic dossier interruption", { exact: true }).waitFor();
     await page.getByTestId("timeline-event-service-upload").waitFor();
  } finally {
    clearTimeout(watchdog);
    await browser.close();
    await vite.close();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
