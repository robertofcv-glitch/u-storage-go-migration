import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createVite } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright";
import { PREPARATION_ITEMS } from "@shared/servicePreparation";

test("real preparation controls support ES/EN dual approvals, explicit evidence, execution and permission boundaries", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "service-preparation-browser-"));
  const vite = await createVite({ configFile: false, root: path.resolve("client"), cacheDir: path.join(directory, "cache"),
    plugins: [react(), tailwindcss()], css: { postcss: { plugins: [] } },
    optimizeDeps: { noDiscovery: true, include: ["react", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime",
      "@tanstack/react-query", "@radix-ui/react-slot", "class-variance-authority", "clsx", "tailwind-merge",
      "@radix-ui/react-select", "@radix-ui/react-popover", "@radix-ui/react-dialog", "cmdk", "react-i18next"] },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: false }, appType: "custom" });
  const app = express();
  app.get("/__service-preparation", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/servicePreparationBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  const attempts: any[] = [];
  let detail: any;
  const reset = () => { detail = { stage: "preparing", preparation: { version: 0, ready: false, nextResponsibleTeam: "operations",
    teams: Object.fromEntries(["operations", "cx"].map(team => [team, { items: {}, blockers: [...PREPARATION_ITEMS[team as "operations" | "cx"]].map(i => `preparation:${i}`), approval: null, valid: false }])) } }; };
  await page.route("**/api/**", async route => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: detail });
    const body = req.postDataJSON(); attempts.push(body);
    assert.equal(body.expectedVersion, detail.preparation.version);
    assert.ok(body.key.length > 8);
    const team = body.command.endsWith("_cx") ? "cx" : "operations";
    if (body.command.startsWith("edit_")) {
      Object.assign(detail.preparation.teams[team].items, body.items);
      detail.preparation.teams[team].blockers = PREPARATION_ITEMS[team].filter(k => !detail.preparation.teams[team].items[k]).map(k => `preparation:${k}`);
    } else if (body.command.startsWith("approve_")) {
      detail.preparation.teams[team].valid = true;
      detail.preparation.teams[team].approval = { actorId: "synthetic-staff", at: "2026-10-25T12:00:00Z", evidenceReference: body.evidenceReference };
      detail.preparation.ready = detail.preparation.teams.operations.valid && detail.preparation.teams.cx.valid;
      if (detail.preparation.ready) detail.stage = "ready_for_service";
    } else if (body.command === "depart") detail.stage = "en_route";
    else if (body.command === "start") detail.stage = "in_progress";
    else if (body.command === "perform") {
      detail.stage = "service_performed";
      detail.completion = { actorId: "synthetic-staff", completedAt: "2026-10-25T14:00:00Z", ...body };
    }
    detail.preparation.version++;
    return route.fulfill({ json: { version: detail.preparation.version } });
  });
  try {
    for (const lang of ["es", "en"]) {
      reset();
      await page.setViewportSize(lang === "es" ? { width: 390, height: 844 } : { width: 1280, height: 900 });
      await page.goto(`${origin}/__service-preparation?lang=${lang}`);
      await page.getByTestId("service-preparation").waitFor();
      for (const team of ["operations", "cx"] as const) {
        const section = page.getByTestId(`preparation-${team}`);
        for (const item of PREPARATION_ITEMS[team]) {
          await section.getByLabel(`${item} evidence`, { exact: true }).fill(`synthetic:${item}`);
          const fieldset = section.getByLabel(`${item} evidence`, { exact: true }).locator("xpath=ancestor::fieldset");
          const revision = detail.preparation.version + 1;
          await fieldset.getByRole("button").click();
          await page.locator(`[data-testid="service-preparation"][data-revision="${revision}"]`).waitFor();
        }
        await page.getByLabel("approval execution reference").fill("synthetic-explicit-approval");
        await section.getByRole("button", { name: lang === "es" ? /Aprobar preparación/ : /Approve .* preparation/ }).click();
        await section.getByText(lang === "es" ? "Aprobación vigente" : "Current approval", { exact: true }).waitFor();
      }
      for (const command of ["depart", "start", "perform"]) {
        await page.getByLabel("approval execution reference").fill(`synthetic:${command}`);
        if (command === "perform") await page.getByLabel("completion outstanding items").fill("CX follow-up");
        const name = command === "depart" ? (lang === "es" ? "Registrar salida real" : "Record actual departure") :
          command === "start" ? (lang === "es" ? "Registrar inicio real" : "Record actual start") :
            (lang === "es" ? "Registrar servicio realizado" : "Record physical completion");
        await page.getByRole("button", { name, exact: true }).click();
        await page.getByRole("button", { name, exact: true }).waitFor({ state: "hidden" });
      }
      await page.getByTestId("physical-completion").waitFor();
      assert.match(await page.getByTestId("physical-completion").innerText(), /CX follow-up/);
      assert.ok((await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)), "mobile layout must not overflow");
    }
    for (const role of ["ops", "cx", "finance"]) {
      reset(); await page.goto(`${origin}/__service-preparation?role=${role}`);
      await page.getByTestId("service-preparation").waitFor();
      assert.equal(await page.getByLabel("customer_contact evidence", { exact: true }).isEnabled(), role === "cx");
      assert.equal(await page.getByLabel("equipment evidence", { exact: true }).isEnabled(), role === "ops");
      if (role === "finance") assert.equal(await page.getByRole("button").count(), 0);
    }
    assert.equal(attempts.filter(a => a.command === "perform").length, 2);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await new Promise<void>(resolve => server.close(() => resolve())); await vite.close(); await rm(directory, { recursive: true, force: true }); }
});
