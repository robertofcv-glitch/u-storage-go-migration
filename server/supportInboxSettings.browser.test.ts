import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import { chromium } from "playwright";
import react from "@vitejs/plugin-react";

test("opening owner inbox settings in production-only preview never queries Gmail metadata", { timeout: 90000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "support-settings-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ configFile: false, root: path.resolve("client"), plugins: [react()],
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.use(async (req, res, next) => {
    if (!req.headers.accept?.includes("text/html")) return next();
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/supportInboxSettingsBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  try {
    for (const lang of ["en", "es"]) {
      const page = await browser.newPage();
      const errors: string[] = [], requests: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/api/**", route => {
        requests.push(new URL(route.request().url()).pathname);
        return route.fulfill({ status: 500, json: { message: "No preview provider requests allowed" } });
      });
      await page.goto(`http://127.0.0.1:${(server.address() as any).port}/?lang=${lang}`);
      await page.getByRole("status").filter({ hasText: lang === "en" ? "does not query Gmail" : "no consulta Gmail" }).waitFor();
      await page.getByRole("button", { name: lang === "en" ? "Close settings" : "Cerrar configuración" }).waitFor();
      assert.equal(await page.getByRole("combobox").count(), 0);
      assert.deepEqual(requests, []);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
