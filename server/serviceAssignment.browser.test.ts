import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import { chromium } from "playwright";
import { selectPlatformOption } from "./testSupport/platformSelect";

test("service fulfillment omits commercial editing, scopes actual units, retains exact retry and saved state", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "service-assignment-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"),
    optimizeDeps: { entries: [path.resolve("server/testSupport/sourcingBrowser.tsx")] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/sourcingBrowser.tsx")}"></script></body></html>`)));
  app.get("/schedule", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/serviceFleetScheduleBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext(), page = await context.newPage();
  const errors: string[] = [], commands: any[] = [];
  page.on("pageerror", e => errors.push(e.message));
  let version = 0, selection: any = null, failUncertain = true, unavailable = false;
  let savedSchedule: any = null;
  const start = "2038-04-01T15:00:00.000Z";
  await context.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url()), p = url.pathname;
    if (p === "/api/admin/operations/partners/a/resources/capabilities") return route.fulfill({ json: { canManage: true } });
    if (p === "/api/admin/operations/partners/a/resources/fleet") return route.fulfill({ json: [
      { id: "a-van", name: "Alpha actual van", isActive: true, availabilityRevision: savedSchedule ? 1 : 0, availabilityPattern: savedSchedule },
    ] });
    if (p.endsWith("/a/resources/fleet/a-van/schedule/preview")) {
      assert.equal(request.postDataJSON().expectedCompanyId, "a");
      return route.fulfill({ json: { revision: 0, commitments: [], after: [{ startsAt: start, endsAt: "2038-04-01T18:00:00Z" }] } });
    }
    if (p.endsWith("/a/resources/fleet/a-van/schedule")) {
      const body = request.postDataJSON();
      assert.equal(body.expectedCompanyId, "a"); assert.equal(body.expectedRevision, 0); assert.equal(body.confirmed, true);
      savedSchedule = body.pattern;
      return route.fulfill({ json: { id: "a-van", availabilityRevision: 1, availabilityPattern: savedSchedule } });
    }
    if (p === "/api/admin/quotes/synthetic/sourcing") return route.fulfill({ json: {
      route: "manual", version: 1, reviewVersion: 1, commercialVersion: 1, enabled: true, editable: true,
      current: null, history: [], readiness: [], holdsEnabled: false, state: "mover_pending",
      routeChoice: { canChange: false, blocker: "Existing operational work requires Operations resolution", blockers: {} },
      fulfillment: { serviceId: "service", offerRevisionId: "offer", startsAt: start, timezone: "America/Mexico_City" },
    } });
    if (p.endsWith("/sourcing/partners")) return route.fulfill({ json: { partners: [
      { id: "a", companyName: "Socio Alpha", operatingTimezone: "America/Mexico_City", eligibleDirectAllocation: true },
      { id: "b", companyName: "Socio Beta", operatingTimezone: "America/Mexico_City", eligibleDirectAllocation: true },
    ] } });
    if (p === "/api/admin/dispatch/fleet") return route.fulfill({ json: [
      { vehicle: { id: "a-van", moverProfileId: "a", name: "Alpha actual van", isActive: true } },
      { vehicle: { id: "b-van", moverProfileId: "b", name: "Beta actual van", isActive: true } },
      { vehicle: { id: "a-inactive", moverProfileId: "a", name: "Alpha inactive van", isActive: false } },
    ] });
    if (p.endsWith("/vehicle-selection") && request.method() === "GET") return route.fulfill({ json: {
      version, selection, canSelect: true, vehicleIssues: [], sizeRequirements: [], vehicleTrucks: [],
    } });
    if (p.endsWith("/vehicle-selection") && request.method() === "POST") {
      const body = request.postDataJSON(); commands.push(body);
      if (failUncertain) { failUncertain = false; return route.fulfill({ status: 503, json: { message: "Synthetic uncertain save" } }); }
      if (unavailable) return route.fulfill({ status: 409, json: { message: "Vehicles unavailable including buffers" } });
      assert.equal(body.vehicleIds.length, 1);
      assert.equal(body.vehicleIds[0], `${body.moverProfileId}-van`);
      selection = { ...body, actorId: "cx-actor", at: "2038-01-01T00:00:00Z", jobKey: "job" };
      version++;
      return route.fulfill({ json: { version, selection, canSelect: true } });
    }
    if (p.endsWith("/sourcing/suitability")) return route.fulfill({ status: 503, json: { message: "Synthetic capacity unavailable" } });
    throw new Error(`Unexpected preparation request: ${request.method()} ${p}`);
  });
  try {
    await page.goto(`http://127.0.0.1:${(server.address() as any).port}/?mode=service`);
    const panel = page.getByTestId("operations-vehicle-selection");
    await panel.waitFor();
    assert.equal(await page.getByTestId("sourcing-route-choice").count(), 0);
    assert.equal(await page.getByText("Existing operational work requires Operations resolution", { exact: true }).count(), 0);
    await selectPlatformOption(panel.getByRole("combobox", { name: "Mover", exact: true }), "a");
    await panel.getByText("Alpha actual van", { exact: true }).waitFor();
    assert.equal(await panel.getByText("Beta actual van", { exact: true }).count(), 0);
    assert.equal(await panel.getByLabel("Alpha inactive van", { exact: false }).isDisabled(), true);
    await panel.getByLabel("Alpha actual van", { exact: false }).check();
    await selectPlatformOption(panel.getByRole("combobox", { name: "Mover", exact: true }), "b");
    await panel.getByText("Beta actual van", { exact: true }).waitFor();
    assert.equal(await panel.getByText("Alpha actual van", { exact: true }).count(), 0);
    assert.equal(await panel.getByLabel("Beta actual van", { exact: false }).isChecked(), false);
    await panel.getByLabel("Beta actual van", { exact: false }).check();
    const dates = panel.locator('input[type="datetime-local"]');
    assert.equal(await dates.nth(0).inputValue(), "2038-04-01T09:00");
    await dates.nth(1).fill("2038-04-01T12:00");
    await panel.getByRole("textbox").last().fill("Exact Beta van, shared CX preparation");
    await panel.getByRole("button", { name: "Validate vehicles", exact: true }).click();
    await panel.getByText("Synthetic uncertain save", { exact: false }).first().waitFor();
    await panel.getByRole("button", { name: "Retry same selection", exact: true }).last().click();
    await panel.getByText("Saved vehicles", { exact: false }).waitFor();
    assert.deepEqual(commands[0], commands[1]);
    assert.equal(selection.actorId, "cx-actor");
    unavailable = true;
    await selectPlatformOption(panel.getByRole("combobox", { name: "Mover", exact: true }), "a");
    await panel.getByLabel("Alpha actual van", { exact: false }).check();
    await dates.nth(1).fill("2038-04-01T12:00");
    await panel.getByRole("button", { name: "Validate vehicles", exact: true }).click();
    await panel.getByText("Vehicles unavailable including buffers", { exact: false }).waitFor();
    assert.equal(await panel.getByLabel("Alpha actual van", { exact: false }).isChecked(), true);
    assert.equal(selection.moverProfileId, "b", "a failed validation cannot overwrite the saved company's units");
    await page.reload();
    await selectPlatformOption(panel.getByRole("combobox", { name: "Mover", exact: true }), "b");
    await panel.getByText("Saved vehicles", { exact: false }).waitFor();
    assert.equal(await panel.getByText("b-van", { exact: true }).count(), 1);
    await page.goto(`http://127.0.0.1:${(server.address() as any).port}/schedule`);
    const schedulePanel = page.getByTestId("company-fleet-schedule");
    await selectPlatformOption(schedulePanel.getByRole("combobox", { name: "Vehicle", exact: true }), "a-van");
    await selectPlatformOption(schedulePanel.getByRole("combobox", { name: "Baseline", exact: true }), "available");
    await schedulePanel.getByRole("button", { name: "Preview schedule", exact: true }).click();
    await schedulePanel.getByRole("button", { name: "Save schedule", exact: true }).click();
    await schedulePanel.getByText("Schedule saved. Effective availability refreshed.", { exact: true }).waitFor();
    assert.equal(savedSchedule.baseline, "available");
    await page.reload();
    await selectPlatformOption(schedulePanel.getByRole("combobox", { name: "Vehicle", exact: true }), "a-van");
    assert.match(await schedulePanel.innerText(), /"baseline":"available"/);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Synthetic service assignment screen", await page.locator("body").innerText(), errors);
    throw error;
  } finally {
    await context.close(); await browser.close(); await vite.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
