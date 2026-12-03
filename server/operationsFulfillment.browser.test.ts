import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";
import { initialServiceWorkingDetails } from "@shared/serviceWorkingDetails";

test("Operations opens paid manual, direct and bidding fulfillment on the same service and plans only the accepted company interval", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "operations-fulfillment-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/admin/dashboard/services/:id", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/paidHandoffBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext();
  let method = "direct", accepted = true, proposed = false, proposals = 0;
  let uncertainDispatch: any = null;
  const start = "2038-04-01T15:17:00.000Z", end = "2038-04-01T18:43:00.000Z";
  const vehicle = { id: "real-unit", name: "Reviewed unit", moverProfileId: "real-mover", isActive: true };
  const source = () => accepted ? { id: "source", status: "accepted", moverProfileId: "real-mover", startsAt: start, endsAt: end,
    timezone: "America/Mexico_City", validUntil: "2038-04-01T14:00:00.000Z", packet: {}, version: 1 } : null;
  const quote = { id: "quote", quoteNumber: "Q-SYNTHETIC", sourcingRequired: true, workflowMode: "dispatch",
    workflowStatus: "closed_won", commercialStage: "confirmed", priceClientResponse: "accepted", requiredCrewCount: 1 };
  await context.route("**/*", async route => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic" } });
    if (!p.startsWith("/api/")) return route.continue();
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "staff", fullName: "Synthetic Operations staff", email: "operations@example.test", roles: [{ role: "super_admin" }],
      platformRoles: ["super_admin"], effectivePermissions: ["*"] } } });
    if (p === "/api/admin/services/paid-service") {
      const service: any = {
      id: "paid-service", quoteId: "quote", serviceNumber: "USG-000073", stage: "preparing", assignmentId: proposed ? "assignment" : null,
      quote, resources: [], personnel: [], snapshot: { serviceStart: start, timezone: "America/Mexico_City",
        commercialTerms: { amount: "1160", currency: "MXN", snapshot: { agreedServiceStart: start, serviceTimezone: "America/Mexico_City" } } },
      fulfillment: { route: method, commitment: source(), currentReservation: { status: "pending_operations", issues: [proposed ? "partner_acceptance_pending" : "missing_assignment"] },
        originalReservation: { status: "pending_operations", issues: ["missing_assignment"] }, vehicleReservations: [], personnelReservations: [] },
      };
      service.preparation = { workspaceAvailable: true, version: 1, workingDetails: initialServiceWorkingDetails(service, {}),
        ready: false, teams: { operations: { blockers: ["missing_assignment"], items: {} }, cx: { blockers: [], items: {} } } };
      return route.fulfill({ json: { service } });
    }
    if (p.endsWith("/partner-workspace")) return route.fulfill({ status: 409, json: { message: "No accepted assignment" } });
    if (p === "/api/admin/dispatch/quotes/quote/detail") return route.fulfill({ json: { quote, assignments: proposed ? [{
      id: "assignment", moverProfileId: "real-mover", status: "proposed", startsAt: start, endsAt: end,
      partner: { companyName: "Accepted Mover" }, vehicles: [{ vehicle }], personnel: [],
    }] : [] } });
    if (p === "/api/admin/dispatch/assignments/assignment/allocation") return route.fulfill({ json: {
      assignment: { id: "assignment", moverProfileId: "real-mover", startsAt: start, endsAt: end, updatedAt: "2038-03-01T00:00:00Z" },
      version: 0, draft: [], confirmed: [], vehicles: [vehicle], fleet: [vehicle], people: [],
      vehicleValidation: { valid: false }, rosterConfirmed: false, canReview: true, canPrepare: true, editable: true, requests: [],
    } });
    if (p === "/api/admin/quotes/quote/sourcing") return route.fulfill({ json: {
      route: method, current: source(), issue: accepted ? null : "manual_confirmation_required", history: [], readiness: [],
      enabled: true, required: true, version: 1, reviewVersion: 1, commercialVersion: 1, editable: true,
      fulfillment: method === "manual" ? { serviceId: "paid-service", offerRevisionId: "paid-offer", startsAt: start, timezone: "America/Mexico_City" } : null,
      resourceReadiness: "pending_operations", state: accepted ? "selected" : "mover_pending", holdsEnabled: false,
      routeChoice: { canChange: false, blocker: "Paid agreement retained", blockers: {} },
    } });
    if (p.endsWith("/sourcing/partners")) return route.fulfill({ json: { partners: [] } });
    if (p.endsWith("/sourcing/suitability")) return route.fulfill({ status: 503, json: { message: "Synthetic capacity unavailable; no reservation authority" } });
    if (p === "/api/admin/dispatch/fleet") return route.fulfill({ json: [
      { vehicle, partner: { id: "real-mover", companyName: "Accepted Mover", operatingTimezone: "America/Mexico_City" } },
      { vehicle: { ...vehicle, id: "foreign-unit", moverProfileId: "other" }, partner: { id: "other", companyName: "Other company" } },
    ] });
    if (p === "/api/admin/dispatch/availability/search") {
      const url = new URL(route.request().url());
      assert.equal(url.searchParams.get("startsAt"), start); assert.equal(url.searchParams.get("endsAt"), end);
      return route.fulfill({ json: [{ vehicleId: vehicle.id, startsAt: start, endsAt: end, isAvailable: true },
        { vehicleId: "foreign-unit", startsAt: start, endsAt: end, isAvailable: true }] });
    }
    if (p === "/api/admin/dispatch/personnel") return route.fulfill({ json: [{ id: "driver", name: "Reviewed driver", role: "driver", identityKind: "individual", isActive: true }] });
    if (p === "/api/admin/dispatch/personnel/preview") return route.fulfill({ json: {
      roster: [{ crewId: "driver", vehicleId: vehicle.id, source: "regular" }],
      personnel: [{ id: "driver", name: "Reviewed driver", isActive: true }], staffingStatus: "staffed", conflicts: [],
    } });
    if (p === "/api/admin/dispatch/quotes/quote/assignments") {
      const body = route.request().postDataJSON();
      assert.equal(body.moverProfileId, "real-mover"); assert.deepEqual(body.vehicleIds, [vehicle.id]);
      assert.equal(body.startsAt, start); assert.equal(body.endsAt, end);
      assert.ok(body.key, "uncertain dispatch commands have an exact retry key");
      assert.equal(body.expectedRoster, undefined, "a Mover or van never fabricates a personnel roster");
      if (method === "manual") {
        if (!uncertainDispatch) {
          uncertainDispatch = body;
          return route.fulfill({ status: 503, json: { message: "Synthetic uncertain dispatch" } });
        }
        assert.deepEqual(body, uncertainDispatch, "reload keeps the exact dispatch command and retry key");
      }
      proposed = true; proposals++;
      return route.fulfill({ status: 201, json: { id: "assignment", status: "proposed" } });
    }
    if (p.endsWith("/finance")) return route.fulfill({ json: { offer: null, receipts: [], followups: [], exceptions: [], additionalCharges: { charges: [], receipts: [], events: [] } } });
    return route.fulfill({ json: [] });
  });
  const page = await context.newPage(), errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  try {
    for (method of ["manual", "direct", "bidding"]) {
      proposed = false; accepted = method !== "manual";
      await page.goto(`http://127.0.0.1:${address.port}/admin/dashboard/services/paid-service?workspace=admin-operations`);
      await page.getByRole("heading", { name: /USG-000073/ }).waitFor();
      await page.getByTestId("guided-step-allocation").click();
      const console = page.getByTestId("dispatch-console");
      if (method === "manual") {
        await page.getByTestId("quote-sourcing-quote").waitFor();
        assert.equal(await console.getByTestId("dispatch-propose-assignment").isDisabled(), true);
        accepted = true; await page.reload();
        await page.getByTestId("guided-step-allocation").click();
      }
      await console.getByTestId("dispatch-vehicle-real-unit").click();
      assert.equal(await console.getByTestId("dispatch-vehicle-foreign-unit").count(), 0);
      await console.getByTestId("dispatch-propose-assignment").click();
      if (method === "manual") {
        await console.getByRole("alert").filter({ hasText: "Synthetic uncertain dispatch" }).waitFor();
        await page.reload();
        await page.getByTestId("guided-step-allocation").click();
        await console.getByRole("button", { name: "Retry assignment", exact: true }).click();
      }
      await page.getByText("partner acceptance pending", { exact: true }).waitFor({ state: "attached" });
      await console.getByTestId("dispatch-cancel-assignment").waitFor();
      assert.equal(await console.getByTestId("dispatch-propose-assignment").count(), 0, "existing resources do not invite a duplicate assignment");
      assert.equal(await page.getByRole("heading", { name: /USG-000073/ }).count(), 1);
    }
    assert.equal(proposals, 3); assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Synthetic Operations screen:", (await page.locator("body").innerText()).slice(-16000), errors);
    throw error;
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true });
  }
});
