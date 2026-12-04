import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";
import sharp from "sharp";
import tailwindcss from "@tailwindcss/vite";

test("shared dossier keeps authenticated evidence, distinguishes unavailable history and retries uploads with the same idempotency key", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "shared-dossier-browser-"));
  const app = express();
  const server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const fixture = path.resolve("client/src/components/quote/SharedDossier.browser.fixture.tsx");
  const vite = await createVite({
    configFile: false,
    root: process.cwd(),
    cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), tailwindcss()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: [
      { find: "@", replacement: path.resolve("client/src") },
      { find: "@shared", replacement: path.resolve("shared") },
    ] },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } },
    appType: "custom",
    optimizeDeps: { entries: [fixture] },
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${fixture}"></script></body></html>`)));
  app.use(vite.middlewares);
  const address = await new Promise<{ port: number }>(resolve => server.listen(0, "127.0.0.1", () => resolve(server.address() as { port: number })));
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const thumbnail = await sharp({ create: { width: 24, height: 24, channels: 3, background: "#ab62c4" } }).jpeg().toBuffer();
    await page.route("**/api/admin/content/thumb/1", route => route.fulfill({ contentType: "image/jpeg", body: thumbnail }));
    const uploads: Array<{ metadata: Record<string, unknown>; bytes: Buffer; contentType?: string }> = [];
    let failedOnce = false;
    let conflictOnce = false;
    let videoEnabled = false;
    let failVideoCreateOnce = false;
    const videoRequests: Array<{ method: string; url: string; body: string; headers: Record<string, string> }> = [];
    const videoJobs = new Map<string, { fileName: string; polls: number; state: string }>();
    const reads: URL[] = [];
    const serviceReads: URL[] = [];
    const mediaRequests: string[] = [];
    let serviceState = "ready";
    const moviePath = path.join(directory, "playable.mp4");
    execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=purple:s=64x64:r=10:d=1",
      "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-threads", "1", moviePath]);
    const movie = await readFile(moviePath);
    await page.route("**/api/admin/content/service-verified-video", route =>
      route.fulfill({ contentType: "video/mp4", body: movie }));
    page.on("request", request => {
      if (request.url().includes("/api/admin/content/service-")) mediaRequests.push(request.url());
    });
    await page.route("**/api/admin/services/service-fixture/dossier**", async route => {
      const url = new URL(route.request().url());
      serviceReads.push(url);
      assert.equal(url.searchParams.get("limit"), "6", "embedded service review uses the compact page size");
      assert.equal(url.searchParams.has("kind"), false, "compact view includes files and generated documents together");
      if (serviceState === "denied") return route.fulfill({ status: 403, json: { message: "Service read access required" } });
      if (serviceState === "error") return route.fulfill({ status: 503, json: { message: "The dossier could not be read" } });
      if (serviceState !== "ready") return route.fulfill({ json: {
        items: [], nextOffset: null, canUpload: false, quoteReviewVersion: 7,
        unavailable: serviceState === "storage" ? ["dossier_storage"] : [],
        denied: serviceState === "restricted" ? ["final_offer"] : [],
        failed: serviceState === "source" ? ["intake"] : [],
      } });
      const video = {
        id: "service-video-verified", source: "service_file", sourceId: "upload-video-1", fileName: "hallway-walkthrough.mp4",
        mimeType: "video/mp4", fileSize: 3861240, createdAt: "2025-02-12T15:20:00.000Z", version: 1,
        documentState: null, thumbnailUrl: null, contentUrl: "/api/admin/content/service-verified-video",
        playbackSupported: true, historicalActorId: null,
        provenance: { operation: "upload", module: "service", commercialStage: null, workQueueStage: null, serviceStage: "scheduled",
          section: "history", actorId: "staff-7", actorName: "Nora Velasco", system: false, createdAt: "2025-02-12T15:20:00.000Z",
          timezone: "America/Mexico_City", materialOrigin: "Client walkthrough", originRecordId: "service-fixture" },
      };
      const historicalVideo = {
        id: "service-video-historical", source: "service_file", sourceId: "legacy-video-2", fileName: "legacy-loading-area.webm",
        mimeType: "video/webm", fileSize: 1048576, createdAt: null, version: null, documentState: null,
        thumbnailUrl: null, contentUrl: "/api/admin/content/service-historical-video", historicalActorId: null,
        provenance: null,
      };
      const generatedDocument = {
        id: "service-generated-document", source: "final_offer", sourceId: "generated-1", fileName: "Move plan.pdf",
        mimeType: "application/pdf", fileSize: 28400, createdAt: "2025-02-12T15:22:00.000Z", version: 1,
        documentState: "prepared", thumbnailUrl: null, contentUrl: "/api/admin/content/service-document",
        provenance: { operation: "generation", module: "service", commercialStage: null, workQueueStage: null, serviceStage: "scheduled",
          section: "summary", actorId: "staff-7", actorName: "Nora Velasco", system: true, createdAt: "2025-02-12T15:22:00.000Z",
          timezone: "America/Mexico_City", materialOrigin: null, originRecordId: "service-fixture" },
      };
      const secondPageItem = { ...generatedDocument, id: "service-page-two", fileName: "Page two.pdf" };
      const type = url.searchParams.get("type");
      const items = url.searchParams.get("offset") === "6" ? [secondPageItem]
        : type === "video" ? [video, historicalVideo] : [video, historicalVideo, generatedDocument];
      await route.fulfill({ json: {
        items, nextOffset: url.searchParams.get("offset") === "6" ? null : 6,
        unavailable: [], denied: [], canUpload: false, quoteReviewVersion: 7,
      } });
    });
    await page.route("**/api/admin/quotes/dossier-fixture/dossier**", async route => {
      const requestUrl = new URL(route.request().url());
      const requestMethod = route.request().method();
      if (requestUrl.pathname.endsWith("/video") && requestMethod === "POST") {
        const body = route.request().postData() || "";
        videoRequests.push({ method: requestMethod, url: requestUrl.pathname, body, headers: route.request().headers() });
        if (failVideoCreateOnce) {
          failVideoCreateOnce = false;
          await route.fulfill({ status: 503, json: { message: "Video session response was lost." } });
          return;
        }
        const metadata = JSON.parse(body) as { key: string; fileName: string };
        const jobId = `video-${metadata.key}`;
        if (!videoJobs.has(jobId)) videoJobs.set(jobId, { fileName: metadata.fileName, polls: 0, state: "receiving" });
        await route.fulfill({ status: 201, json: { jobId, state: videoJobs.get(jobId)?.state || "receiving" } });
        return;
      }
      if (requestUrl.pathname.includes("/video/")) {
        const jobId = decodeURIComponent(requestUrl.pathname.split("/video/")[1].split("/")[0]);
        const job = videoJobs.get(jobId);
        videoRequests.push({ method: requestMethod, url: requestUrl.pathname, body: route.request().postData() || "", headers: route.request().headers() });
        if (requestMethod === "PUT") {
          if (job) job.state = "processing";
          await route.fulfill({ status: 202, json: { state: "processing" } });
          return;
        }
        if (requestMethod === "GET") {
          if (job) {
            job.polls += 1;
            if (job.fileName === "walkthrough-large.mp4" && job.polls >= 2) job.state = "ready";
            if (job.fileName === "retry-large.mp4" && job.polls >= 1) job.state = "ready";
          }
          await route.fulfill({ json: { jobId, state: job?.state || "processing", sourceBytes: 11534336, ...(job?.state === "ready" ? { resultBytes: 3145728 } : {}) } });
          return;
        }
        if (requestMethod === "DELETE") {
          if (job) job.state = "cancelled";
          await route.fulfill({ json: { jobId, state: "cancelled" } });
          return;
        }
        if (requestMethod === "POST" && requestUrl.pathname.endsWith("/commit")) {
          await route.fulfill({ json: { saved: true, quoteReviewVersion: 15 } });
          return;
        }
      }
      if (route.request().method() === "POST") {
        const rawMetadata = route.request().headers()["x-dossier-metadata"];
        const metadata = JSON.parse(decodeURIComponent(rawMetadata)) as Record<string, unknown>;
        uploads.push({ metadata, bytes: route.request().postDataBuffer() || Buffer.alloc(0), contentType: route.request().headers()["content-type"] });
        if (metadata.fileName === "conflict.txt" && !conflictOnce) {
          conflictOnce = true;
          await route.fulfill({ status: 409, json: { message: "Review changed; refresh and retry." } });
          return;
        }
        if (!failedOnce) {
          failedOnce = true;
          await route.fulfill({ status: 500, json: { message: "Temporary upload failure." } });
        } else {
          await route.fulfill({ status: 201, json: { ok: true, quoteReviewVersion: 14 } });
        }
        return;
      }
      const url = new URL(route.request().url());
      reads.push(url);
      assert.equal(url.searchParams.has("section"), false, "viewing history does not relabel or implicitly filter original sections");
      if (reads.length === 1) assert.equal(url.searchParams.get("kind"), "files");
      assert.equal(url.searchParams.get("limit"), "24");
      await route.fulfill({ json: {
        items: url.searchParams.get("type") === "image" ? [] : [{
          id: "evidence-1", source: "intake", sourceId: "intake-1", fileName: "Sala principal.jpg",
          mimeType: "image/jpeg", fileSize: 182430, createdAt: "2025-01-20T12:00:00.000Z",
          version: 1, documentState: null, thumbnailUrl: "/api/admin/content/thumb/1",
          contentUrl: "/api/admin/content/1", historicalActorId: null,
          provenance: {
            operation: "upload", module: "quote", commercialStage: null, workQueueStage: null,
            serviceStage: null, section: "inventory", actorId: "actor-1", actorName: "María Solís",
            system: false, createdAt: "2025-01-20T12:00:00.000Z", timezone: "America/Mexico_City",
            materialOrigin: null, originRecordId: "quote-source",
          },
        }],
        nextOffset: null, unavailable: ["legacy_pdf"], canUpload: true, quoteReviewVersion: 13,
        ...(videoEnabled ? { videoUpload: { enabled: true, inputBytes: 262144000, outputBytes: 52428800, legacyBytes: 10485760, durationSeconds: 300, reason: "" } } : {}),
      } });
    });
    await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Shared dossier" }).waitFor();
    await page.getByText("Drop photos, videos & files here", { exact: true }).waitFor();
    assert.match(await page.locator('[data-testid="dossier-dropzone"]').innerText(), /videos/i, "the Activity upload surface explicitly names videos");
    await page.getByText("Historical origin not recorded", { exact: true }).waitFor();
    await page.getByText("Undeclared", { exact: true }).waitFor();
    await page.getByText(/Some history is unavailable/).waitFor();
    await page.getByTestId("dossier-item-evidence-1").getByText("Inventory & extras", { exact: true }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Open source record" }).getAttribute("href"), "/admin/dashboard/quotes/quote-source");
    const imageLink = page.getByRole("link", { name: /View full size: Sala principal/ });
    assert.match(await imageLink.getAttribute("href") || "", /^\/api\/admin\/content\/1$/);
    assert.equal(await page.locator("img").getAttribute("src"), "/api/admin/content/thumb/1");
    await page.locator('input[type="file"]').setInputFiles({ name: "unsupported.exe", mimeType: "application/octet-stream", buffer: Buffer.from("binary") });
    await page.getByRole("alert").filter({ hasText: "Unsupported format" }).waitFor();
    await page.getByRole("button", { name: "Remove unsupported.exe" }).click();
    assert.equal(uploads.length, 0, "invalid formats never reach transport");
    assert.match(await page.locator('input[type="file"]').getAttribute("accept") || "", /\.mp4/);
    assert.match(await page.locator('input[type="file"]').getAttribute("accept") || "", /\.webm/);
    const oversizedVideo = Buffer.alloc(11 * 1024 * 1024, 1);
    await page.locator('input[type="file"]').setInputFiles({ name: "large-unconfigured.mp4", mimeType: "video/mp4", buffer: oversizedVideo });
    await page.getByRole("alert").filter({ hasText: "Large-video upload is not enabled" }).waitFor();
    await page.getByRole("button", { name: "Remove large-unconfigured.mp4" }).click();
    assert.equal(videoRequests.length, 0, "an absent videoUpload contract keeps the 10 MiB path");
    await page.locator('input[type="file"]').setInputFiles({ name: "walkthrough.mp4", mimeType: "video/mp4", buffer: Buffer.from("video") });
    await page.getByText("Ready", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Remove walkthrough.mp4" }).click();
    const picker = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Select files" }).click();
    await (await picker).setFiles([
      { name: "inventory.csv", mimeType: "text/csv", buffer: Buffer.from("item,quantity\nbox,2") },
      { name: "room-notes.txt", mimeType: "text/plain", buffer: Buffer.from("Fragile ceramics") },
    ]);
    await page.locator('[data-testid="dossier-dropzone"]').evaluate(element => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(["Lift gate required"], "access-note.txt", { type: "text/plain" }));
      element.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer }));
      element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    });
    await page.getByRole("button", { name: "Upload ready files" }).click();
    await page.getByText("Temporary upload failure.").waitFor();
    const finalUploadKey = uploads[2]?.metadata.key;
    await page.locator(`[data-testid="upload-queue-${finalUploadKey}"]`).getByRole("status").filter({ hasText: "Saved" }).waitFor();
    const failedKey = uploads[0]?.metadata.key;
    assert.match(String(failedKey), /^[0-9a-f-]{36}$/i);
    assert.equal("provenance" in uploads[0].metadata, false, "browser never submits provenance fields");
    assert.equal(uploads.length, 3, "remaining files upload sequentially after an individual failure");
    assert.equal(uploads[0].metadata.fileName, "inventory.csv");
    assert.equal(uploads[1].metadata.fileName, "room-notes.txt");
    assert.equal(uploads[2].metadata.fileName, "access-note.txt", "dropzone accepts dropped files");
    assert.equal(uploads[0].metadata.expectedReviewVersion, 13);
    assert.equal(uploads[1].metadata.expectedReviewVersion, 13);
    assert.equal(uploads[2].metadata.expectedReviewVersion, 14, "each sequential upload carries the version returned by the prior success");
    assert.equal(uploads[0].bytes.toString(), "item,quantity\nbox,2", "request body is the original binary file, not JSON/base64");
    assert.equal(uploads[0].contentType, "application/octet-stream");
    await page.getByRole("button", { name: "Retry failed" }).click();
    await page.locator(`[data-testid="upload-queue-${failedKey}"]`).getByRole("status").filter({ hasText: "Saved" }).waitFor();
    assert.equal(uploads.length, 4, "retry sends only the failed file; saved files are not uploaded again");
    assert.equal(uploads[3].metadata.key, failedKey, "retry of the same retained file reuses its idempotency key");
    assert.equal(uploads[3].metadata.fileName, "inventory.csv");
    assert.equal(uploads[3].metadata.section, undefined, "the browser cannot choose a provenance section");
    assert.equal(uploads[3].metadata.expectedReviewVersion, 14, "the next retry retains the returned review version");
    assert.equal(uploads[0].metadata.mimeType, "text/csv");
    assert.equal(uploads[0].metadata.fileSize, Buffer.from("item,quantity\nbox,2").length);
    assert.equal(await page.getByRole("heading", { name: "Filter files" }).count(), 1, "filters have a separate heading from file capture");
    await page.locator('input[type="file"]').setInputFiles({ name: "conflict.txt", mimeType: "text/plain", buffer: Buffer.from("Review conflict") });
    await page.getByRole("button", { name: "Upload ready files" }).click();
    await page.getByText("Review changed; refresh and retry.").waitFor();
    const conflictKey = uploads[4].metadata.key;
    await page.waitForTimeout(100);
    assert.equal(uploads.length, 5, "version conflicts refresh but are never retried automatically");
    await page.getByRole("button", { name: "Retry failed" }).click();
    await page.locator('[data-testid^="upload-queue-"]').filter({ hasText: "conflict.txt" }).getByRole("status").filter({ hasText: "Saved" }).waitFor();
    assert.equal(uploads.length, 6);
    assert.equal(uploads[5].metadata.key, conflictKey, "a deliberate conflict retry keeps the original UUID");
    videoEnabled = true;
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Shared dossier" }).waitFor();
    const videoFile = async (name: string) => page.locator('input[type="file"]').setInputFiles({ name, mimeType: "video/mp4", buffer: oversizedVideo });
    await videoFile("walkthrough-large.mp4");
    const consent = page.getByLabel(/I consent to optimizing a copy of this video/);
    await consent.waitFor();
    const startVideo = page.getByRole("button", { name: "Start video upload" });
    assert.equal(await startVideo.isDisabled(), true, "large video needs explicit consent");
    await consent.check();
    await startVideo.click();
    await page.getByText("Processing video", { exact: true }).waitFor();
    assert.equal(await page.getByRole("progressbar", { name: "Video upload progress" }).count(), 0, "processing has no invented percentage");
    await page.getByText("Optimized, ready to save", { exact: true }).waitFor({ timeout: 6000 });
    await page.getByText(/Original 11\.0 MiB → optimized 3\.0 MiB/).waitFor();
    const firstVideoCreate = JSON.parse(videoRequests.find(request => request.method === "POST" && request.url.endsWith("/video"))!.body) as Record<string, unknown>;
    assert.equal(firstVideoCreate.fileName, "walkthrough-large.mp4");
    assert.equal(firstVideoCreate.mimeType, "video/mp4");
    assert.equal(firstVideoCreate.fileSize, oversizedVideo.length);
    assert.equal(firstVideoCreate.consent, true);
    assert.match(String(firstVideoCreate.key), /^[0-9a-f-]{36}$/i);
    assert.equal(firstVideoCreate.expectedReviewVersion, 13);
    const videoPut = videoRequests.find(request => request.method === "PUT")!;
    assert.equal(videoPut.headers["content-type"], "application/octet-stream");
    assert.equal(videoPut.headers["x-dossier-metadata"], "video");
    await page.getByRole("button", { name: "Save optimized video" }).click();
    await page.getByText("Optimized video saved", { exact: true }).waitFor();
    const commitRequest = videoRequests.find(request => request.url.endsWith("/commit"));
    assert.ok(commitRequest, "ready video commits only after the separate save action");
    assert.equal(JSON.parse(commitRequest.body).expectedReviewVersion, 13);
    assert.equal(videoRequests.filter(request => request.method === "DELETE").length, 0, "saved work is not cancelled");

    failVideoCreateOnce = true;
    await videoFile("retry-large.mp4");
    await page.getByLabel(/I consent to optimizing a copy of this video/).check();
    await page.getByRole("button", { name: "Start video upload" }).click();
    await page.getByText("Video session response was lost.").waitFor();
    const retryVideoKey = JSON.parse(videoRequests.filter(request => request.method === "POST" && request.url.endsWith("/video")).at(-1)!.body).key;
    await page.getByRole("button", { name: "Retry video" }).click();
    await page.getByText("Optimized, ready to save", { exact: true }).waitFor({ timeout: 6000 });
    const retryVideoCreates = videoRequests.filter(request => request.method === "POST" && request.url.endsWith("/video"));
    assert.equal(JSON.parse(retryVideoCreates.at(-1)!.body).key, retryVideoKey, "lost-response retry preserves the original UUID identity");

    await videoFile("cancel-large.mp4");
    await page.getByLabel(/I consent to optimizing a copy of this video/).last().check();
    await page.getByRole("button", { name: "Start video upload" }).last().click();
    await page.getByText("Processing video", { exact: true }).last().waitFor();
    await page.getByRole("button", { name: "Cancel video" }).last().click();
    await page.getByText("Upload cancelled", { exact: true }).waitFor();
    assert.equal(videoRequests.filter(request => request.method === "DELETE").length, 1, "cancel sends a same-origin JSON DELETE");
    await page.getByRole("tab", { name: "Documents", exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent === "Documents");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "Documents", exact: true }).waitFor();
    assert.equal(await page.getByRole("tab", { name: "Documents", exact: true }).getAttribute("aria-selected"), "true");
    assert.equal(reads.at(-1)?.searchParams.get("kind"), "documents");
    await page.getByRole("tab", { name: "Photos & videos", exact: true }).click();
    await page.getByRole("button", { name: /Advanced filters/ }).click();
    await page.getByRole("combobox", { name: "Type", exact: true }).click();
    const filtered = page.waitForRequest(request => new URL(request.url()).searchParams.get("type") === "image");
    await page.getByRole("option", { name: "Images", exact: true }).click();
    await filtered;
    assert.equal(reads.at(-1)?.searchParams.get("type"), "image");
    await page.getByText("No evidence in this view", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Select files" }).isVisible(), true,
      "empty filtered results never hide the upload surface");
    await page.keyboard.press("Tab");
    await page.setViewportSize({ width: 320, height: 780 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "dossier remains usable without horizontal overflow on a narrow screen");
    await page.goto(`http://127.0.0.1:${address.port}/?lang=es`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Expediente compartido" }).waitFor();
    await mkdir("generated-artifacts/dossier-screenshots", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/dossier-screenshots/mobile.jpg", fullPage: true });
    await page.locator("html").evaluate(element => { element.style.fontSize = "200%"; });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), JSON.stringify(await page.evaluate(() => [...document.querySelectorAll("*")].filter(e => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 5).map(e => e.outerHTML.slice(0, 450)))));

    await page.goto(`http://127.0.0.1:${address.port}/?service-review=1`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Shared dossier" }).waitFor();
    assert.equal(serviceReads[0]?.pathname, "/api/admin/services/service-fixture/dossier", "embedded review uses the service-scoped dossier endpoint");
    assert.equal(serviceReads[0]?.searchParams.get("offset"), "0");
    await page.getByTestId("dossier-item-service-generated-document").waitFor();
    await page.getByText("Nora Velasco", { exact: true }).waitFor();
    await page.getByText("Playback is unverified; download the original only.", { exact: true }).waitFor();
    const generatedItem = page.getByTestId("dossier-item-service-generated-document");
    await generatedItem.locator("details summary").click();
    await generatedItem.getByText("final_offer · generated-1", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("dossier-item-service-video-verified").getByRole("link", { name: "Open source record" }).getAttribute("href"), "/admin/dashboard/services/service-fixture");
    assert.equal(await page.getByTestId("dossier-item-service-video-verified").locator("video").count(), 0, "video player is absent before explicit action");
    assert.equal(mediaRequests.length, 0, "no media URL is requested before an explicit playback action");
    assert.match(await page.getByRole("link", { name: "Download" }).first().getAttribute("href") || "", /download=1/);
    await page.screenshot({ path: "generated-artifacts/dossier-screenshots/service-review.jpg", fullPage: true });

    await page.getByRole("button", { name: "Next" }).click();
    await page.getByTestId("dossier-item-service-page-two").waitFor();
    assert.equal(serviceReads.at(-1)?.searchParams.get("offset"), "6");
    await page.getByRole("button", { name: "Previous" }).click();
    await page.getByTestId("dossier-item-service-video-verified").waitFor();

    await page.getByRole("button", { name: "Load player" }).click();
    const player = page.getByTestId("dossier-item-service-video-verified").locator("video");
    await player.waitFor();
    assert.equal(await player.getAttribute("preload"), "none");
    assert.equal(await player.getAttribute("autoplay"), null);
    assert.match(await player.getAttribute("src") || "", /service-verified-video/);
    await player.evaluate(element => (element as HTMLVideoElement).play());
    await page.waitForFunction(() => (document.querySelector("video")?.currentTime || 0) > 0);
    assert.ok(mediaRequests.length > 0, "explicit playback fetches actual video bytes");
    await player.evaluate(element => element.dispatchEvent(new Event("error")));
    await page.getByText("This video could not be played. Download the original file.", { exact: true }).waitFor();

    await page.getByRole("button", { name: /Advanced filters/ }).click();
    await page.getByRole("combobox", { name: "Type", exact: true }).click();
    await page.getByRole("option", { name: "Videos", exact: true }).click();
    await page.getByTestId("dossier-item-service-video-historical").waitFor();
    assert.equal(serviceReads.at(-1)?.searchParams.get("type"), "video");
    await page.getByRole("button", { name: "Activity & history", exact: true }).click();
    assert.equal(new URL(page.url()).hash, "#activity-history", "history CTA delegates to the authorized full-history navigation");
    await page.getByRole("button", { name: "Reset filters" }).click();
    await page.getByTestId("dossier-item-service-generated-document").waitFor();
    for (const [state, text] of [
      ["storage", "Some history is unavailable"],
      ["restricted", "Your current access does not allow reading these sources"],
      ["source", "These sources could not be read"],
      ["denied", "Service read access required"],
      ["error", "The dossier could not be read"],
      ["empty", "No evidence in this view"],
    ]) {
      serviceState = state;
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByText(text, { exact: false }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Select files" }).count(), 0, "compact review remains read-only in every state");
      assert.equal(await page.getByRole("button", { name: "Activity & history", exact: true }).isVisible(), true);
    }
  } finally {
    await browser?.close();
    await vite.close();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
