import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";

const profile = {
  personnel: { id: "person-21", name: "Raúl Castillo", role: "driver", isActive: true },
  membership: { id: "membership-operative", role: "operative", status: "active" },
};
const job = {
  id: "assignment-17",
  serviceId: "service-39",
  startsAt: "2099-08-13T16:00:00.000Z",
  endsAt: "2099-08-13T19:00:00.000Z",
  originAddress: "Av. Reforma 120, Ciudad de México",
  destinationAddress: "Calle Norte 18, Ciudad de México",
  serviceTimezone: "America/Mexico_City",
};

test("operative assigned-job views render list, detail, empty and denied states in ES/EN mobile", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "partner-operational-browser-"));
  const app = express();
  const server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const fixturePath = path.resolve("client/src/pages/mover/OperationalJobs.browser.fixture.tsx");
  const vite = await createVite({
    configFile: false,
    root: process.cwd(),
    cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default()],
    resolve: { alias: [
      { find: "@/contexts/PartnerCompanyContext", replacement: path.resolve("client/src/pages/mover/OperationalJobs.browser.context.ts") },
      { find: "@/components/layout/DashboardLayout", replacement: path.resolve("client/src/pages/mover/OperationalJobs.browser.layout.tsx") },
      { find: "@shared", replacement: path.resolve("shared") },
      { find: "@", replacement: path.resolve("client/src") },
    ] },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } },
    appType: "custom",
  });
  app.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api/") || !req.headers.accept?.includes("text/html")) return next();
    void vite.transformIndexHtml(req.path, `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${fixturePath}"></script></body></html>`)
      .then(html => res.type("html").send(html))
      .catch(next);
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    let mode: "list" | "empty" | "denied" = "list";
    await page.route("**/api/partner/operational/profile", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(profile) }));
    await page.route("**/api/partner/operational/jobs**", route => {
      const pathName = new URL(route.request().url()).pathname;
      if (pathName.endsWith(`/jobs/${job.id}`)) {
        return mode === "denied"
          ? route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ message: "Not assigned" }) })
          : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ job }) });
      }
      if (mode === "denied") return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ message: "Access revoked" }) });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ jobs: mode === "empty" ? [] : [job] }) });
    });
    const base = `http://127.0.0.1:${address.port}`;

    await page.goto(`${base}/mover/dashboard/my-jobs?language=en`);
    await page.getByRole("heading", { name: "My jobs" }).waitFor();
    await page.getByText("Assigned job · service-39", { exact: true }).waitFor();
    await page.getByText("Raúl Castillo").waitFor();
    assert.equal(await page.getByText("Av. Reforma 120, Ciudad de México → Calle Norte 18, Ciudad de México").count(), 1);
    assert.equal(await page.locator("body").evaluate(node => node.scrollWidth <= window.innerWidth), true, "English mobile jobs layout should not overflow");

    await page.goto(`${base}/mover/dashboard/my-jobs/${job.id}?language=es`);
    await page.getByRole("heading", { name: "Trabajo · service-39" }).waitFor();
    await page.getByText("Origen", { exact: true }).waitFor();
    await page.getByText("Destino", { exact: true }).waitFor();
    assert.equal(await page.getByText("Av. Reforma 120, Ciudad de México").count(), 1);
    assert.equal(await page.locator("body").evaluate(node => node.scrollWidth <= window.innerWidth), true, "Spanish mobile detail should not overflow");

    mode = "empty";
    await page.goto(`${base}/mover/dashboard/my-jobs?language=es`);
    await page.getByText("Todavía no tienes trabajos asignados").waitFor();
    assert.equal(await page.getByText("service-39", { exact: true }).count(), 0);
    await page.getByText("No se muestran otros trabajos de la empresa.").waitFor();

    mode = "denied";
    await page.goto(`${base}/mover/dashboard/my-jobs/${job.id}?language=en`);
    await page.getByText("This job is unavailable or is no longer assigned to you.").waitFor();
    assert.equal(await page.getByText("Av. Reforma 120, Ciudad de México").count(), 0, "a denied/refetched detail never renders stale job data");
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
