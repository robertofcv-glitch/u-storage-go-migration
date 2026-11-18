import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";

test("service allocation renders vehicle-first drafts and sends an explicit draft command", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "service-allocation-browser-"));
  const app = express();
  app.use(express.json());
  const server = createHttpServer(app);
  let lastCommand: Record<string, unknown> | null = null;
  let credentialDecision: Record<string, unknown> | null = null;
  let documentDecision: Record<string, unknown> | null = null;
  let sessionCompany = "company-1";
  const scopedRequests: Array<{ companyId: string; path: string; method: string; header?: string; body: any }> = [];
  const allocation = {
    assignment: { id: "assignment-1", moverProfileId: "mover-1", startsAt: "2027-03-12T16:00:00.000Z", endsAt: "2027-03-12T21:00:00.000Z", updatedAt: "2027-01-01T00:00:00.000Z" },
    version: 4,
    draft: [],
    confirmed: [],
    vehicles: [{ id: "truck-1", name: "Lirio 12" }, { id: "truck-2", name: "Nube 8" }],
    fleet: [
      { id: "truck-1", name: "Lirio 12", truck: { id: "type-small", name: "Small", cargoLengthM: "3.00", cargoWidthM: "1.80", cargoHeightM: "1.50" } },
      { id: "truck-2", name: "Nube 8", truck: { id: "type-tall", name: "Tall", cargoLengthM: "3.00", cargoWidthM: "1.80", cargoHeightM: "2.20" } },
      { id: "truck-3", name: "Sin medidas", truck: null },
    ],
    sizeRequirements: [{ rowIndex: 0, label: "Refrigerador", category: "fridges", quantity: 1, basis: "category",
      dimensions: { lengthM: 0.8, widthM: 0.7, heightM: 1.9 }, mustStayUpright: true }],
    people: [
      { id: "crew-1", name: "Ada Salgado", capabilities: ["driver"], habitualVehicleId: "truck-1", approvals: { driver: { status: "approved", valid: true } }, available: true },
      { id: "crew-2", name: "Ben Solis", capabilities: ["helper"], habitualVehicleId: "truck-2", approvals: { helper: { status: "pending", valid: false } }, available: true },
    ],
    vehicleValidation: { valid: false },
    rosterConfirmed: false,
    canReview: true,
    requests: [{ id: "request-1", status: "pending", vehicleIds: ["truck-1"], reason: "Replacement needed" }],
  };
  app.get("/api/admin/dispatch/assignments/assignment-1/allocation", (_req, res) => res.json(allocation));
  app.post("/api/admin/dispatch/assignments/assignment-1/allocation", (req, res) => {
    lastCommand = req.body;
    allocation.version += 1;
    if (req.body.command === "draft") allocation.draft = req.body.roster || [];
    res.json({ version: allocation.version });
  });
  app.get("/api/admin/dispatch/personnel/crew-1/credentials", (_req, res) => res.json({
    person: { id: "crew-1", name: "Ada Salgado" },
    profile: { capabilities: ["driver"], habitualVehicleId: "truck-1", version: 8 },
    decisions: [{ id: "decision-0", function: "helper", status: "changes_requested", reason: "Renewal needed" }],
    requirements: [{ id: "license", nameEs: "Licencia", state: "pending", documentId: "document-1" }],
    affectedServices: [{ id: "service-1", assignmentId: "assignment-upcoming" }],
    canReview: true,
  }));
  app.post("/api/admin/dispatch/personnel/crew-1/credentials", (req, res) => { credentialDecision = req.body; res.json({ ok: true }); });
  app.put("/api/admin/dispatch/personnel/crew-1/credential-documents/document-1/review", (req, res) => { documentDecision = req.body; res.json({ ok: true }); });
  app.post("/fixture/session/:companyId", (req, res) => { sessionCompany = req.params.companyId; res.json({ ok: true }); });
  app.use("/api/partner", (req, res) => {
    const header = req.get("X-Partner-Company");
    const companyId = header || sessionCompany;
    scopedRequests.push({ companyId, path: req.path, method: req.method, header, body: req.body });
    if (req.path.endsWith("/allocation")) return res.json(req.method === "GET" ? {
      ...allocation, canReview: false, draft: [], assignment: { ...allocation.assignment, moverProfileId: companyId },
      people: allocation.people.map(p => ({ ...p, name: `${companyId} ${p.name}` })),
    } : { version: 5 });
    if (req.path.endsWith("/credentials")) return res.json({
      person: { id: "crew-1", name: `${companyId} person` },
      profile: { capabilities: ["driver"], habitualVehicleId: null, version: 1 },
      approvals: { driver: { status: "approved", valid: true } },
      decisions: [], requirements: [], affectedServices: [], canReview: false,
    });
    if (req.path.endsWith("/fleet")) return res.json([{ id: "truck-1", name: `${companyId} unit` }]);
    if (req.path.endsWith("/preferences")) {
      if (req.body.expectedCompanyId !== companyId) return res.status(409).json({ message: "Wrong selected company" });
      return res.json({ version: 2 });
    }
    return res.status(404).json({ message: "Unknown synthetic route" });
  });
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false,
    root: process.cwd(),
    cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: [
      { find: "@/hooks/useOperationalSetup", replacement: path.resolve("client/src/components/dispatch/service-allocation-test-access.ts") },
      { find: "@/contexts/PartnerCompanyContext", replacement: path.resolve("client/src/components/dispatch/service-allocation-test-access.ts") },
      { find: "@", replacement: path.resolve("client/src") },
      { find: "@shared", replacement: path.resolve("shared") },
    ] },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } },
    appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/dispatch/ServiceAllocation.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 430, height: 900 } });
    await page.goto(`http://127.0.0.1:${address.port}`);
    await page.getByText("Service allocation").waitFor();
    await page.getByTestId("allocation-unit-truck-1").waitFor();
    assert.equal(await page.getByText("Habitual suggestion · driver: Ada Salgado").count(), 1);

    await page.getByRole("button", { name: "Ada Salgado", exact: true }).click();
    await page.getByText("Credential review").waitFor();
    await page.getByRole("link", { name: "View permitted evidence" }).waitFor();
    await page.getByText("assignment-upcoming").waitFor();
    await page.getByLabel("Document review note (required for document decisions)").fill("License checked against original");
    const reviewedDocument = page.waitForResponse(response => response.request().method() === "PUT" && response.url().endsWith("/credential-documents/document-1/review"));
    await page.getByRole("button", { name: "Approve document" }).click();
    await reviewedDocument;
    assert.equal(documentDecision?.status, "approved");
    assert.equal(documentDecision?.reviewNote, "License checked against original");
    await page.getByLabel("Decision reason", { exact: true }).fill("Current license verified");
    await page.getByLabel("Evidence reference (required)").fill("license-check-2027-03");
    const reviewedCredential = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/personnel/crew-1/credentials"));
    await page.getByRole("button", { name: "Approve function" }).click();
    await reviewedCredential;
    assert.equal(credentialDecision?.status, "approved");
    assert.equal(credentialDecision?.evidenceReference, "license-check-2027-03");
    assert.equal(credentialDecision?.expectedVersion, 8);
    await page.getByRole("button", { name: "Close" }).first().click();

    await page.getByRole("button", { name: "Add person" }).first().click();
    const personSelect = page.getByTestId("allocation-person-0");
    assert.equal(await personSelect.getAttribute("data-value"), "");
    await personSelect.click();
    await page.getByRole("option", { name: /Ada Salgado/ }).click();
    assert.equal(await personSelect.getAttribute("data-value"), "crew-1");
    await page.getByTestId("allocation-function-0").click();
    await page.getByRole("option", { name: "Driver", exact: true }).click();
    await page.getByTestId("allocation-vehicle-0").click();
    await page.getByRole("option", { name: "Nube 8", exact: true }).click();
    assert.equal(await page.getByTestId("allocation-person-0").getAttribute("data-value"), "crew-1", "reassigning the unit preserves the selected person");
    assert.equal(await page.getByTestId("allocation-function-0").getAttribute("data-value"), "driver", "reassigning the unit preserves the function");

    await page.getByRole("button", { name: "Add person" }).first().click();
    await page.getByTestId("allocation-person-1").click();
    await page.getByRole("option", { name: /Ben Solis/ }).click();
    await page.getByText("Credentials pending · allowed in draft").waitFor();
    await page.getByText("Provisional draft", { exact: true }).waitFor();
    await page.getByText("Confirmed roster", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Confirm roster" }).isDisabled(), true, "pending credentials cannot be confirmed");

    const saved = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/allocation"));
    await page.getByRole("button", { name: "Save draft" }).click();
    await saved;
    assert.equal(lastCommand?.command, "draft");
    assert.deepEqual(lastCommand?.roster, [
      { crewId: "crew-1", vehicleId: "truck-2", function: "driver" },
      { crewId: "crew-2", vehicleId: "truck-1", function: "helper" },
    ]);

    await page.getByTestId("replacement-unit-request-1-truck-2").check();
    const replacement = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/allocation"));
    await page.getByRole("button", { name: "Apply selected units" }).click();
    await replacement;
    assert.equal(lastCommand?.command, "validate_vehicles");
    assert.deepEqual(lastCommand?.vehicleIds, ["truck-2"]);

    // Oversized items are flagged before saving: one fitting vehicle is enough,
    // a known misfit blocks, and unconfirmed truck sizes are neither pass nor fail.
    const units = page.locator("details").filter({ has: page.getByText("Select service units", { exact: true }) });
    await page.getByText("Select service units", { exact: true }).click();
    await page.getByLabel("Unit selection reason").fill("Synthetic size check");
    assert.equal(await page.getByTestId("allocation-size-not-fit").count(), 0, "the tall van carries the fridge");
    await page.getByTestId("unit-size-not-fit").filter({ hasText: "Refrigerador does not fit (height)" }).first().waitFor();
    await page.getByTestId("unit-size-unknown").filter({ hasText: "Dimensions not confirmed" }).first().waitFor();
    await units.getByRole("checkbox", { name: /Nube 8/ }).uncheck();
    await page.getByTestId("allocation-size-not-fit").filter({ hasText: "Refrigerador does not fit (height)" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Validate units", exact: true }).isDisabled(), true, "a known misfit cannot be saved");
    await units.getByRole("checkbox", { name: /Lirio 12/ }).uncheck();
    await units.getByRole("checkbox", { name: /Sin medidas/ }).check();
    await page.getByTestId("allocation-size-unknown").waitFor();
    assert.equal(await page.getByRole("button", { name: "Validate units", exact: true }).isDisabled(), false, "unconfirmed dimensions do not block");
    // Two tabs share a server session, but each editor stays bound to its own
    // selected company through the real company-scoped request helper.
    const context = await browser.newContext();
    const firstTab = await context.newPage(), secondTab = await context.newPage();
    const origin = `http://127.0.0.1:${address.port}`;
    await firstTab.goto(`${origin}/?company=company-1`);
    await firstTab.getByText("Capabilities & credentials", { exact: true }).waitFor();
    await secondTab.goto(`${origin}/?company=company-2`);
    await secondTab.getByText("Capabilities & credentials", { exact: true }).waitFor();
    await secondTab.evaluate(() => fetch("/fixture/session/company-2", { method: "POST" }));
    await firstTab.getByRole("button", { name: "Refresh", exact: true }).click();
    await firstTab.getByText("Habitual suggestion · driver: company-1 Ada Salgado").waitFor();
    await firstTab.getByRole("checkbox", { name: "Moving assistant", exact: true }).check();
    const savedPreferences = firstTab.waitForResponse(r => r.url().includes("/preferences") && r.request().method() === "PATCH");
    await firstTab.getByRole("button", { name: "Save preferences", exact: true }).click();
    assert.equal((await savedPreferences).status(), 200);
    const savedDraft = firstTab.waitForResponse(r => r.url().includes("/allocation") && r.request().method() === "POST");
    await firstTab.getByRole("button", { name: "Save draft", exact: true }).click();
    assert.equal((await savedDraft).status(), 200);
    for (const companyId of ["company-1", "company-2"]) {
      assert.ok(scopedRequests.some(r => r.header === companyId && r.path.endsWith("/credentials")));
      assert.ok(scopedRequests.some(r => r.header === companyId && r.path.endsWith("/fleet")));
      assert.ok(scopedRequests.some(r => r.header === companyId && r.path.endsWith("/allocation") && r.method === "GET"));
    }
    assert.ok(scopedRequests.every(r => !!r.header), "no partner request relies on the shared session company");
    assert.ok(scopedRequests.some(r => r.header === "company-1" && r.method === "PATCH"));
    assert.ok(scopedRequests.some(r => r.header === "company-1" && r.method === "POST"));
    await context.close();
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
