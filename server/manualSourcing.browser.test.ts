import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { resolveLocalTime } from "@shared/cityTime";

test("rendered manual deferral confirms deliberately, retains exact uncertain retry, and unlocks only the saved revision", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "manual-sourcing-browser-"));
  const app = express(), server = createServer(app);
  const vite = await (await import("vite")).createServer({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/",
    `<html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/manualSourcingBrowser.tsx")}"></script></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 430, height: 900 } });
  const status: any = { ready: true, blocker: null, editable: true, route: null, version: 0,
    reviewVersion: 5, commercialVersion: 6, agreementId: null, appointment: null, timezone: "America/Mexico_City",
    amount: "1500.00", currency: "MXN", authority: null };
  const draft: any = { amount: "1500.00", subtotal: "1500.00", baseSubtotal: "1500.00", baseAmount: "1500.00",
    currency: "MXN", taxes: "0", fees: "0", maneuverAdjustment: "0", pricingReason: "",
    originCityId: "origin", destinationCityId: "destination", agreedServiceStart: "",
    serviceTimezone: "America/Mexico_City", terms: "Términos aprobados", exclusions: "Sin grúa",
    paymentProvider: "existing", paymentInstructions: "Transferencia aprobada",
    paymentAuthorization: "Autorización de Finanzas vigente", policyVersion: "approved-commercial-v1", termsConfirmed: true };
  const review: any = { quoteReviewVersion: 5, sourcingRequired: true, calculated: true,
    details: { originAccess: "Piso 1 elevador sí estacionamiento reservado acceso libre",
      destinationAccess: "Piso 0 elevador no estacionamiento reservado acceso libre", agreedHours: "", specialRequirements: "Sin requisitos especiales" },
    contactOutcome: "Contacto confirmado por teléfono", callSummary: { text: "Llamada confirmada con cliente", activityId: "call" },
    checklist: Object.fromEntries(["inventory", "route", "timing", "contact", "scope", "pricing"].map(k => [k, true])),
    missing: [], offers: [], preparationDraft: draft, ancillary: { selected: [] },
    estimateHistory: { current: { low: "1000", high: "2000", currency: "MXN" }, staleChanges: [] },
    appointmentSetup: { pickup: { city: "Ciudad de México", timezone: "America/Mexico_City" },
      destination: { city: "Cancún", timezone: "America/Cancun" }, needsReview: false },
    routeCities: { pickup: { cityId: "origin", city: "Ciudad de México", timezone: "America/Mexico_City" },
      destination: { cityId: "destination", city: "Cancún", timezone: "America/Cancun" } },
    requestedSchedule: { requestedDate: "2031-01-01", availabilityStart: "2031-01-01",
      availabilityEnd: "2031-01-02", blockedDates: ["2031-02-03"], preferredDates: ["2031-01-01"] },
    delivery: { email: { ready: true }, whatsapp: { ready: false } } };
  const commands: any[] = [], patches: any[] = [];
  let uncertain = true;
  await page.route("**/api/**", async route => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/api/scheduling/cities") return route.fulfill({ json: [
      { id: "origin", name: "Ciudad de México", timezone: "America/Mexico_City", isActive: true },
      { id: "destination", name: "Cancún", timezone: "America/Cancun", isActive: true },
    ] });
    if (p.endsWith("/manual-sourcing")) return route.fulfill({ json: status });
    if (p.endsWith("/sourcing/route")) {
      const body = route.request().postDataJSON(); commands.push(body);
      assert.equal(body.route, "manual"); status.route = "manual"; status.version++;
      return route.fulfill({ json: { route: "manual" } });
    }
    if (p.endsWith("/manual-sourcing/confirm")) {
      const body = route.request().postDataJSON(); commands.push(body);
      if (uncertain) { uncertain = false; return route.fulfill({ status: 503, json: { message: "Resultado desconocido: verifica y reintenta el mismo comando" } }); }
      assert.equal(body.agreementId, status.agreementId); assert.equal(body.acknowledged, true);
      status.authority = { id: "manual-receipt", actorId: "real-administrator", at: "2030-01-01T12:00:00Z", reason: body.reason };
      return route.fulfill({ json: status.authority });
    }
    if (p.endsWith("/final-review") && route.request().method() === "PATCH") {
      const body = route.request().postDataJSON(); patches.push(body);
      Object.assign(draft, body.preparationDraft); review.quoteReviewVersion++; status.reviewVersion++;
      status.agreementId = "18e294ac-4bfa-4169-abcc-dc215810b9c4";
      status.appointment = resolveLocalTime(draft.agreedServiceStart, draft.serviceTimezone).toISOString();
      review.guidedPriceEvidence = { id: status.agreementId, reviewVersion: review.quoteReviewVersion,
        amount: draft.amount, currency: draft.currency, appointmentInstant: status.appointment };
      return route.fulfill({ json: { quoteReviewVersion: review.quoteReviewVersion } });
    }
    if (p.endsWith("/final-review")) return route.fulfill({ json: review });
    if (p.endsWith("/final-offers")) return route.fulfill({ json: [] });
    if (p.endsWith("/sourcing")) return route.fulfill({ json: { availability: "setup_required", required: true } });
    throw new Error("Unexpected synthetic API " + p);
  });
  try {
    await page.goto(origin);
    const panel = page.getByTestId("manual-sourcing-panel");
    await panel.getByLabel("Motivo de autorización manual").fill("Diferir Mover de forma deliberada");
    await panel.getByRole("button", { name: "Elegir ruta manual", exact: true }).click();
    await panel.getByRole("button", { name: "Autorizar envío manual", exact: true }).waitFor();
    assert.equal(await panel.getByRole("button", { name: "Autorizar envío manual", exact: true }).isDisabled(), true);
    assert.equal(status.authority, null, "choosing Manual never authorizes sending");
    await page.goto(`${origin}/?step=price`);
    const appointment = page.locator("#guided-service-start"); await appointment.waitFor();
    assert.equal(await appointment.getAttribute("min"), null);
    assert.equal(await appointment.getAttribute("max"), null);
    await appointment.fill("2031-02-03T09:15");
    await page.getByLabel("Reconozco las diferencias", { exact: false }).check();
    await page.getByLabel("Motivo del cambio de horario").fill("Cliente confirmó explícitamente esta fecha bloqueada fuera del intervalo");
    await page.getByRole("button", { name: "Confirmar acuerdo", exact: true }).click();
    await page.getByTestId("guided-agreement-confirmed").waitFor();
    assert.equal(patches[0].preparationDraft.agreedServiceStart, "2031-02-03T09:15");
    assert.equal(patches[0].preparationDraft.scheduleDifferenceAcknowledged, true);
    assert.equal(review.requestedSchedule.availabilityEnd, "2031-01-02");
    await page.goto(`${origin}/?step=delivery`);
    const prepare = page.getByTestId("guided-prepare-offer"); await prepare.waitFor();
    assert.equal(await prepare.isDisabled(), true, "saved agreement alone does not authorize manual sending");
    await panel.getByLabel("Motivo de autorización manual").fill("Administrador confirma el envío sin Mover ni reservas");
    const authorize = panel.getByRole("button", { name: "Autorizar envío manual", exact: true });
    assert.equal(await authorize.isDisabled(), true);
    await panel.getByRole("checkbox").check(); await authorize.click();
    await panel.getByRole("button", { name: "Reintentar comando", exact: true }).waitFor();
    const first = commands.at(-1);
    await page.reload();
    await panel.getByRole("button", { name: "Reintentar comando", exact: true }).click();
    await page.getByTestId("manual-sourcing-audit").waitFor();
    assert.deepEqual(commands.at(-1), first, "reload retains the exact uncertain command key and payload");
    await page.waitForFunction(() => !(document.querySelector('[data-testid="guided-prepare-offer"]') as HTMLButtonElement)?.disabled);
    assert.equal(await prepare.isDisabled(), false, "own authority works without optional sourcing setup");
    assert.match(await panel.innerText(), /real-administrator/);
    assert.match(await panel.innerText(), /Recursos no reservados/);
    status.authority = null; status.reviewVersion++; review.quoteReviewVersion++;
    await page.reload(); await prepare.waitFor();
    assert.equal(await prepare.isDisabled(), true, "stale current revision is not send authority");
  } finally { await browser.close(); await vite.close(); await new Promise<void>(r => server.close(() => r())); await rm(directory, { recursive: true, force: true }); }
});
