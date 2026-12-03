import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";
import { PLATFORM_CAPABILITIES as C } from "@shared/platformAdmin";

test("final service actual trucks support mixed records, exact retries, correction conflicts and read-only history", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "actual-trucks-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"),
    optimizeDeps: { entries: [path.resolve("server/testSupport/paidHandoffBrowser.tsx")] },
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/admin/dashboard/services/actual", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/paidHandoffBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors: string[] = [], writes: any[] = [];
  page.on("pageerror", e => errors.push(e.message));
  let permissions: string[] = [C.SERVICE_READ, C.SERVICE_CX_PREPARE], ambiguous = true, conflict = false, unavailable = false;
  let record: any = { version: 0, trucks: [], history: [] };
  const receipts = new Map<string, any>();
  const vehicle = { vehicleId: "platform-van", moverProfileId: "partner", name: "Saved fleet van", licensePlate: "SYN-002",
    companyName: "Platform partner", truckType: "Box truck" };
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic" } });
    if (!p.startsWith("/api/")) return url.origin === origin ? route.continue() : route.abort();
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "synthetic-cx", fullName: "Synthetic recorder",
      roles: [{ role: "admin" }], activePlatformRole: "fixture-cx", effectivePermissions: permissions } } });
    if (p === "/api/admin/services/actual" && req.method() === "GET") return route.fulfill({ json: {
      service: { id: "actual", quoteId: "source", serviceNumber: "USG-HISTORICAL", stage: "closed", snapshot: {
        contact: { name: "Synthetic client" }, commercialTerms: { amount: "1000", currency: "MXN", snapshot: { quote: {} } },
      } }, ...(!unavailable ? { actualTrucks: record } : {}),
      timeline: [], unavailable: [], resources: [], checklist: [], quote: { id: "source" },
    } });
    if (p.endsWith("/actual-trucks/fleet")) {
      assert.equal(req.method(), "GET");
      return route.fulfill({ json: { vehicles: [vehicle] } });
    }
    if (p.endsWith("/partner-workspace")) return route.fulfill({ status: 404, json: { message: "No platform assignment" } });
    if (req.method() !== "GET") {
      writes.push({ path: p, body: req.postDataJSON() });
      assert.equal(p, "/api/admin/services/actual/actual-trucks", "truck recording must not mutate any workflow or finance endpoint");
      const body = req.postDataJSON();
      if (conflict) {
        conflict = false; record = { ...record, version: record.version + 1 };
        return route.fulfill({ status: 409, json: { message: "Actual truck record changed" } });
      }
      if (!receipts.has(body.key)) {
        assert.equal(body.expectedVersion, record.version);
        const trucks = body.trucks.map((t: any) => t.source === "platform" ? { source: "platform", ...vehicle, notes: "" } : t);
        const revision = { version: record.version + 1, actorId: "synthetic-cx", actorName: "Synthetic recorder", activeRole: "fixture-cx",
          at: "2026-12-03T18:00:00Z", reason: body.reason, before: record.trucks, trucks };
        record = { version: revision.version, trucks, history: [revision, ...record.history] };
        receipts.set(body.key, { version: revision.version, trucks, revision });
      }
      if (ambiguous) { ambiguous = false; return route.abort(); }
      return route.fulfill({ json: receipts.get(body.key) });
    }
    return route.fulfill({ json: [] });
  });
  try {
    await page.goto(origin + "/admin/dashboard/services/actual?lang=en", { timeout: 60000 });
    await page.getByRole("tab", { name: "Stage workspace", exact: true }).waitFor();
    assert.equal(await page.getByTestId("service-actual-trucks").count(), 0, "historical trucks do not compete with stage actions");
    await page.getByRole("tab", { name: "All details", exact: true }).click();
    const panel = page.getByTestId("service-actual-trucks");
    await panel.getByRole("button", { name: "Add external", exact: true }).click();
    await panel.getByLabel("Name *", { exact: true }).fill("Actual external van");
    await panel.getByLabel("Company *", { exact: true }).fill("External partner");
    await panel.getByLabel("License plate", { exact: true }).fill("SYN-001");
    assert.equal(await panel.getByRole("button", { name: "Save record", exact: true }).isDisabled(), true);
    await panel.getByLabel("Record or correction reason").fill("First historical attestation");
    await panel.getByLabel("Search fleet", { exact: true }).fill("Saved");
    await panel.getByRole("button", { name: "Search", exact: true }).click();
    await panel.getByRole("button", { name: "Add", exact: true }).click();
    await panel.getByRole("button", { name: "Save record", exact: true }).click();
    await panel.getByRole("alert").waitFor();
    assert.equal(writes.length, 1);
    await panel.getByRole("button", { name: "Save record", exact: true }).click();
    await panel.getByText("v1", { exact: true }).first().waitFor();
    assert.equal(writes.length, 2);
    assert.deepEqual(writes[0].body, writes[1].body, "ambiguous retry preserves the exact idempotency key and revision");
    assert.equal(record.history.length, 1);
    await panel.getByLabel("Name *", { exact: true }).fill("Corrected external van");
    await panel.getByLabel("Record or correction reason").fill("Correcting the truck name");
    await panel.getByRole("button", { name: "Save record", exact: true }).click();
    await panel.getByText("v2", { exact: true }).first().waitFor();
    await panel.locator("summary").first().click();
    await panel.getByText("Previous values", { exact: true }).first().waitFor();
    assert.ok((await panel.innerText()).includes("Actual external van"));
    assert.ok((await panel.innerText()).includes("Synthetic recorder"));
    conflict = true;
    await panel.getByLabel("Name *", { exact: true }).fill("Must not overwrite");
    await panel.getByLabel("Record or correction reason").fill("Stale correction");
    await panel.getByRole("button", { name: "Save record", exact: true }).click();
    await panel.getByRole("button", { name: "Reload and discard", exact: true }).waitFor();
    assert.equal(await panel.getByRole("button", { name: "Save record", exact: true }).isDisabled(), true);
    await panel.getByRole("button", { name: "Reload and discard", exact: true }).click();
    await page.waitForFunction(() => (document.querySelector('input[id^="truck-name-"]') as HTMLInputElement)?.value === "Corrected external van");
    assert.equal(record.history.length, 2);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "historical trucks fit the phone viewport");
    permissions = [C.SERVICE_READ];
    await page.reload();
    await panel.getByText("Current record", { exact: true }).waitFor();
    assert.equal(await panel.getByRole("button", { name: "Save record", exact: true }).count(), 0);
    assert.ok((await panel.innerText()).includes("Corrected external van"));
    unavailable = true;
    await page.reload();
    await page.getByTestId("service-actual-trucks-unavailable").waitFor();
    assert.equal(await panel.getByText("No trucks have been recorded as used yet.", { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Historical truck browser failure:", { pageErrors: errors,
      overflow: await page.evaluate(() => [...document.querySelectorAll("*")].filter(e => {
        const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1;
      }).slice(0, 20).map(e => ({ tag: e.tagName, id: e.id, cls: e.className, text: e.textContent?.slice(0, 100), right: e.getBoundingClientRect().right }))),
      text: (await page.locator("body").innerText()).slice(0, 2000) });
    throw error;
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
