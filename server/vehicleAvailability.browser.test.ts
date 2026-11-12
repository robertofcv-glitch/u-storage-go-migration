import { selectPlatformOption, platformOptions } from "./testSupport/platformSelect";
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
import tailwindcss from "@tailwindcss/vite";
import { resolveVehicleIntervals } from "../shared/vehicleAvailability";

const contextFixture = path.resolve("server/testSupport/vehicleAvailabilityContext.tsx");
const entryFixture = path.resolve("server/testSupport/vehicleAvailabilityBrowser.tsx");
const date = "2026-05-04";

test("vehicle availability: rendered navigation, schedule persistence, conflicts, scope resets, documents and mobile", { timeout: 240_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "vehicle-availability-browser-"));
  const expressApp = express();
  expressApp.use(express.json());
  let activeCompany = "company-a";
  expressApp.post("/__fixture/company", (req, res) => { activeCompany = req.body.id; res.json({ ok: true }); });
  const server = createServer(expressApp);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false,
    root: path.resolve("client"),
    plugins: [react(), tailwindcss()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: {
      "@/contexts/PartnerCompanyContext": contextFixture,
      "@/components/layout/DashboardLayout": contextFixture,
      "react-i18next": path.resolve("server/testSupport/vehicleAvailabilityI18n.ts"),
      "@": path.resolve("client/src"),
      "@shared": path.resolve("shared"),
      "@assets": path.resolve("attached_assets"),
    } },
    cacheDir: path.join(directory, "cache"),
    server: { middlewareMode: true, hmr: { server } },
    appType: "custom",
    optimizeDeps: { entries: [entryFixture] },
  });
  expressApp.use(async (req, res, next) => {
    if (req.method !== "GET") return next();
    if (req.path !== "/" && !req.path.startsWith("/mover/")) return next();
    if (req.path.startsWith("/api/") || req.path.startsWith("/__fixture/") || req.path.startsWith("/@")) return next();
    try {
      res.type("html").send(await vite.transformIndexHtml(req.originalUrl, `<html><head><meta name="viewport" content="width=device-width, initial-scale=1" /></head><body><div id="root"></div><script type="module" src="/@fs/${entryFixture}"></script></body></html>`));
    } catch (error) { next(error); }
  });
  expressApp.use(vite.middlewares);
  const listening = new Promise<void>(resolve => server.once("listening", resolve));
  server.listen(0, "127.0.0.1");
  await listening;
  console.log("vehicle availability fixture server listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  console.log("vehicle availability chromium launched");
  const writes: Array<{ path: string; method: string; body: any; company: string }> = [];
  let patternByCompany: Record<string, any> = { "company-a": null, "company-b": null };
  let windowsByCompany: Record<string, any[]> = { "company-a": [], "company-b": [] };
  let revisionByCompany: Record<string, number> = { "company-a": 3, "company-b": 5 };
  let scheduleConflict = true;
  let windowPatchConflict = true;
  let effectiveReads = 0;
  let fleetUnavailable = true;
  let vehicleSaveBlocked = true;
  let previewFailure = 0;
  let previewCommitments = false;
  let releasePreview: (() => void) | undefined;
  let previewGate: Promise<void> | undefined;
  let readOnlySave = false;
  const createdVehicles: any[] = [];
  const vehiclesFor = (company: string) => {
    const id = company === "company-a" ? "truck-a" : "truck-b";
    const name = company === "company-a" ? "Cobre · A" : "Atlas · B";
    return [{ id, name, make: null, model: null, registration: `PL-${company === "company-a" ? "A" : "B"}17`, truckTypeId: "box", truckType: { id: "box", name: "Box truck", nameEs: "Camión caja", capacityKg: 3200, capacityM3: "20" }, isActive: true, availabilityRevision: revisionByCompany[company], availabilityPattern: patternByCompany[company] }, ...createdVehicles.filter(v => v.company === company)];
  };
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("dialog", dialog => console.info("Browser dialog:", dialog.message()));
    await page.route("**/api/**", async route => {
      const url = new URL(route.request().url());
      const p = url.pathname;
      const method = route.request().method();
      const body = method !== "GET" ? route.request().postDataJSON() : null;
      const company = activeCompany;
      if (method !== "GET" && p.startsWith("/api/")) writes.push({ path: p, method, body, company });
      const vehicles = vehiclesFor(company);
      let response: any = {};
      if (p === "/api/partner/company") response = { company: { id: company, companyName: "", partnerStatus: "active", onboardingComplete: false, operatingToolsOverride: true }, membership: { id: `membership-${company}`, role: "owner", status: "active" }, permissions: ["*"] };
      else if (p === "/api/partner/dispatch/fleet" && method === "GET") {
        if (fleetUnavailable) return route.fulfill({ status: 503, json: { code: "DISPATCH_SCHEMA_UNAVAILABLE", supportReference: "11111111-1111-4111-8111-111111111111", message: "Database preparation required" } });
        response = vehicles;
      }
      else if (p === "/api/partner/dispatch/fleet" && method === "POST") {
        if (vehicleSaveBlocked) return route.fulfill({ status: 423, json: { code: "DISPATCH_READ_ONLY", message: "Vehicle changes are paused on this read-only database connection." } });
        response = { ...body, id: "created-truck", company, isActive: true, availabilityPattern: null, availabilityRevision: 0 };
        createdVehicles.push(response);
      }
      else if (p === "/api/partner/dispatch/fleet/created-truck" && method === "PATCH") {
        const vehicle = createdVehicles.find(v => v.id === "created-truck" && v.company === company);
        Object.assign(vehicle, body);
        response = vehicle;
      }
      else if (p === "/api/partner/dispatch/truck-types") response = [{ id: "box", name: "Box truck", nameEs: "Camión caja", capacityKg: 3200, capacityM3: "20" }];
      else if (p === "/api/partner/dispatch/effective-availability") {
        effectiveReads++;
        const v = vehicles[0];
        response = { timezone: "America/Mexico_City", from: url.searchParams.get("from"), to: url.searchParams.get("to"), vehicles: [{
          vehicle: v,
           intervals: v.availabilityPattern ? resolveVehicleIntervals({ active: v.isActive, pattern: v.availabilityPattern, timezone: "America/Mexico_City", from: new Date(url.searchParams.get("from")!), to: new Date(url.searchParams.get("to")!), windows: windowsByCompany[company].map(w => ({ ...w, startsAt: new Date(w.startsAt), endsAt: new Date(w.endsAt) })), reservations: [], closures: [] }) : [{ startsAt: `${date}T15:00:00.000Z`, endsAt: `${date}T18:00:00.000Z` }],
          reservations: [{ id: "reservation-1", assignmentId: "assign-1", vehicleId: v.id, startsAt: `${date}T16:00:00.000Z`, endsAt: `${date}T17:00:00.000Z`, status: "tentative" }],
          windows: windowsByCompany[company],
        }] };
      } else if (p === "/api/partner/dispatch/calendar") response = {
        crews: [{ window: { id: "crew-window", startsAt: `${date}T15:00:00.000Z`, endsAt: `${date}T18:00:00.000Z`, isAvailable: true }, crew: { id: "crew1", name: "Crew Norte" } }],
        schedules: [{ id: "legacy-schedule", dayOfWeek: 1, startsAt: "08:00", endsAt: "17:00" }],
        exceptions: [], assignments: [{ id: "service1", startsAt: `${date}T16:00:00.000Z`, endsAt: `${date}T17:00:00.000Z`, status: "confirmed", vehicleId: vehicles[0].id, vehicle: { id: vehicles[0].id, name: vehicles[0].name } }],
      };
       else if (/\/fleet\/[^/]+\/schedule\/preview$/.test(p)) {
         if (previewFailure) return route.fulfill({ status: previewFailure, json: { message: previewFailure === 403 ? "Availability permission denied" : "Preview database preparation required" } });
         if (previewGate) { const gate = previewGate; previewGate = undefined; await gate; }
         response = { before: [], after: [{ startsAt: `${body.pattern.effectiveFrom}T14:00:00.000Z`, endsAt: `${body.pattern.effectiveFrom}T23:00:00.000Z` }], commitments: previewCommitments ? [{ id: "future", assignmentId: "future-assignment", startsAt: "2041-01-01T14:00Z", endsAt: "2041-01-01T23:00Z", status: "confirmed" }] : [], revision: revisionByCompany[company] };
       }
      else if (p.endsWith("/schedule") && method === "PUT") {
         if (readOnlySave) return route.fulfill({ status: 423, json: { message: "Database temporarily not accepting changes" } });
        if (scheduleConflict) { scheduleConflict = false; return route.fulfill({ status: 409, json: { message: "Schedule revision changed" } }); }
        patternByCompany[company] = body.pattern;
        revisionByCompany[company]++;
        response = { ...vehicles[0], availabilityRevision: revisionByCompany[company], availabilityPattern: body.pattern };
      } else if (/\/fleet\/[^/]+\/overrides$/.test(p) && method === "POST") {
        const id = `override-${windowsByCompany[company].length + 1}`;
        const startsAt = body.blockIndex === null ? `${body.fromDate}T06:00:00.000Z` : `${body.fromDate}T14:00:00.000Z`;
        const endsAt = body.blockIndex === null ? `${body.toDate}T06:00:00.000Z` : `${body.toDate}T22:00:00.000Z`;
        windowsByCompany[company].push({ id, vehicleId: vehicles[0].id, startsAt, endsAt, label: "Shift exception", isAvailable: body.isAvailable });
        revisionByCompany[company]++;
        response = { success: true };
      } else if (p === "/api/partner/dispatch/availability/override-1" && method === "PATCH") {
        if (windowPatchConflict) { windowPatchConflict = false; return route.fulfill({ status: 409, json: { message: "Commitment conflict" } }); }
        windowsByCompany[company] = windowsByCompany[company].map(w => w.id === "override-1" ? { ...w, startsAt: body.startsAt, endsAt: body.endsAt, label: body.label, isAvailable: body.isAvailable } : w);
        response = { success: true };
      } else if (/\/availability\/override-\d+$/.test(p) && method === "DELETE") {
        windowsByCompany[company] = windowsByCompany[company].filter(w => !p.endsWith(`/${w.id}`));
        response = { success: true };
      } else if (p === "/api/partner/dispatch/calendar/exceptions" && method === "POST") {
        response = { id: "closure-1", ...body };
      } else if (p === "/api/mover/document-types") response = [{ id: "vehicle-cover", key: "vehicle-cover", nameEs: "Seguro vehicular", nameEn: "Vehicle insurance", descriptionEs: "", descriptionEn: "", scope: "vehicle", handlingMode: "private", requiresExpiry: false, isRequired: false, isActive: true, sortOrder: 1 }];
      else if (p === "/api/mover/documents") response = [];
      else if (p === "/api/mover/document-vehicles") response = vehicles.map(v => ({ id: v.id, name: v.name, isActive: v.isActive }));
      else response = [];
      await route.fulfill({ status: 200, json: response });
    });

    await page.goto(`${origin}/mover/dashboard/fleet`);
    await page.getByText("Support reference: 11111111-1111-4111-8111-111111111111").waitFor();
    assert.equal(await page.getByText("There are no vehicles in this fleet yet.").count(), 0, "technical failure is not an empty fleet");
    assert.equal(await page.getByRole("button", { name: "Add vehicle", exact: true }).count(), 0);
    fleetUnavailable = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByRole("button", { name: "Add vehicle", exact: true }).click();
    let vehicleDialog = page.getByRole("dialog");
    await vehicleDialog.getByLabel("Name or alias").fill("Created synthetic truck");
    await vehicleDialog.getByLabel("Make", { exact: true }).fill("Test make");
    await vehicleDialog.getByLabel("Model", { exact: true }).fill("Test model");
    await selectPlatformOption(vehicleDialog.getByRole("combobox"), "");
    assert.equal(await vehicleDialog.getByRole("button", { name: "Save", exact: true }).isDisabled(), true, "official type required");
    await selectPlatformOption(vehicleDialog.getByRole("combobox"), "box");
    await vehicleDialog.getByRole("button", { name: "Save", exact: true }).click();
    await vehicleDialog.getByRole("alert").filter({ hasText: /read-only/ }).waitFor();
    assert.equal(await vehicleDialog.getByLabel("Name or alias").inputValue(), "Created synthetic truck");
    assert.equal(await vehicleDialog.getByLabel("Model", { exact: true }).inputValue(), "Test model");
    vehicleSaveBlocked = false;
    await vehicleDialog.getByRole("button", { name: "Save", exact: true }).click();
    await vehicleDialog.waitFor({ state: "hidden" });
    await page.reload();
    // Locate the actual resource card rather than another page's edit control.
    const createdHeading = page.getByText("Created synthetic truck", { exact: true });
    await createdHeading.waitFor();
    await page.locator(".bg-card").filter({ has: createdHeading }).getByRole("button", { name: "Edit vehicle", exact: true }).click();
    vehicleDialog = page.getByRole("dialog");
    assert.equal(await vehicleDialog.getByLabel("Model", { exact: true }).inputValue(), "Test model");
    await vehicleDialog.getByLabel("Model", { exact: true }).fill("Edited test model");
    await vehicleDialog.getByRole("button", { name: "Save", exact: true }).click();
    await vehicleDialog.waitFor({ state: "hidden" });
    await page.reload();
    await page.getByText(/Edited test model/).waitFor();
    createdVehicles.length = 0;
    await page.goto(`${origin}/mover/dashboard/fleet?tab=availability&vehicleId=truck-a&date=${date}`);
    console.info("Checking initial fleet render");
    await page.getByRole("tab", { name: "Availability" }).waitFor();
    await page.getByRole("combobox", { name: "Choose a vehicle" }).waitFor();
    await page.getByText("Setup needed").waitFor();
    const partial = page.getByText(/partial/i);
    await partial.first().waitFor();
    assert.ok(await page.getByText("Tentative", { exact: true }).count(), "tentative commitment is visually distinguished");
    const highlightedDay = page.locator('button[class*="ring-[#ef7521]"]:visible');
    assert.equal(await highlightedDay.count(), 1);
    assert.equal(await highlightedDay.evaluate(element => getComputedStyle(element).backgroundColor), "rgb(255, 245, 236)", "selected day has its actual rendered orange highlight");
    await page.getByRole("button", { name: /Tue\s*5/ }).click();
    assert.equal(new URL(page.url()).searchParams.get("date"), "2026-05-05");
    assert.match(await highlightedDay.innerText(), /Tue/i);
    await page.getByRole("button", { name: /Mon\s*4/ }).click();

    // Keyboard operation and dialog focus: date/block action opens a scoped editor.
    await page.getByRole("button", { name: /Edit block 1/ }).focus();
    await page.keyboard.press("Enter");
    const overrideDialog = page.getByRole("dialog");
    await overrideDialog.waitFor();
    assert.ok(await overrideDialog.getByText(/unsaved edits do not change committed blocks/i).count(), "block editor clearly distinguishes committed calendar state from drafts");
    assert.ok(await overrideDialog.locator(":focus").count(), "focus is contained in the open dialog");
    await page.keyboard.press("Escape");
    await overrideDialog.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Mark dates" }).click();
    const wholeDayDialog = page.getByRole("dialog");
    assert.ok(await wholeDayDialog.getByText(/00:00 through the next midnight \(24 hours, including outside the usual schedule\)/).count(), "full-day scope is explicitly distinguished from pattern hours");
    await page.keyboard.press("Escape");

    // Pattern inputs, preview, schedule conflict and retry without losing input.
    console.info("Checking recurring pattern");
    const savePattern = page.getByRole("button", { name: "Save pattern", exact: true });
    const previewPattern = page.getByRole("button", { name: "Preview changes", exact: true });
    assert.ok(await savePattern.isDisabled(), "preview is mandatory before save");
    await page.getByLabel("Effective from", { exact: true }).fill("2040-01-02");
    await page.getByText(/To enable Save pattern/).waitFor();
    await selectPlatformOption(page.getByRole("combobox", { name: "Usual availability" }), "available");
    await page.getByLabel("Effective from", { exact: true }).fill("2040-01-02");
    await page.getByLabel("Daily closing time", { exact: true }).fill("07:00");
    await page.getByText(/Choose at least one weekday/).waitFor();
    assert.ok(await previewPattern.isDisabled());
    await page.getByLabel("Daily closing time", { exact: true }).fill("17:00");
    await page.getByText(/Effective from 2040-01-02 in America\/Mexico_City/).waitFor();
    for (const status of [503, 403]) {
      previewFailure = status;
      await previewPattern.click();
      await page.getByRole("alert").filter({ hasText: status === 403 ? "Availability permission denied" : "Preview database preparation required" }).waitFor();
      assert.equal(await page.getByLabel("Effective from", { exact: true }).inputValue(), "2040-01-02");
      assert.ok(await savePattern.isDisabled());
    }
    previewFailure = 0;
    previewCommitments = true;
    await previewPattern.click();
    await page.getByText("Commitments exist; manage the assignment first in Operations.", { exact: true }).first().waitFor();
    assert.ok(await savePattern.isDisabled());
    previewCommitments = false;
    // Returning to the exact original input still retires an in-flight preview.
    previewGate = new Promise<void>(resolve => { releasePreview = resolve; });
    await previewPattern.click();
    await page.getByRole("button", { name: "Calculating…" }).waitFor();
    await page.getByLabel("Daily closing time", { exact: true }).fill("18:00");
    await page.getByLabel("Daily closing time", { exact: true }).fill("17:00");
    releasePreview!();
    await previewPattern.waitFor();
    assert.ok(await savePattern.isDisabled(), "edited in-flight preview cannot enable saving");
    assert.equal(await page.getByText("Change scope", { exact: true }).count(), 0);
    // Vehicle switching also retires pending preview, even when switching back.
    createdVehicles.push({ ...vehiclesFor("company-a")[0], id: "second-truck", name: "EV-002", company: "company-a" });
    await page.reload();
    await selectPlatformOption(page.getByRole("combobox", { name: "Usual availability" }), "available");
    await page.getByLabel("Effective from", { exact: true }).fill("2040-01-02");
    previewGate = new Promise<void>(resolve => { releasePreview = resolve; });
    await previewPattern.click();
    await page.getByRole("button", { name: "Calculating…" }).waitFor();
    page.once("dialog", dialog => dialog.accept());
    await selectPlatformOption(page.getByRole("combobox", { name: "Choose a vehicle" }), "second-truck");
    await selectPlatformOption(page.getByRole("combobox", { name: "Choose a vehicle" }), "truck-a");
    releasePreview!();
    await previewPattern.waitFor();
    assert.ok(await savePattern.isDisabled(), "vehicle-switched preview is retired");
    // Company switching cannot apply the previous company's late result.
    await selectPlatformOption(page.getByRole("combobox", { name: "Usual availability" }), "available");
    await page.getByLabel("Effective from", { exact: true }).fill("2040-01-02");
    previewGate = new Promise<void>(resolve => { releasePreview = resolve; });
    await previewPattern.click();
    await page.getByRole("button", { name: "Calculating…" }).waitFor();
    await page.getByRole("button", { name: "Fixture company B" }).click();
    await page.getByText("Atlas · B", { exact: true }).last().waitFor();
    releasePreview!();
    await previewPattern.waitFor();
    assert.ok(await savePattern.isDisabled());
    assert.equal(await page.getByText("Change scope", { exact: true }).count(), 0);
    await page.getByRole("button", { name: "Fixture company A" }).click();
    await page.getByText("Cobre · A", { exact: true }).last().waitFor();
    await selectPlatformOption(page.getByRole("combobox", { name: "Usual availability" }), "available");
    await page.getByLabel("Effective from", { exact: true }).fill("2040-01-02");
    await previewPattern.click();
    await page.getByText("Change scope", { exact: true }).waitFor();
    readOnlySave = true;
    await savePattern.click();
    await page.getByRole("alert").filter({ hasText: "Database temporarily not accepting changes" }).waitFor();
    assert.equal(await page.getByLabel("Effective from", { exact: true }).inputValue(), "2040-01-02");
    assert.ok(await savePattern.isDisabled(), "failed save requires an explicit fresh preview");
    readOnlySave = false;
    await page.getByRole("button", { name: "Preview changes" }).click();
    await page.getByText("Change scope", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Save pattern" }).click();
    await page.getByRole("alert").filter({ hasText: "Schedule revision changed" }).waitFor();
    assert.equal(await page.getByRole("combobox", { name: "Daily blocks" }).getAttribute("data-value"), "1");
    assert.ok(await savePattern.isDisabled(), "stale revision cannot be resubmitted");
    revisionByCompany["company-a"]++;
    await page.getByRole("button", { name: "Preview changes" }).click();
    await page.getByRole("button", { name: "Save pattern" }).click();
    await page.getByText("1 blocks").waitFor();
    await page.getByText("Pattern saved. Calendar updated from its effective date.", { exact: true }).waitFor();
    assert.equal(await page.getByText("Pattern changed · not saved", { exact: true }).count(), 0);
    await page.reload();
    await page.getByText("1 blocks").waitFor();
    assert.equal(await page.getByRole("combobox", { name: "Daily blocks" }).getAttribute("data-value"), "1");
    assert.equal(await page.getByLabel("Effective from", { exact: true }).inputValue(), "2040-01-02");
    assert.equal(patternByCompany["company-b"], null, "only the target company's schedule was changed");
    assert.equal(createdVehicles.find(v => v.id === "second-truck")?.availabilityPattern, null, "other vehicle remains unconfigured");
    await selectPlatformOption(page.getByRole("combobox", { name: "Daily blocks" }), "3");
    await previewPattern.click();
    await page.getByText("Change scope", { exact: true }).waitFor();
    revisionByCompany["company-a"]++;
    await page.getByRole("button", { name: "Refresh fixture fleet" }).click();
    await page.getByText("Change scope", { exact: true }).waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("combobox", { name: "Daily blocks" }).getAttribute("data-value"), "3", "revision refresh retains draft edits");
    assert.ok(await savePattern.isDisabled(), "revision refresh retires old preview");
    await previewPattern.click();
    await page.getByText("Change scope", { exact: true }).waitFor();
    await savePattern.click();
    await page.getByText("3 blocks").waitFor();
    await page.getByText("Pattern saved. Calendar updated from its effective date.", { exact: true }).waitFor();
    assert.equal(await page.getByText("Pattern changed · not saved", { exact: true }).count(), 0);
    assert.equal(new URL(page.url()).searchParams.get("date"), "2040-01-02");
    await page.reload();
    assert.equal(await page.getByRole("combobox", { name: "Daily blocks" }).getAttribute("data-value"), "3");
    assert.equal(await page.getByLabel("Effective from", { exact: true }).inputValue(), "2040-01-02");
    assert.ok(await savePattern.isDisabled(), "reload requires a fresh preview");
    await page.goto(`${origin}/mover/dashboard/fleet?tab=availability&vehicleId=truck-a&date=${date}`);
    await page.getByRole("button", { name: /Edit block 1/ }).waitFor();
    assert.equal(writes.filter(write => write.path.endsWith("/schedule")).length, 4);
    assert.equal(writes.at(-1)?.body.expectedCompanyId, "company-a");

    // Block exception is explicitly confirmed, persisted and refetched through the effective API.
    await page.getByRole("button", { name: /Edit block 1/ }).click();
    const scopeDialog = page.getByRole("dialog");
    await scopeDialog.getByRole("button", { name: "Confirm exception" }).click();
    await scopeDialog.getByRole("button", { name: "Confirm", exact: true }).click();
    await page.getByText("Shift exception").waitFor();
    assert.ok(effectiveReads >= 3, "successful mutations invalidate/refetch the server-derived effective intervals");
    assert.equal(writes.find(write => write.path.endsWith("/overrides"))?.body.expectedCompanyId, "company-a");

    // Existing windows are editable and removable; a 409 leaves recoverable inputs in place.
    console.info("Checking existing windows");
    const editOverride = page.getByRole("button", { name: "Edit", exact: true }).last();
    await editOverride.click();
    const windowDialog = page.getByRole("dialog");
    const labelInput = windowDialog.locator('input').nth(4);
    await labelInput.fill("Updated temporary hold");
    await windowDialog.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Commitment conflict" }).waitFor();
    assert.equal(await labelInput.inputValue(), "Updated temporary hold", "409 retains recoverable form values");
    await windowDialog.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Updated temporary hold").waitFor();
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: /Remove \/ restore/ }).click();
    await page.getByText("Updated temporary hold").waitFor({ state: "hidden" });

    // Vehicle document link keeps its stable ID; library filters and then clears on company change.
    console.info("Checking document navigation");
    await page.getByRole("tab", { name: "Operating fleet" }).click();
    await page.locator('a[href="/mover/dashboard/documents?vehicleId=truck-a"]').click();
    await page.getByText("Showing documents for Cobre · A.").waitFor();
    await page.getByRole("button", { name: "Fixture company B" }).click();
    await page.getByRole("tab", { name: "Company documents" }).waitFor();
    await page.waitForFunction(() => document.querySelector('[role="tab"][data-state="active"]')?.textContent?.includes("Company documents"));
    await page.getByRole("tab", { name: "Vehicle documents" }).click();
    await page.getByRole("combobox", { name: "Vehicle", exact: true }).click();
    await page.getByRole("option", { name: "Atlas · B" }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByText("Showing documents for", { exact: false }).waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).searchParams.has("vehicleId"), false);

    // Agenda uses the same effective endpoint and retains crew/service operations.
    await page.goto(`${origin}/mover/dashboard/calendar`);
    await page.getByText("Operations agenda").waitFor();
    // The agenda now clips entries to its selected local week. Select the
    // fixture date instead of relying on today's date to expose historical rows.
    await page.locator('input[type="date"]').first().fill(date);
    assert.equal(await page.locator('input[type="date"]').first().inputValue(), date);
    try {
      await page.locator("article").filter({ hasText: "Crew Norte" }).first().waitFor();
      await page.locator("article").filter({ hasText: "Atlas · B" }).first().waitFor();
    } catch (error) {
      console.error("Selected agenda:", await page.locator("body").innerText());
      throw error;
    }
    await page.getByRole("button", { name: "Add closure" }).click();
    await page.getByRole("button", { name: "Confirm closure" }).click();
    assert.ok(writes.some(write => write.path === "/api/partner/dispatch/calendar/exceptions" && write.body.kind === "blackout"));

    // Actual narrow mobile and browser-zoom presentation checks.
    console.info("Checking mobile and zoom");
    await page.setViewportSize({ width: 402, height: 874 });
    await page.goto(`${origin}/mover/dashboard/fleet?tab=availability&vehicleId=truck-b&date=${date}`);
    await page.getByRole("combobox", { name: "Choose a vehicle" }).waitFor();
    const mobileAgenda = page.locator(".md\\:hidden").filter({ hasText: "Tentative" });
    await page.getByRole("button", { name: /Edit block 1/ }).waitFor();
    assert.ok(await mobileAgenda.first().isVisible(), "mobile day agenda labels the reserved block");
    const mobileGeometry = await page.evaluate(() => ({
      width: innerWidth, scroll: document.documentElement.scrollWidth,
      overflowing: [...document.querySelectorAll("body *")].flatMap(element => {
        const rect = element.getBoundingClientRect();
        return rect.width && (rect.right > innerWidth + 1 || rect.left < -1) ? [{
          tag: element.tagName, className: element.getAttribute("class")?.slice(0, 200),
          text: element.textContent?.slice(0, 100), left: rect.left, right: rect.right,
        }] : [];
      }).slice(0, 15),
    }));
    assert.ok(mobileGeometry.scroll <= 402, `mobile layout does not scroll horizontally: ${JSON.stringify(mobileGeometry)}`);
    // Desktop 1280px at 200% browser zoom has 640 CSS layout pixels.
    // Keep the existing application's global 320px minimum viewport contract.
    await page.setViewportSize({ width: 640, height: 900 });
    const zoom = await page.evaluate(() => ({ zoom: getComputedStyle(document.documentElement).zoom, width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
    assert.equal(zoom.width, 640);
    assert.ok(zoom.scroll <= zoom.width + 8, `mobile zoom horizontal overflow: ${zoom.scroll} > ${zoom.width}`);
    assert.ok(await mobileAgenda.count());
    assert.deepEqual(errors, [], `browser errors: ${errors.join("; ")}`);
    await context.close();
  } catch (error) {
    console.error("Vehicle browser check failed", error);
    throw error;
  } finally {
    await browser.close();
    await vite.close();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
