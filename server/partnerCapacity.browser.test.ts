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
import type { CapacityAssessment } from "@shared/partnerCapacity";
import { commercialCapacityView } from "@shared/partnerCapacity";

test("Operations capacity and Commercial query show local context, live exclusions and retired stale evidence in ES/EN", { timeout: 120000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "partner-capacity-browser-"));
  const app = express(), server = createServer(app);
  const entry = path.resolve("server/testSupport/partnerCapacityBrowser.tsx");
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ configFile: false, root: path.resolve("client"), plugins: [react(), tailwindcss()],
    css: { postcss: { plugins: [] } }, resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom",
    optimizeDeps: { entries: [entry] } });
  app.use(async (req, res, next) => {
    if (req.path !== "/") return next();
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${entry}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"], headless: true });
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  const reads: any[] = [], writes: string[] = [];
  let fail = false, block = false, delayed = false, malformed = false;
  let release: (() => void) | undefined;
  let size: "fit" | "not_fit" | "unknown" | null = null;
  const sizeFit = () => size === "not_fit" ? { state: "not_fit" as const, blockers: [{ label: "Refrigerador", codes: ["too_tall" as const] }], unconfirmed: [] }
    : size === "unknown" ? { state: "unknown" as const, blockers: [], unconfirmed: ["Refrigerador"] }
      : { state: "fit" as const, blockers: [], unconfirmed: [] };
  const dimension = { state: "ready" as const, reasons: [] };
  const payload = (id: string): CapacityAssessment => ({
    checkedAt: "2026-10-29T10:00:00Z", preliminary: true, holdsResources: false, companyId: id, timezone: "America/Tijuana",
    window: { startsAt: "2030-01-07T18:00:00Z", endsAt: "2030-01-07T20:00:00Z",
      occupiedStartsAt: "2030-01-07T17:00:00Z", occupiedEndsAt: "2030-01-07T20:30:00Z" },
    companyApproval: dimension, methodEligibility: { directAllocation: dimension, bidding: { state: "blocked", reasons: [{ code: "method_not_enabled" }] } },
    genericCapacity: dimension, quoteSuitability: block ? { state: "blocked", reasons: [{ code: "document_expired" }] } : dimension,
    serviceTimezones: { origin: { city: "Pickup", timezone: "America/Tijuana" }, destination: { city: "Delivery", timezone: "America/Cancun" } },
    vehicles: [{ ...dimension, id: id + "-vehicle", name: id + " actual truck", capacityKg: 1500, capacityM3: 15,
      intervals: [{ startsAt: "2030-01-07T16:00:00Z", endsAt: "2030-01-08T02:00:00Z" }], reservations: [], ...(size ? { sizeFit: sizeFit() } : {}) }],
    combinations: [{ ...dimension, vehicleIds: [id + "-vehicle"], roster: [{ crewId: id + "-driver", vehicleId: id + "-vehicle", source: "regular" }], ...(size ? { sizeFit: sizeFit() } : {}) }],
    reasons: [],
    ...(size ? { sizeFit: sizeFit(), sizeRequirements: [{ label: "Refrigerador", lengthM: 0.8, widthM: 0.7, heightM: 1.9, mustStayUpright: true, basis: "category" as const }] } : {}),
  });
  await page.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url());
    const id = url.pathname.includes("company-b") ? "company-b" : "company-a";
    if (url.pathname.endsWith("/resources/personnel")) return route.fulfill({ json: [{ id: id + "-driver", name: id + " Driver", role: "driver", isActive: true }] });
    if (url.pathname.endsWith("/capacity") || url.pathname.endsWith("/suitability")) {
      const body = request.method() === "POST" ? request.postDataJSON() : null;
      reads.push({ method: request.method(), path: url.pathname, body, from: url.searchParams.get("from") });
      if (delayed) await new Promise<void>(resolve => { release = resolve; });
      if (fail) return route.fulfill({ status: 503, json: { message: "Prerequisites unavailable" } });
      if (malformed) return route.fulfill({ json: {} });
      const evidence = payload(body?.moverProfileId || id);
      return route.fulfill({ json: url.pathname.includes("/quotes/") ? commercialCapacityView(evidence) : evidence });
    }
    if (request.method() !== "GET") writes.push(url.pathname);
    return route.fulfill({ status: 404, json: { message: "Unexpected fixture request" } });
  });
  try {
    await page.goto(`http://127.0.0.1:${(server.address() as any).port}`);
    await page.getByText("Detalle de vehículos", { exact: false }).click();
    await page.getByText("company-a actual truck", { exact: true }).first().waitFor();
    assert.equal(reads[0].from, "2030-01-07T18:00:00.000Z", "company-local clock converted independently of browser zone");
    assert.ok(await page.getByText(/no reserva recursos/).count());
    await page.getByLabel("Cotización", { exact: false }).fill("quote-synthetic");
    await page.getByText("company-a actual truck", { exact: true }).first().waitFor({ state: "attached" });
    await page.waitForFunction(() => document.body.textContent?.includes("no cita de entrega"));
    assert.ok(reads.some(r => r.body?.startsAt === "2030-01-07T18:00:00.000Z"));
    size = "not_fit";
    await page.getByRole("button", { name: "Actualizar evaluación", exact: true }).click();
    await page.getByTestId("capacity-size-fit").getByText("Refrigerador no cabe (alto)", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("capacity-size-fit").getAttribute("data-state"), "not_fit");
    assert.ok(await page.locator('[data-testid="size-fit-badge"][data-state="not_fit"]').count() >= 1, "vehicle and combination rows name the misfit");
    size = "unknown";
    await page.getByRole("button", { name: "Actualizar evaluación", exact: true }).click();
    await page.locator('[data-testid="capacity-size-fit"][data-state="unknown"]').waitFor();
    assert.ok(await page.getByTestId("capacity-size-fit").getByText(/Medidas sin confirmar: Refrigerador/).count());
    assert.equal(await page.locator('[data-testid="size-fit-badge"][data-state="fit"]').count(), 0, "unconfirmed dimensions are not a pass");
    assert.equal(await page.locator('[data-testid="size-fit-badge"][data-state="not_fit"]').count(), 0, "unconfirmed dimensions are not a fail");
    size = null;
    block = true;
    await page.getByRole("button", { name: "Actualizar evaluación", exact: true }).click();
    await page.getByText("Documento vencido", { exact: false }).waitFor();
    fail = true;
    await page.getByRole("button", { name: "Actualizar evaluación", exact: true }).click();
    await page.getByRole("alert").waitFor();
    assert.ok(await page.getByText(/Resultado desactualizado/).count());
    assert.equal(await page.getByText("Listo", { exact: true }).count(), 0, "failed refresh cannot present old ready badges");
    fail = false; malformed = true;
    await page.getByRole("button", { name: "Reintentar", exact: true }).click();
    await page.getByText(/Evidencia incompleta/).waitFor();
    malformed = false;
    fail = false; delayed = true;
    await page.getByRole("button", { name: "Switch company", exact: true }).click();
    await page.waitForFunction(() => !document.body.textContent?.includes("company-a actual truck"));
    delayed = false; release?.();
    await page.getByText("company-b actual truck", { exact: true }).first().waitFor({ state: "attached" });
    await page.getByRole("button", { name: "Language", exact: true }).click();
    await page.getByText(/does not hold resources/).waitFor();
    size = "not_fit";
    await page.getByRole("button", { name: "Commercial mode", exact: true }).click();
    await page.getByText(/does not hold resources/).waitFor();
    await page.getByTestId("capacity-size-fit").getByText("Refrigerador does not fit (height)", { exact: true }).waitFor();
    assert.equal(await page.getByText(/actual truck/).count(), 0, "Commercial renders summary rather than resource identities");
    const commercialRead = reads.filter(r => r.path.includes("/quotes/")).at(-1);
    assert.ok(commercialRead);
    assert.equal(commercialRead.body.vehicleIds, undefined);
    assert.equal(commercialRead.body.crewIds, undefined);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
  } finally {
    release?.();
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
