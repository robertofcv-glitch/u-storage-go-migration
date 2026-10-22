import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import type { OpportunityTimeline, TimelineEvent } from "@shared/opportunityTimeline";

test("actual opportunity timeline: both languages, mobile, loading/error/partial/empty, refresh without losing context", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "timeline-browser-"));
  const app = express();
  const server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false, cacheDir: path.join(directory, "cache"),
    root: path.resolve("client"), css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/",
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/opportunityTimelineBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const sources: OpportunityTimeline["sources"] = { activity: "ok", history: "ok", audit: "ok", platform: "ok", actors: "ok" };
  const events: TimelineEvent[] = Array.from({ length: 16 }, (_, n) => ({
    id: `event-${n}`, occurredAt: new Date(Date.UTC(2026, 9, 20, 10, 0, 16 - n)).toISOString(),
    actor: { kind: n === 0 ? "staff" : n === 1 ? "partner" : "customer", name: `Fixture actor ${n}`, availability: "resolved" },
    title: { en: `Recorded action ${n}`, es: `Acción registrada ${n}` },
    details: [{ en: "New → In review", es: "Nueva → En revisión" }], category: n === 0 ? "commercial" : "activity", sources: [],
  }));
  let response: OpportunityTimeline = { events, sources };
  let failed = false;
  let requests = 0;
  let hold: (() => void) | null = null;
  try {
    for (const lang of ["en", "es"]) for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 850 } });
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/api/admin/quotes/fixture/timeline", async route => {
        requests++;
        if (hold) await new Promise<void>(resolve => { hold = resolve; });
        await route.fulfill({ status: failed ? 503 : 200, json: failed ? { message: "Fixture unavailable" } : response });
      });
      response = { events, sources };
      failed = false;
      await page.goto(`http://127.0.0.1:${address.port}/?lang=${lang}`);
      await page.getByTestId("timeline-event-event-0").waitFor();
      assert.ok(await page.getByText("Fixture actor 0", { exact: true }).isVisible());
      assert.ok(await page.getByText(lang === "es" ? "Nueva → En revisión" : "New → In review", { exact: true }).first().isVisible());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no horizontal overflow");
      const list = page.locator("ol");
      await list.evaluate(element => { element.scrollTop = 230; });
      const scroll = await list.evaluate(element => element.scrollTop);
      const before = requests;
      await page.getByRole("button", { name: "Unrelated mutation", exact: true }).click();
      await page.waitForTimeout(180);
      assert.equal(requests, before, "unrelated quote updates must not refetch");
      response = { events: [{ ...events[0], id: "new-event", title: { en: "Newly recorded event", es: "Evento nuevo" } }, ...events], sources };
      await page.getByRole("button", { name: "Fixture mutation", exact: true }).click();
      await page.getByTestId("timeline-event-new-event").waitFor({ state: "attached" });
      assert.ok(await list.evaluate(element => element.scrollTop) >= scroll, "refresh retains timeline scroll context");
      response = { events: [events[0], { ...events[1], actor: { kind: "user", name: null, availability: "unavailable" } }], sources: { ...sources, audit: "unavailable" } };
      await page.getByRole("button", { name: lang === "es" ? "Actualizar" : "Refresh", exact: true }).click();
      await page.getByText(lang === "es" ? "Historial parcial" : "Partial history", { exact: true }).waitFor();
      await page.getByText(lang === "es" ? "Usuario eliminado o no disponible" : "Deleted or unavailable user", { exact: true }).waitFor();
      failed = true;
      await page.getByRole("button", { name: lang === "es" ? "Actualizar" : "Refresh", exact: true }).click();
      await page.getByText("Fixture unavailable").waitFor();
      assert.ok(await page.getByTestId("timeline-event-event-0").isVisible(), "background failure preserves previous activity");
      failed = false;
      response = { events: [], sources };
      await page.getByRole("button", { name: lang === "es" ? "Actualizar" : "Refresh", exact: true }).click();
      await page.getByText(lang === "es" ? "Todavía no hay actividad" : "No activity yet", { exact: true }).waitFor();
      failed = true;
      await page.reload();
      await page.getByRole("alert").waitFor();
      assert.equal(await page.locator("ol").count(), 0);
      failed = false;
      response = { events, sources };
      await page.getByRole("button", { name: lang === "es" ? "Reintentar" : "Try again", exact: true }).click();
      await page.getByTestId("timeline-event-event-0").waitFor();
      hold = () => {};
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByLabel(lang === "es" ? "Cargando actividad" : "Loading activity").waitFor();
      const release = hold as (() => void) | null;
      hold = null;
      release?.();
      await page.getByTestId("timeline-event-event-0").waitFor();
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
