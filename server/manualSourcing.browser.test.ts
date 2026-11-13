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

test("rendered manual preparation authorizes deliberately, retains exact uncertain retry, and unlocks only the saved revision", { timeout: 180_000 }, async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "manual-sourcing-browser-"));
  const app = express(), server = createServer(app);
  const vite = await (await import("vite")).createServer({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [{ name: "synthetic-review-identity", enforce: "pre",
      resolveId(source) { if (source === "@/hooks/useAuth" || source.endsWith("/hooks/useAuth")) return "\0synthetic-review-identity"; },
      load(id) { if (id === "\0synthetic-review-identity") return `const user={id:"reviewer",effectivePermissions:["module:quotes","action:quotes:manage"]};
        export const useAuth=()=>({user,sessionData:{user,isImpersonated:false}});
        export const useCurrentIdentity=()=>({data:{user},error:null,sessionId:"fixture"});`; },
    }, (await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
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
  page.setDefaultTimeout(15000);
  const openStep = async (step: string) => {
    // Let the parent's initial evidence choose its first incomplete section
    // before using its toggle; otherwise a just-opened section can be closed.
    await page.waitForLoadState("networkidle");
    const button = page.getByTestId(`guided-step-${step}`);
    await button.waitFor();
    if (await button.getAttribute("aria-expanded") !== "true") await button.click();
  };
  const allocationComplete = () => page.getByTestId("guided-step-allocation").filter({ hasText: "Listo" }).waitFor();
  const status: any = { ready: true, blocker: null, editable: true, route: null, version: 0,
    reviewVersion: 5, commercialVersion: 6, agreementId: null, appointment: null, timezone: "America/Mexico_City",
    amount: "1500.00", currency: "MXN", authority: null, confirmation: null, reviewConfirmation: null };
  let routeSetupMissing = true;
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
  const quote = { id: "manual-fixture", workflowMode: "dispatch", workflowStatus: "under_review",
    commercialStage: "under_review", quoteReviewVersion: 5, estimatedCost: "1000", estimatedCostHigh: "2000",
    estimatedCurrency: "MXN", fromAddress: "Origen sintético", toAddress: "Destino sintético",
    contactName: "Cliente sintético", contactEmail: "synthetic@example.test", contactPhone: "5550000000",
    inventoryItems: [{ id: "sofa", itemName: "Sofá", quantity: 1 }], quoteServices: [], quoteAddOns: [] };
  let uncertain = true, assignmentUncertain = true, checkUncertain = true, checkConflict = false;
  const checkCommands: any[] = [];
  const offers: any[] = review.offers;
  let sends = 0, previews = 0;
  await page.route("**/api/**", async route => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/api/admin/quotes/manual-fixture") return route.fulfill({ json: quote });
    if (p.endsWith("/commercial")) return route.fulfill({ json: { stage: "under_review" } });
    if (p.startsWith("/api/admin/services")) return route.fulfill({ json: [] });
    if (p.endsWith("/review-workspace")) return route.fulfill({ json: { editable: true } });
    if (p.endsWith("/addon-catalog")) return route.fulfill({ json: { addOns: [], retainedSelections: [] } });
    if (p.endsWith("/attachments")) return route.fulfill({ json: { attachments: [] } });
    if (p === "/api/ustorage/branches") return route.fulfill({ json: { branches: [] } });
    if (p === "/api/scheduling/cities") return route.fulfill({ json: [
      { id: "origin", name: "Ciudad de México", timezone: "America/Mexico_City", isActive: true },
      { id: "destination", name: "Cancún", timezone: "America/Cancun", isActive: true },
    ] });
    if (p.endsWith("/manual-sourcing")) return route.fulfill({ json: status });
    if (p.endsWith("/sourcing/route")) {
      const body = route.request().postDataJSON(); commands.push(body);
      status.route = body.route; status.version++;
      return route.fulfill({ json: { route: status.route } });
    }
    if (p.endsWith("/manual-sourcing/assignment")) {
      const body = route.request().postDataJSON(); commands.push(body);
      assert.ok(body.reason.trim().length >= 10);
      if (assignmentUncertain) {
        assignmentUncertain = false;
        return route.fulfill({ status: 503, json: { message: "Resultado sin verificar" } });
      }
      assert.equal(status.agreementId, null, "assignment confirmation precedes price and date");
      status.route = "manual"; status.version++;
      status.confirmation = { id: "assignment-receipt", actorId: "real-administrator", at: "2030-01-01T12:00:00Z", reason: body.reason };
      status.reviewConfirmation = null;
      return route.fulfill({ json: status.confirmation });
    }
    if (p.endsWith("/manual-sourcing/assignment-check")) {
      const body = route.request().postDataJSON(); checkCommands.push(body);
      assert.equal(body.assignmentId, status.confirmation.id);
      if (checkUncertain) {
        checkUncertain = false;
        return route.fulfill({ status: 503, json: { message: "Confirmación sin verificar" } });
      }
      if (checkConflict) {
        checkConflict = false; status.reviewVersion++;
        return route.fulfill({ status: 409, json: { message: "La revisión cambió" } });
      }
      assert.equal(body.expectedReviewVersion, status.reviewVersion);
      status.reviewVersion++; review.quoteReviewVersion++; quote.quoteReviewVersion++;
      status.reviewConfirmation = body.checked ? { id: crypto.randomUUID(), actorId: "checkbox-reviewer", at: "2030-01-01T13:00:00Z" } : null;
      status.authority = null;
      return route.fulfill({ json: status.reviewConfirmation || {} });
    }
    if (p.endsWith("/manual-sourcing/confirm")) {
      const body = route.request().postDataJSON(); commands.push(body);
      if (uncertain) { uncertain = false; return route.fulfill({ status: 503, json: { message: "Resultado desconocido: verifica y reintenta el mismo comando" } }); }
      assert.equal(body.agreementId, status.agreementId); assert.equal(body.acknowledged, true);
      assert.equal(body.reason, undefined, "saved assignment note is reused without duplicate entry");
      status.authority = { id: "manual-receipt", actorId: "real-administrator", at: "2030-01-01T12:00:00Z", reason: status.confirmation.reason };
      return route.fulfill({ json: status.authority });
    }
    if (p.endsWith("/final-review") && route.request().method() === "PATCH") {
      const body = route.request().postDataJSON(); patches.push(body);
      Object.assign(draft, body.preparationDraft); review.quoteReviewVersion++; status.reviewVersion++;
       status.agreementId = "18e294ac-4bfa-4169-abcc-dc215810b9c4"; quote.quoteReviewVersion++;
      status.appointment = resolveLocalTime(draft.agreedServiceStart, draft.serviceTimezone).toISOString();
      review.guidedPriceEvidence = { id: status.agreementId, reviewVersion: review.quoteReviewVersion,
        amount: draft.amount, currency: draft.currency, appointmentInstant: status.appointment };
      return route.fulfill({ json: { quoteReviewVersion: review.quoteReviewVersion } });
    }
    if (p.endsWith("/final-review")) return route.fulfill({ json: review });
    if (p.endsWith("/final-offers") && route.request().method() === "POST") {
      const body = route.request().postDataJSON(); commands.push(body);
      assert.equal(body.manualAgreementId, status.agreementId);
      assert.ok(status.reviewConfirmation);
      if (!offers.length) {
        status.authority = { id: "manual-receipt", actorId: "real-administrator", at: "2030-01-01T12:00:00Z", reason: status.confirmation.reason };
        offers.push({ id: "synthetic-offer", version: 1, amount: "1500.00", currency: "MXN", guided: true, guidedCurrent: true,
        paymentReadiness: { state: "no_link", ready: false, dispatchReady: true },
        deadline: "2031-02-02T15:15:00Z", snapshot: { ...body, terms: draft.terms, exclusions: draft.exclusions,
          quote: { contactEmail: quote.contactEmail }, fulfillment: { mode: "deferred_mover", mover: "pending", resources: "not_reserved" } } });
        status.commercialVersion++;
      }
      if (uncertain) { uncertain = false; return route.fulfill({ status: 503, json: { message: "Respuesta perdida después de preparar" } }); }
      return route.fulfill({ json: offers[0] });
    }
    if (p.endsWith("/final-offers")) return route.fulfill({ json: offers });
    if (p.endsWith("/test-readiness")) return route.fulfill({ json: {
      ready: false, recipient: null, reason: "Test email is not configured in this isolated assignment fixture.",
      intent: null, payloadHash: null, outcome: null,
    } });
    if (p.endsWith("/email-preview")) {
      previews++;
      return route.fulfill({ json: { html: "<h1>Cotización sintética · Mover pendiente</h1>", subject: "Cotización sintética",
        recipient: quote.contactEmail, version: 1, language: "es", paymentLinkPending: true } });
    }
    if (p.endsWith("/send")) {
      sends++; offers[0].acceptedAt = "2030-01-01T12:00:00Z"; offers[0].deliveryState = "accepted";
      return route.fulfill({ json: { accepted: true } });
    }
    if (p.endsWith("/sourcing")) return route.fulfill({ json: {
      route: status.route, required: true, version: status.version, reviewVersion: status.reviewVersion,
      commercialVersion: status.commercialVersion, editable: true, enabled: true, history: [], current: null,
      routeChoice: { canSelect: true, canChange: !routeSetupMissing,
        blocker: routeSetupMissing ? "manual_authority_setup_required" : null,
        blockers: { manual: routeSetupMissing ? "manual_authority_setup_required" : null,
          direct: routeSetupMissing ? "direct_setup_disabled" : null,
          bidding: routeSetupMissing ? "bidding_setup_disabled" : null } },
      holdsEnabled: false, readiness: [], state: "not_started", resourceReadiness: "not_reserved",
    } });
    if (p.endsWith("/sourcing/partners")) return route.fulfill({ json: { partners: [] } });
    if (p.endsWith("/sourcing/bidding")) return route.fulfill({ json: { enabled: true, rounds: [], partners: [] } });
    throw new Error("Unexpected synthetic API " + p);
  });
  try {
    t.diagnostic("Opening isolated manual assignment screen");
    await page.goto(origin, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await openStep("allocation");
    t.diagnostic("Loaded isolated assignment controls");
    const assignment = page.getByTestId("quote-assignment");
    await assignment.getByTestId("sourcing-route-choice").waitFor();
    assert.equal(await page.getByTestId("manual-sourcing-panel").count(), 0, "no unrelated manual warning before route choice");
    assert.equal(await assignment.getByText("Proponer términos al socio", { exact: true }).count(), 0);
    const selector = assignment.locator("#sourcing-route-manual-fixture");
    assert.equal(await selector.isEnabled(), true, "missing installation cannot block local route exploration");
    for (const label of ["Asignación manual", "Asignación directa", "Licitación"]) {
      await selector.click();
      await page.getByRole("option", { name: label, exact: true }).click();
       assert.equal(await assignment.getByRole("button", { name: "Guardar método", exact: true }).isDisabled(), true);
      assert.match(await assignment.getByTestId("saved-sourcing-route").innerText(), /Aún no elegido/);
      assert.equal(status.authority, null);
      assert.equal(commands.length, 0, "exploration never sends a route or authorization command");
    }
    await assignment.getByRole("button", { name: "Descartar cambios", exact: true }).click();
    routeSetupMissing = false;
    await assignment.getByRole("button", { name: "Verificar estado", exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="sourcing-route-choice"]')?.textContent?.includes("no se puede guardar"));
    for (const [value, label] of [["direct", "Asignación directa"], ["bidding", "Licitación"]]) {
      await selector.click();
      await page.getByRole("option", { name: label, exact: true }).click();
      if (status.route) await assignment.getByLabel("Motivo del cambio de método").fill("Cambio deliberado entre métodos sintéticos");
      await assignment.getByRole("button", { name: "Guardar método", exact: true }).click();
      await page.waitForFunction(route => document.querySelector('[data-testid="saved-sourcing-route"]')?.textContent?.includes(route), label);
      if (value === "direct") await assignment.getByText("Proponer términos al socio", { exact: true }).waitFor();
      else {
        await page.getByTestId("commercial-bidding").waitFor();
        assert.equal(await assignment.getByText("Proponer términos al socio", { exact: true }).count(), 0);
      }
      assert.equal(await page.getByTestId("manual-sourcing-panel").count(), 0);
    }
    await selector.click();
    await page.getByRole("option", { name: "Asignación manual", exact: true }).click();
    assert.equal(await assignment.getByRole("button", { name: "Guardar método", exact: true }).isDisabled(), true);
    await assignment.getByLabel("Nota de asignación manual").fill("La asignación se coordina fuera de la plataforma por Comercial");
    await assignment.getByRole("button", { name: "Guardar método", exact: true }).click();
    await assignment.getByRole("button", { name: "Reintentar elección", exact: true }).waitFor();
    const assignmentPacket = commands.at(-1);
    await page.reload(); await openStep("allocation");
    await assignment.getByRole("button", { name: "Reintentar elección", exact: true }).click();
    await page.getByTestId("manual-assignment-audit").waitFor({ state: "attached" });
    assert.deepEqual(commands.at(-1), assignmentPacket);
    assert.match(await page.getByTestId("guided-step-allocation").innerText(), /Pendiente/);
    assert.equal(await assignment.getByText("Historial de Movers", { exact: true }).count(), 0);
    const check = assignment.getByRole("checkbox", { name: "Asignación confirmada", exact: true });
    assert.equal(await check.isChecked(), false, "saved method is not explicit confirmation");
    const savedCommandCount = commands.length;
    await selector.click();
    await page.getByRole("option", { name: "Asignación directa", exact: true }).click();
    assert.equal(await check.isDisabled(), true, "a genuinely different, unsaved method blocks confirmation");
    await selector.click();
    await page.getByRole("option", { name: "Asignación manual", exact: true }).click();
    assert.equal(await check.isEnabled(), true, "returning to the saved method is not an unsaved change");
    assert.equal(await assignment.getByText("Guarda o descarta los cambios del método antes de confirmar.", { exact: true }).count(), 0);
    assert.equal(await assignment.getByRole("button", { name: "Descartar cambios", exact: true }).count(), 0);
    assert.equal(commands.length, savedCommandCount, "exploring and restoring a method sends no command");
    assert.equal(status.authority, null, "note-only confirmation is not send authority");
    await page.reload(); await openStep("allocation");
    assert.equal(await check.isEnabled(), true, "restoring a persisted no-op selection does not disable the checkbox");
    assert.match(await page.getByTestId("guided-step-allocation").innerText(), /Pendiente/, "existing saved receipts stay pending");
    await check.click();
    await assignment.getByRole("button", { name: "Reintentar confirmación", exact: true }).waitFor();
    const uncertainCheck = checkCommands.at(-1);
    assert.equal(await check.isChecked(), false, "failed check does not show success");
    await page.reload(); await openStep("allocation");
    await assignment.getByRole("button", { name: "Reintentar confirmación", exact: true }).click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="Asignación confirmada"]') as HTMLInputElement)?.checked);
    assert.deepEqual(checkCommands.at(-1), uncertainCheck);
    await allocationComplete();
    assert.match(await page.getByTestId("guided-step-allocation").innerText(), /Listo/);
    await page.reload(); await openStep("allocation");
    assert.equal(await check.isChecked(), true, "check survives reload");
    checkConflict = true;
    await check.click();
    await assignment.getByRole("alert").filter({ hasText: "La revisión cambió" }).waitFor();
    assert.equal(await check.isChecked(), true, "conflict retains authoritative checked state");
    await check.click();
    await page.waitForFunction(() => !(document.querySelector('[aria-label="Asignación confirmada"]') as HTMLInputElement)?.checked);
    assert.match(await page.getByTestId("guided-step-allocation").innerText(), /Pendiente/);
    const savedAssignment = structuredClone(status.confirmation);
    await page.reload(); await openStep("allocation");
    assert.equal(await check.isChecked(), false, "withdrawal survives reload");
    assert.deepEqual(status.confirmation, savedAssignment, "withdrawal preserves method and note");
    await check.click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="Asignación confirmada"]') as HTMLInputElement)?.checked);
    await allocationComplete();
    assert.match(await page.getByTestId("guided-step-allocation").innerText(), /Listo/);
    await openStep("allocation");
    await assignment.getByRole("button", { name: "Editar nota", exact: true }).click();
    assert.equal(await check.isDisabled(), true, "unsaved assignment changes cannot be confirmed");
    await assignment.getByLabel("Nota de asignación manual").fill("Comercial actualizó la coordinación manual fuera de la plataforma");
    await assignment.getByRole("button", { name: "Guardar método", exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="guided-step-allocation"]')?.textContent?.includes("Pendiente"));
    await page.reload(); await openStep("allocation");
    assert.equal(await check.isChecked(), false, "changed note needs a new check after refresh");
    await check.click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="Asignación confirmada"]') as HTMLInputElement)?.checked);
    await allocationComplete();
    t.diagnostic("Saved note and verified reversible explicit confirmation");
    const panel = page.getByTestId("manual-sourcing-panel");
    assert.equal(await panel.getByRole("button", { name: "Autorizar acuerdo", exact: true }).count(), 0);
    assert.equal(status.authority, null, "choosing Manual never authorizes sending");
    await openStep("price");
    const appointment = page.locator("#guided-service-start"); await appointment.waitFor();
    assert.equal(await appointment.getAttribute("min"), null);
    assert.equal(await appointment.getAttribute("max"), null);
    await appointment.fill("2031-02-03T09:15");
    await page.getByLabel("Reconozco las diferencias", { exact: false }).check();
    await page.getByLabel("Motivo del cambio de horario").fill("Cliente confirmó explícitamente esta fecha bloqueada fuera del intervalo");
    await page.getByRole("button", { name: "Confirmar acuerdo", exact: true }).click();
    await page.getByTestId("guided-agreement-confirmed").waitFor({ state: "attached" });
    assert.equal(patches[0].preparationDraft.agreedServiceStart, "2031-02-03T09:15");
    assert.equal(patches[0].preparationDraft.scheduleDifferenceAcknowledged, true);
    assert.equal(review.requestedSchedule.availabilityEnd, "2031-01-02");
    await openStep("delivery");
    const prepare = page.getByTestId("guided-prepare-offer"); await prepare.waitFor();
    assert.equal(await prepare.isDisabled(), false, "checked assignment and saved agreement suffice for deliberate preparation");
    assert.match(await page.getByTestId("guided-step-allocation").innerText(), /Listo/, "price save does not require return to Allocation");
    const deliveryPanel = page.getByTestId("guided-review-content-delivery");
    assert.equal(await deliveryPanel.getByRole("button", { name: "Autorizar acuerdo", exact: true }).count(), 0);
    assert.match(await deliveryPanel.textContent() || "", /No registra aceptación de un Mover, pago, reserva de recursos/);
    assert.match(await deliveryPanel.textContent() || "", /1,500.00 MXN/);
    assert.equal(status.authority, null);
    await prepare.click();
    await deliveryPanel.getByRole("alert").filter({ hasText: "servicio no está disponible" }).first().waitFor();
    const first = commands.at(-1);
    await prepare.click();
    assert.deepEqual(commands.at(-1), first, "uncertain preparation retries the exact saved agreement");
    assert.equal(offers.length, 1);
    await page.reload(); await openStep("delivery");
    await page.getByRole("button", { name: "Revisar correo", exact: true }).click();
    await page.locator('iframe[title="Vista previa del correo de cotización"]').waitFor();
    assert.equal(sends, 0, "preparation and preview do not send");
    assert.equal(previews, 1);
    await page.getByRole("button", { name: "Cerrar vista previa", exact: true }).click();
    await page.getByRole("button", { name: "Enviar correo", exact: true }).click();
    assert.equal(sends, 0, "opening send confirmation is not sending");
    await page.getByTestId("confirm-offer-send").click();
    await page.waitForFunction(() => document.body.textContent?.includes("acept"));
    assert.equal(sends, 1);
    status.authority = null; status.reviewConfirmation = null; status.reviewVersion++; review.quoteReviewVersion++;
    review.guidedPriceEvidence = null;
    offers[0].guidedCurrent = false;
    await page.reload(); await openStep("delivery"); await prepare.waitFor();
    assert.equal(await prepare.isDisabled(), true, "stale exact agreement is not send authority");
  } catch (error) {
    console.log("Synthetic parent state", await page.locator("body").innerText());
    console.log("Synthetic retry state", await page.evaluate(() => sessionStorage.getItem("manual-sourcing-command:manual-fixture")));
    throw error;
  } finally { await browser.close(); await vite.close(); await new Promise<void>(r => server.close(() => r())); await rm(directory, { recursive: true, force: true }); }
});
