import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

test("real bilingual wizard retains exact selected measurements through save and final submission", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "storage-area-wizard-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    // Browser-only fixture, without preview overlay or app metadata plugins.
    // The manually loaded Vite client needs its websocket on this test server.
    configFile: false,
    root: path.resolve("client"),
    plugins: [react(), tailwindcss()],
    css: { postcss: { plugins: [] } },
    cacheDir: path.join(directory, "cache"),
    resolve: { alias: [
      { find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") },
      { find: "@", replacement: path.resolve("client/src") },
      { find: "@shared", replacement: path.resolve("shared") },
      { find: "@assets", replacement: path.resolve("attached_assets") },
    ] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  try {
    const { code, output } = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
      const child = spawn(process.execPath, ["scripts/test-storage-area-ui.mjs"], {
        env: { ...process.env, TEST_BASE_URL: `http://127.0.0.1:${address.port}` },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let output = "";
      child.stdout.on("data", chunk => { output += chunk; });
      child.stderr.on("data", chunk => { output += chunk; });
      const timeout = setTimeout(() => child.kill("SIGKILL"), 100_000);
      child.on("error", error => { clearTimeout(timeout); reject(error); });
      child.on("close", code => { clearTimeout(timeout); resolve({ code, output }); });
    });
    assert.equal(code, 0, output);
    assert.match(output, /Storage area: es cards/);
    assert.match(output, /Storage area: en cards/);
  } finally {
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
