import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";
import tailwindcss from "@tailwindcss/vite";
import { manualActivityCommand } from "@shared/quoteManualActivity";

test("quote activity can explicitly link follow-up evidence without opening an unscoped inbox", { timeout: 180_000 }, async () => {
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
  app.get("/api/admin/quotes/activity-fixture/manual-activities", (_req, res) => res.json({
    canManage: true,
    customerId: "22222222-2222-4222-8222-222222222222",
    activities: [],
    followupAttempts: [{ id: "11111111-1111-4111-8111-111111111111", channel: "phone", outcome: "contacted", offerRevisionId: "revision-fixture", evidenceReference: "call-note-14", createdAt: "2025-01-02T12:00:00.000Z" }],
  }));
  app.post("/api/admin/quotes/activity-fixture/manual-activities", express.json(), (req, res) => {
    const parsed = manualActivityCommand.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.message });
    submitted.push(req.body);
    res.json({ activity: { id: "recorded-fixture" } });
  });
  app.use(vite.middlewares);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await page.getByText("Recorded activity", { exact: true }).waitFor();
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
    await page.getByText("Recorded activity", { exact: true }).waitFor();
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
