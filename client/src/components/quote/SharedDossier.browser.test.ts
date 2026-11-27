import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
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
    const reads: URL[] = [];
    await page.route("**/api/admin/quotes/dossier-fixture/dossier**", async route => {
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
      } });
    });
    await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Shared dossier" }).waitFor();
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
    await page.getByRole("tab", { name: "Documents", exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent === "Documents");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "Documents", exact: true }).waitFor();
    assert.equal(await page.getByRole("tab", { name: "Documents", exact: true }).getAttribute("aria-selected"), "true");
    assert.equal(reads.at(-1)?.searchParams.get("kind"), "documents");
    await page.getByRole("tab", { name: "Photos & files", exact: true }).click();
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
  } finally {
    await browser?.close();
    await vite.close();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
