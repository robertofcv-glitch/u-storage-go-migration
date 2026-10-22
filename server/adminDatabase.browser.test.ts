import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { getTableMetadata } from "../shared/tableMetadata";

test("database browser distinguishes records, empty results and failed requests", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "admin-database-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false,
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    esbuild: { jsx: "automatic" },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: false }, appType: "custom",
    plugins: [{
      name: "isolated-database-layout", enforce: "pre",
      resolveId(source) { if (source === "@/components/layout/DashboardLayout") return "\0test-database-layout"; },
      load(id) { if (id === "\0test-database-layout" || id.includes("/components/layout/DashboardLayout.")) return "export function DashboardLayout({children}) { return children; }"; },
    }],
  });
  app.get("/database-test", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/adminDatabaseBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const metadata = getTableMetadata("users")!;
  try {
    for (const scenario of ["records", "empty", "rows-error", "metadata-error", "counts-error"]) {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/api/admin/db/tables**", async route => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname.endsWith("/metadata")) return route.fulfill(scenario === "metadata-error"
          ? { status: 500, json: { message: "Synthetic metadata failure" } } : { json: { metadata } });
        if (pathname.endsWith("/rows")) return route.fulfill(scenario === "rows-error"
          ? { status: 500, json: { message: "Synthetic row failure" } }
          : { json: { rows: scenario === "empty" ? [] : [{ id: "synthetic", email: "fixture@example.test" }], total: scenario === "empty" ? 0 : 1 } });
        return route.fulfill(scenario === "counts-error" ? { status: 500, json: { message: "Synthetic counts failure" } }
          : { json: { tables: [{ ...metadata, category: "users", rowCount: 1 }] } });
      });
      await page.goto(`http://127.0.0.1:${address.port}/database-test`);
      try { await page.getByTestId("btn-table-users").click({ timeout: 15_000 }); }
      catch (error) { throw new Error(`Database fixture failed: ${JSON.stringify(errors)}; ${(await page.locator("body").innerText()).slice(0, 1000)}`, { cause: error }); }
      if (scenario === "rows-error" || scenario === "metadata-error") {
        await page.getByRole("alert").waitFor();
        assert.equal(await page.getByText("No hay datos", { exact: true }).count(), 0);
        await page.getByRole("button", { name: "Volver a intentar", exact: true }).waitFor();
      } else if (scenario === "empty") {
        await page.getByText("No hay datos", { exact: true }).waitFor();
      } else {
        await page.getByText("fixture@example.test", { exact: true }).waitFor();
        if (scenario === "counts-error") await page.getByRole("alert").waitFor();
      }
      await page.close();
    }
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
