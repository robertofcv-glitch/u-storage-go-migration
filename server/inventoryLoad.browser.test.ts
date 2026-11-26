import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";

test("Clara capture strips hidden load fields and clears an estimate when configured calculation is unavailable", { timeout: 120000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "inventory-load-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "cache"), optimizeDeps: {
    entries: [path.resolve("server/testSupport/inventoryLoadBrowser.tsx")],
  }, server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/__inventory-load", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/inventoryLoadBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    const errors: string[] = [], unexpected: string[] = [], requests: any[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.hostname !== "127.0.0.1") { unexpected.push(url.hostname); return route.abort(); }
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname === "/api/clara/config") return route.fulfill({ json: {
        availability: "ready", greeting: "Hello", greetingEs: "Hola",
      } });
      if (url.pathname === "/api/clara/chat") {
        requests.push(route.request().postDataJSON());
        return route.fulfill({ json: requests.length === 1 ? {
          response: "First reply", newItems: [{ name: "Chair", category: "chairs", room: "sala", quantity: 2,
            estimatedWeightKg: 1000, estimatedVolumeM3: .0001, measuredLengthM: .1 }],
          estimatedCost: { low: 1000, high: 1300, currency: "MXN" },
          truckRecommendation: { totalWeightKg: 10, recommendedTruck: "Fixture", truckCount: 1, includedMovers: 2, estimatedHours: 3 },
        } : {
          response: "Second reply", newItems: [], estimatedCost: null, truckRecommendation: null,
          estimateUnavailable: { code: "ESTIMATE_LOAD_UNAVAILABLE", message: "Configured load unavailable" },
        } });
      }
      return route.fulfill({ json: [] });
    });
    const address = server.address() as { port: number };
    await page.goto(`http://127.0.0.1:${address.port}/__inventory-load`);
    const input = page.getByTestId("input-chat-message");
    await input.fill("Add two chairs"); await input.press("Enter");
    await page.getByText("First reply", { exact: true }).waitFor();
    const captured = JSON.parse((await page.getByTestId("captured-items").textContent())!);
    assert.equal(captured[0].quantity, 2);
    assert.equal(captured[0].estimatedWeightKg, undefined);
    assert.equal(captured[0].estimatedVolumeM3, undefined);
    assert.equal(captured[0].measuredLengthM, undefined);
    await page.waitForFunction(() => document.querySelector('[data-testid="captured-estimate"]')?.textContent?.includes("1000"));
    await input.fill("Check again"); await input.press("Enter");
    await page.getByText("Second reply", { exact: true }).waitFor();
    await page.getByText("Configured load unavailable", { exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('[data-testid="captured-estimate"]')?.textContent === "null");
    assert.equal(requests[1].inventory[0].estimatedWeightKg, undefined);
    assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
