import { platformOptions } from "./testSupport/platformSelect";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { COMMERCIAL_STAGES, COMMERCIAL_LABELS, commercialGroup, type CommercialState } from "../shared/quoteLifecycle";

// This harness renders actual pages with browser-only synthetic API responses.
// Real route authorization/payment guards are covered by the DB integration tests.
test("stage quote workspaces in both languages on desktop/mobile", { timeout: 420_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "quote-workspace-browser-"));
  const app = express();
  const server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "vite-cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get(["/__quote-status-hooks", "/admin/dashboard/quotes", "/admin/dashboard/quotes/:quoteId", "/dashboard/quotes", "/dashboard/quotes/:quoteId"], async (req, res) => {
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/quoteWorkspaceBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
   const context = await browser.newContext({ reducedMotion: "reduce" });
   context.setDefaultTimeout(15_000);
   context.setDefaultNavigationTimeout(30_000);
   let stage: CommercialState = "submitted_new";
  let commercialDelayMs = 0;
  let commercialOverride: CommercialState | null = null;
  let legacyFallback = false;
  let intakeBlocked = false;
  let deny = false;
  let conflict = false;
  let commands = 0;
  let hasFinalOffer = false;
  let incomplete = false;
  let origin: Record<string, unknown> = {};
  // Administrative work-queue placement returned by the real commercial read.
  let placement: "advanced" | "manual" | null = null;
  const progressionCommands: any[] = [];
  let preparedArtifact = false;
  const detailsMatrixOnly = process.env.QUOTE_DETAILS_MATRIX_ONLY === "true";
  let detailEvidence = false, recordReadError = false;
  const workspacePatches: any[] = [];
  let workspacePatchConflict = false;
  const customer = { id: "client-fixture", fullName: "Customer fixture", email: "customer@example.test", phone: "5550000000" };
  const quote = () => ({
    id: "workspace-fixture", quoteNumber: "QUOTE-FIXTURE", userId: customer.id,
     commercialStage: stage === "needs_review" ? null : stage,
     workflowStatus: stage === "needs_review" ? "confirmed" : stage === "confirmed" ? "closed_won" : stage,
     workflowMode: "dispatch", isPartial: stage === "draft", followUpOwnerId: "admin-fixture",
    followUpOwner: { id: "admin-fixture", fullName: "Owner fixture" },
    contactName: customer.fullName, contactEmail: customer.email, contactPhone: customer.phone, user: customer,
    fromAddress: incomplete ? "" : "Origin fixture", toAddress: incomplete ? "" : "Destination fixture", homeSize: "studio",
    moveDate: "2026-12-20", preferredMoveDates: ["2026-12-20"], blockedMoveDates: ["2026-12-21"],
    moveAvailabilityStart: "2026-12-19", moveAvailabilityEnd: "2026-12-22",
    estimatedCost: "10000", estimatedCurrency: "MXN", priceProposalAmount: "10000.00",
    priceProposalCurrency: "MXN", priceProposalVersion: 1, finalPrice: "10000.00",
    paymentDeadline: "2026-01-01T12:00:00Z", commercialClosedReason: "customer_no_longer_needs",
    inventoryItems: incomplete ? [] : [{ id: "item-fixture", itemName: "Fixture chair", quantity: 2, room: "living", category: "chairs" }],
    quoteServices: [{ service: { id: "packing", nameEn: "Fixture packing", nameEs: "Empaque de prueba" } }], quoteAddOns: [],
    invitations: [], bids: [], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
    adminNotes: "INTERNAL-NOTE-FIXTURE", quoteReviewVersion: 0,
    ...origin,
  });
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
     if (url.hostname !== "127.0.0.1") return route.abort("blockedbyclient");
    if (url.pathname === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "fixture-session" } });
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const p = url.pathname;
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "admin-fixture", fullName: "Owner fixture", email: "admin@example.test", roles: [{ role: "super_admin" }], platformRoles: ["super_admin"], activePlatformRole: "super_admin", effectivePermissions: ["*"] } } });
    if (p.endsWith("/summary.pdf")) return route.fulfill({
      contentType: "application/pdf", headers: { "Content-Disposition": 'attachment; filename="Summary_QUOTE-FIXTURE.pdf"' },
      body: "%PDF-1.4 synthetic summary download",
    });
    if (detailsMatrixOnly && p.endsWith("/final-review/call"))
      return route.fulfill({ status: 409, json: { message: "Synthetic concurrent revision" } });
    if (p.endsWith("/reopening-readiness")) return route.fulfill({ json: {
      version: 1, offerRevisionId: "offer-fixture", ready: stage !== "confirmed",
      holds: stage === "confirmed" ? [{ code: "service" }] : [],
    } });
    if (p.endsWith("/commercial")) {
      if (commercialDelayMs) await new Promise(resolve => setTimeout(resolve, commercialDelayMs));
      if (deny) return route.fulfill({ status: 403, json: { message: "Forbidden" } });
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        if (body.command === "reopen" && placement === "advanced") {
          progressionCommands.push(body);
          placement = null;
          return route.fulfill({ json: { id: "workspace-fixture", commercialStage: "under_review", commercialVersion: 2 } });
        }
        commands++;
        if (conflict) return route.fulfill({ status: 409, json: { message: "Quote changed; reload before retrying", currentOwner: { id: "admin-fixture", fullName: "Owner fixture" }, commercialVersion: 1, commercialStage: stage } });
        stage = "under_review";
        return route.fulfill({ json: { id: "workspace-fixture", commercialStage: stage, commercialVersion: 2,
          followUpOwnerId: "admin-fixture", owner: { id: "admin-fixture", fullName: "Owner fixture" } } });
      }
      return route.fulfill({ json: { stage: commercialOverride || stage, version: 1, fallback: legacyFallback, ambiguous: legacyFallback,
        intakeBlockedReason: intakeBlocked ? "Existing obligations" : null,
        ownerId: "admin-fixture", creatorId: "admin-fixture", ownerAtSendId: null, ownerAtConfirmationId: null,
        completion: stage === "completed" ? { serviceId: "service-fixture", actorId: "admin-fixture", completedAt: "2026-10-25T12:00:00Z", evidenceReference: "synthetic-signed-performance" } : null,
        safeguards: { currentSend: stage !== "submitted_new", fullyPaid: stage === "confirmed", hasFundsOrUncertainty: stage === "confirmed" },
        transitions: [{ toStage: "under_review", blockedReason: null }, { toStage: "sent", blockedReason: "Current-version successful customer delivery evidence is required" }],
        audit: [], reopenBlockedReason: stage === "confirmed" ? "Financial obligations" : null,
        ...(placement ? { workQueueStage: placement === "advanced" ? "sent" : "under_review",
          administrativelyAdvanced: placement === "advanced", advancedWithoutSending: placement === "advanced" } : {}) } });
    }
    if (p.endsWith("/administrative-progression")) {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        progressionCommands.push(body);
        placement = body.action === "advance" ? "advanced" : null;
        return route.fulfill({ json: { advanced: body.action === "advance" } });
      }
      return route.fulfill({ json: { advanced: placement === "advanced", available: true, canManage: true,
        emailRecorded: stage === "sent", evidence: placement === "advanced"
          ? { actorName: "Owner fixture", recordedAt: "2026-11-01T12:00:00Z" } : null } });
    }
    if (p.endsWith("/sent-followup")) return route.fulfill({ json: {
      ...(preparedArtifact ? { artifactPath: "/api/admin/quotes/workspace-fixture/final-offers/offer-fixture/pdf" } : {}),
      finance: { offer: { id: "offer-fixture", version: 1, amount: "10000.00", currency: "MXN" },
        commercialStage: stage, deadline: "2026-01-01T12:00:00Z", timezone: "America/Mexico_City",
        received: "0.00", verified: "0.00", balance: "10000.00", payable: false,
        receipts: [], exceptions: [], followups: [], canOperate: true, canVerify: false },
      acknowledgment: null, sendEvidence: { currentSend: true, providerEvidence: null },
      lastProviderEvidence: null, reminders: [], emailReady: false,
      canOperate: true, canRecover: false, toku: { links: [], events: [], blocked: true },
    } });
    if (p.endsWith("/finance")) return route.fulfill({ json: {
      offer: null, deadline: quote().paymentDeadline, timezone: "UTC", payable: false, received: "0", verified: stage === "confirmed" ? "10000.00" : "0", balance: "10000",
      receipts: [], exceptions: [], followups: [{ id: "f", channel: "phone", outcome: "Fixture follow-up", createdAt: "2026-01-01" }],
      refunds: [], canVerify: false, canApprove: false,
      cancellation: stage === "cancelled" ? { status: "cancelled", reason: "Fixture cancellation", refundStatus: "pending", calculation: { paid: "10000", eligible: "4700", currency: "MXN" } } : null,
    } });
     if (p.endsWith("/paid-handoff")) return route.fulfill({ json: {
       service: null, confirmation: null, receipts: [], verified: stage === "confirmed" ? "10000.00" : "0.00",
     } });
     if (p.endsWith("/record-evidence")) return route.fulfill({ json: {
       review: { state: recordReadError ? "unavailable" : "available", data: recordReadError ? null : {
         details: { originAccess: "Fixture origin access", destinationAccess: "Fixture destination access", specialRequirements: "Fixture access requirement" },
         ...(detailEvidence ? {
           displayedEstimate: { low: "1000", high: "2000", currency: "MXN",
             metrics: { recommendedTruck: "Distinct calculated truck", truckCount: 3, includedMovers: 7, estimatedHours: 8, totalVolumeM3: 42, totalWeightKg: 2345 } },
           estimateApplicability: { state: "recalculated_current", changes: [], range: { low: "1000", high: "2000", currency: "MXN" } },
           preparationDraft: { amount: "9876.00", currency: "MXN", agreedServiceStart: "2030-07-15T23:30", serviceTimezone: "America/Tijuana", terms: "Retained historical terms", pricingReason: "Distinct pricing explanation" },
           guidedPriceEvidence: { id: "agreement", amount: "9876.00", currency: "MXN", appointmentInstant: "2030-07-16T06:30:00.000Z" },
           lastCalculation: { id: "distinct-calculation", at: "2030-07-01T12:34:00Z", outcome: "succeeded" },
         } : {}),
         offers: detailEvidence && ["sent", "confirmed", "needs_review", "completed", "cancelled"].includes(stage) ? [{
           id: "sent-record", version: 2, amount: "9876.00", currency: "MXN", acceptedAt: "2030-01-01T12:00:00Z",
           snapshot: { agreedServiceStart: "2030-07-16T06:30:00.000Z", serviceTimezone: "America/Tijuana", sourcingCommitmentId: "original-mover",
             quote: { contactName: "Distinct frozen recipient", contactEmail: "frozen@example.test", contactPhone: "5551234567" } },
          }] : preparedArtifact ? [{ id: "offer-fixture", version: 1, amount: "10000.00", currency: "MXN",
            deliveryState: stage === "sent" ? "sent" : "prepared", snapshot: {} }] : [],
       } },
       documents: { state: "available", data: [{ title: "Frozen scope · v2", lines: ["Distinct frozen address", "Distinct financial receipt · verified · 1234 MXN"] }] },
       outcomes: { state: "available", data: {
         services: stage === "confirmed" ? [{ id: "distinct-service", serviceNumber: "SRV-000123", stage: "preparation" }] : [],
         cancellations: stage === "cancelled" ? [{ status: "cancelled", reason: "Distinct cancellation reason" }] : [],
         refunds: [], completions: stage === "completed" ? [{ serviceId: "distinct-service", evidenceReference: "Distinct performance evidence", completedAt: "2030-08-01T12:00:00Z" }] : [],
       } },
       manualAssignments: { state: "available", data: [{ id: "manual", reason: "Distinct saved manual note", actorId: "admin-fixture", createdAt: "2030-07-01T12:00:00Z" }] },
       vehicleSelection: { state: recordReadError ? "unavailable" : "available", data: { version: 3, vehicleIds: ["Distinct selected vehicle"],
         reason: "Distinct saved vehicle reason", moverProfileId: "distinct-mover-reference", actorId: "distinct-selection-actor",
         startsAt: "2030-07-15T10:00:00Z", endsAt: "2030-07-15T14:00:00Z", at: "2030-07-01T12:00:00Z" } },
       rosters: { state: recordReadError ? "unavailable" : "available", data: [{ assignmentId: "Distinct roster assignment", version: 2,
         confirmedAt: "2030-07-02T12:00:00Z", confirmedBy: "distinct-confirming-actor",
         draft: [{ crewId: "Distinct draft person", vehicleId: "Distinct draft vehicle", function: "driver" }],
         confirmed: [{ crewId: "Distinct confirmed person", vehicleId: "Distinct confirmed vehicle", function: "helper" }] }] },
       ledger: { state: recordReadError ? "unavailable" : "available", data: {
         receipts: [{ id: "distinct-receipt", offerRevisionId: "frozen-fixture", amount: "2213", currency: "MXN", status: "verified",
           reference: "Distinct bank reference", evidenceReference: "Distinct receipt evidence", transactionFee: "31", feeEvidence: "Distinct fee evidence",
           verifiedAt: "2030-07-02T12:00:00Z", effectiveAt: "2030-07-01T12:00:00Z" }],
         adjustments: [{ id: "distinct-adjustment", status: "draft", reason: "Distinct saved adjustment", originalTotal: "9876", revisedTotal: "9889",
           difference: "13", currency: "MXN", changes: "Distinct saved adjustment changes" }],
       } },
     } });
     if (p.endsWith("/final-review")) return route.fulfill({ status: recordReadError ? 503 : 200, json: {
       details: { originAccess: "Fixture origin access", destinationAccess: "Fixture destination access", agreedHours: "09:00-12:00", specialRequirements: "Fixture access requirement" },
       contactOutcome: "contact_confirmed", quoteReviewVersion: quote().quoteReviewVersion, checklist: {}, missing: ["pricing"], calculated: false,
       ...(detailEvidence ? {
         displayedEstimate: { low: "1000", high: "2000", currency: "MXN" },
         estimateApplicability: { state: "recalculated_current", changes: [], range: { low: "1000", high: "2000", currency: "MXN" } },
         preparationDraft: { amount: "9876.00", currency: "MXN", agreedServiceStart: "2030-07-15T23:30", serviceTimezone: "America/Tijuana", terms: "Retained historical terms" },
         guidedPriceEvidence: { id: "agreement", amount: "9876.00", currency: "MXN", appointmentInstant: "2030-07-16T06:30:00.000Z" },
       } : {}),
        offers: detailEvidence && ["sent", "confirmed", "needs_review", "completed", "cancelled"].includes(stage) ? [{
         id: "sent-record", version: 2, amount: "9876.00", currency: "MXN", acceptedAt: "2030-01-01T12:00:00Z",
          snapshot: { agreedServiceStart: "2030-07-16T06:30:00.000Z", serviceTimezone: "America/Tijuana", sourcingCommitmentId: "original-mover" },
        }] : preparedArtifact ? [{ id: "offer-fixture", version: 1, amount: "10000.00", currency: "MXN",
          deliveryState: stage === "sent" ? "sent" : "prepared", snapshot: {} }] : [],
     } });
     if (p.endsWith("/sourcing")) return route.fulfill({ json: detailEvidence ? {
       route: "direct", history: [{ id: "original-mover", status: "accepted", packet: { partner: { companyName: "Original commercial Mover" } } }],
       current: { id: "new-commercial", status: "accepted", packet: { partner: { companyName: "Saved commercial Mover" } },
         startsAt: "2030-07-16T05:00:00Z", endsAt: "2030-07-17T05:00:00Z", timezone: "America/Tijuana" },
     } : {} });
    if (p.endsWith("/addon-catalog")) return route.fulfill({ json: { ready: true, addOns: [] } });
    if (p.endsWith("/review-workspace")) {
      if (route.request().method() === "PATCH") {
        const body = route.request().postDataJSON();
        workspacePatches.push(body);
        if (workspacePatchConflict) return route.fulfill({ status: 409, json: { message: "Quote changed while the workspace was open" } });
        origin = { ...origin, ...body.intake, inventoryItems: body.inventoryItems,
          quoteReviewVersion: quote().quoteReviewVersion + 1, updatedAt: new Date().toISOString() };
        return route.fulfill({ json: { quote: quote(), changes: ["contactName"] } });
      }
      return route.fulfill({ json: { editable: !deny && stage === "under_review", lockReason: "Locked by stage" } });
    }
    if (p.endsWith("/attachments")) return route.fulfill({ json: { attachments: [{ id: "file", fileName: "Fixture attachment.pdf", mimeType: "application/pdf", fileSize: 120, createdAt: "2026-01-01" }] } });
    if (p.endsWith("/history")) return route.fulfill({ json: { history: [{ id: "history", toStatus: stage, note: "Fixture historical note", createdAt: "2026-01-01" }] } });
    if (p.endsWith("/activity-log")) return route.fulfill({ json: { activityLog: [] } });
    if (p.endsWith("/timeline")) return route.fulfill({ json: {
      events: [{ id: "history:history", occurredAt: "2026-01-01", actor: { kind: "unknown", name: null, availability: "unknown" },
        title: { en: "Historical activity", es: "Actividad histórica" }, details: [{ en: "Fixture historical note", es: "Fixture historical note" }],
        category: "legacy", sources: ["history:history"] }],
      sources: { activity: "ok", history: "ok", audit: "ok", platform: "ok", actors: "ok" },
    } });
    if (p === "/api/admin/quotes/viewing-access") return route.fulfill({ json: { canManage: true } });
    if (p.endsWith("/documents")) return route.fulfill({ json: { documents: [] } });
    if (p.endsWith("/crm-outbox")) return route.fulfill({ json: { entries: [] } });
    if (p.endsWith("/ratings")) return route.fulfill({ json: [] });
    if (p.endsWith("/eligible-owners") || p.endsWith("/team-members")) return route.fulfill({ json: { teamMembers: [{ id: "admin-fixture", fullName: "Owner fixture" }, { id: "other", fullName: "Other owner" }] } });
    if (p === "/api/admin/services") return route.fulfill({ json: { services: [] } });
    if (p === "/api/partner-statuses") return route.fulfill({ json: ["pending", "documents_review", "approved", "active", "suspended", "inactive"].map(key => ({ id: key, key, labelEn: key === "active" ? "Active" : key === "suspended" ? "Suspended" : key, labelEs: key === "active" ? "Activo" : key === "suspended" ? "Suspendido" : key })) });
    if (p === "/api/quote-workflow-statuses") return route.fulfill({ json: [{ id: "legacy", key: "intake", labelEn: "Legacy intake", labelEs: "Intake histórico" }] });
     if (p.includes("/admin/dispatch/quotes/")) return route.fulfill({ json: { quote: quote(), activeOffer: null, assignments: detailEvidence ? [
       { id: "current-operational", status: "accepted", partner: { companyName: "Current operational Mover" } },
     ] : [] } });
    if (p.endsWith("/final-offer")) return route.fulfill({ json: { offer: hasFinalOffer ? {
      id: "offer-fixture", version: 1, amount: "10000", currency: "MXN", deadline: "2026-01-01",
      payable: stage === "sent", paymentRequest: { hostedUrl: "https://example.invalid/checkout" },
      snapshot: { quote: { ...quote(), commercialStage: "under_review" }, inventory: quote().inventoryItems,
        services: [{ internalNote: "CATALOG-PRIVATE-FIXTURE" }], details: {}, terms: "Fixture terms" },
    } : null } });
    if (p.includes("/client/dispatch/")) return route.fulfill({ json: { quote: quote(), activeOffer: null, assignment: null } });
    if (/\/quotes\/workspace-fixture(?:-other)?$/.test(p)) {
      const row = quote();
      if (p.endsWith("-other")) { row.id = "workspace-fixture-other"; row.quoteNumber = "QUOTE-OTHER"; }
      if (p.startsWith("/api/client/")) delete (row as any).adminNotes;
      return route.fulfill({ json: { quote: row } });
    }
    if (p === "/api/admin/quotes" || p === "/api/client/quotes") return route.fulfill({ json: { quotes: [quote()] } });
    if (p.includes("assisted-quotes/drafts")) return route.fulfill({ json: { drafts: [] } });
    if (p.endsWith("/users")) return route.fulfill({ json: { users: [] } });
    if (["/api/services", "/api/addons", "/api/inventory-categories", "/api/truck-types", "/api/quote-workflow-statuses"].includes(p)) return route.fulfill({ json: [] });
    return route.fulfill({ json: {} });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(45000);
  const errors: string[] = [];
   page.on("pageerror", e => errors.push(e.stack || e.message));
  const base = `http://127.0.0.1:${address.port}`;
  const guidanceByStage: Record<CommercialState, { en: string; es: string }> = {
    draft: { en: "Complete and submit request", es: "Completar y enviar solicitud" },
    needs_review: { en: "Check intake and start review", es: "Validar intake e iniciar revisión" },
    submitted_new: { en: "Check intake and start review", es: "Validar intake e iniciar revisión" },
    under_review: { en: "Contact customer and prepare final offer", es: "Contactar cliente y preparar oferta final" },
    sent: { en: "Offer expired · record follow-up", es: "Oferta vencida · registrar seguimiento" },
    confirmed: { en: "Review evidence and operational handoff", es: "Revisar evidencia y entrega a operaciones" },
    completed: { en: "Review service completion evidence", es: "Consultar cierre y evidencia del servicio" },
    cancelled: { en: "Review refund and obligations", es: "Revisar reembolso y obligaciones" },
    lost: { en: "Review reason and possible requote", es: "Revisar motivo y posible recotización" },
  };
  const checkGuidance = async (lang: "en" | "es", expected: string) => {
    const summary = page.getByLabel(lang === "es" ? "Resumen permanente de cotización" : "Persistent quote summary");
    const guidance = summary.locator("p").filter({ hasText: lang === "es" ? /^Siguiente acción:/ : /^Next action:/ });
    await summary.getByText(`${lang === "es" ? "Siguiente acción" : "Next action"}: ${expected}`, { exact: true }).waitFor();
    assert.equal((await guidance.textContent())?.trim(), `${lang === "es" ? "Siguiente acción" : "Next action"}: ${expected}`);
    assert.equal(await page.getByRole("button", { name: /^(Abrir acción|Open action)$/ }).count(), 0);
    assert.equal(await summary.locator("button, a, [role=button], [tabindex]").count(), 0, "summary remains non-interactive");
    assert.ok(await guidance.evaluate(element => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const range = document.createRange();
      range.selectNodeContents(element);
      const lines = Array.from(range.getClientRects());
      const textBottom = Math.max(...lines.map(rect => rect.bottom));
      return style.visibility === "visible" && style.opacity !== "0" &&
        element.scrollWidth <= element.clientWidth &&
        lines.every(rect => rect.left >= box.left - 1 && rect.right <= box.right + 1 &&
          rect.top >= box.top && rect.bottom <= box.bottom) &&
        box.bottom - textBottom <= parseFloat(style.lineHeight) &&
        Math.abs(box.bottom - (element.parentElement!.getBoundingClientRect().bottom -
          parseFloat(getComputedStyle(element.parentElement!).paddingBottom) - 1)) <= 1;
    }), "guidance wraps fully without clipping or empty control space");
  };
  const checkLifecycle = async (lang: "en" | "es", expected: CommercialState | null) => {
    if (expected === "needs_review") expected = "submitted_new";
    assert.equal(await page.getByTestId("commercial-stage-actions").count(), 0,
      "stage actions are no longer mounted in a separate panel above the workspace tabs");
    if (expected) await page.getByTestId("quote-lifecycle-status").getByText(COMMERCIAL_LABELS[expected][lang], { exact: true }).waitFor();
    const tracker = page.getByTestId("quote-lifecycle-tracker");
    const summary = page.getByLabel(lang === "es" ? "Resumen permanente de cotización" : "Persistent quote summary");
    assert.equal(await tracker.count(), 1, "exactly one tracker across all workspaces");
    assert.equal(await summary.getByTestId("quote-lifecycle-tracker").count(), 1);
    assert.equal(await page.getByRole("heading", { name: lang === "es" ? "Ciclo de la cotización" : "Quote lifecycle", exact: true }).count(), 1);
    const linear = ["submitted_new", "under_review", "sent", "closed"];
    const index = expected ? linear.indexOf(commercialGroup(expected)) : -1;
    const reached = expected && ["lost", "cancelled"].includes(expected) ? 0 : Math.max(0, index);
    assert.equal(await tracker.locator('[data-state="complete"]').count(), reached);
    assert.equal(await tracker.locator('[aria-current="step"]').count(), index >= 0 ? 1 : 0,
      "Started stays separate; a closed loss/cancellation never fabricates completed review/send steps");
    assert.equal(await tracker.locator("ol > li").count(), 4, "one closed group, not four sequential sales");
    if (expected) assert.equal((await page.getByTestId("quote-lifecycle-status").textContent())?.trim(), COMMERCIAL_LABELS[expected][lang]);
    assert.ok(await summary.evaluate(element => {
      const tabs = document.querySelector('[role="tablist"]')!;
      const panel = document.querySelector('[role="tabpanel"]')!;
      return !!(element.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING)
        && !!(tabs.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING);
    }), "summary and lifecycle precede tabs, which precede selected workspace content");
  };
  try {
     if (detailsMatrixOnly) {
       for (const lang of ["es", "en"] as const) for (stage of ["submitted_new", "under_review", "sent", "confirmed", "needs_review", "completed", "cancelled"] as const) {
         detailEvidence = stage !== "submitted_new";
         incomplete = stage === "submitted_new";
         for (const width of [1440, 320]) {
           console.info("Quote record case", lang, stage, width);
           await page.setViewportSize({ width, height: 900 });
           await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=${lang}`);
           const tabs = page.locator('nav[role="tablist"]');
           await tabs.getByRole("tab").nth(3).waitFor();
           assert.equal(await tabs.getByRole("tab").count(), 4);
           assert.equal(await tabs.getByRole("tab").nth(0).getAttribute("aria-selected"), "true");
           await tabs.getByRole("tab").nth(1).click();
           const record = page.getByTestId("quote-detail-record");
           await record.waitFor();
           assert.equal(await page.getByTestId("commercial-stage-actions").count(), 0,
             "no separate stage-action panel appears above the tabs");
           const ownerAdministration = record.getByTestId("commercial-owner-administration");
           await ownerAdministration.waitFor();
           assert.equal(await ownerAdministration.getByTestId("manual-stage-action").count(), 0,
             "owner administration preserves assignment without duplicating workflow transitions");
           assert.equal(await ownerAdministration.getByRole("button", {
             name: lang === "es" ? "Asignar / quitar" : "Assign / unassign", exact: true,
           }).count(), 1, "authorized owner assignment remains available in the reference record");
           if (lang === "es" && stage === "under_review") {
             await mkdir("generated-artifacts", { recursive: true });
             await record.scrollIntoViewIfNeeded();
             await page.screenshot({ path: `generated-artifacts/quote-reference-${width}.png` });
           }
           assert.deepEqual(await record.locator(":scope > details > summary").allTextContents(), lang === "es"
             ? ["Cliente", "Ruta y bodega", "Inventario y adicionales", "Estimación", "Asignación", "Precio y fecha", "Vista previa y envío", "Ofertas y pagos · hechos guardados", "Confirmación, servicio y desenlace"]
             : ["Customer", "Route & storage", "Inventory & add-ons", "Estimate", "Assignment", "Price & date", "Preview & send", "Offers & payments · saved facts", "Confirmation, service & outcome"]);
           assert.equal(await page.locator("#quote-workspace-details").count(), 1);
           assert.equal(await page.getByTestId("card-key-details").count(), 0);
           assert.equal(await record.getByTestId("review-pending-checklist").count(), 0);
           assert.equal(await record.locator(':scope > details [role="checkbox"]').count(), 0, "primary reference sections have no approval checkboxes");
           for (const section of ["route", "inventory", "estimate", "assignment", "price", "delivery", "finance-evidence", "outcomes", "files", "editors"]) {
             await record.locator(`[data-record-section="${section}"] > summary`).focus();
             await page.keyboard.press("Enter");
             assert.equal(await record.locator(`[data-record-section="${section}"]`).getAttribute("open"), "", `${section} opens by keyboard`);
           }
           await record.getByText("Fixture attachment.pdf", { exact: true }).waitFor();
           await record.getByRole("button", { name: lang === "es" ? "Reasignar cuenta" : "Reassign account", exact: true }).waitFor();
           if (detailEvidence) {
             await record.getByText("9,876 MXN", { exact: true }).waitFor();
             assert.match(await record.locator('[data-record-section="price"]').innerText(), /23:30.*America\/Tijuana/);
             assert.match(await record.locator('[data-record-section="assignment"]').innerText(), /Current operational Mover/);
             if (["sent", "confirmed", "needs_review"].includes(stage))
               assert.match(await record.locator('[data-record-section="assignment"]').innerText(), /Original commercial Mover/);
             assert.equal(await record.getByTestId("archived-quote-contract").count(), 1);
              for (const text of ["Distinct calculated truck", "distinct-calculation", "Distinct pricing explanation", "Distinct saved manual note",
                "Distinct selected vehicle", "Distinct saved vehicle reason", "Distinct draft person", "Distinct confirmed person",
                "Distinct bank reference", "Distinct receipt evidence", "Distinct fee evidence", "Distinct saved adjustment changes"])
                assert.ok((await record.innerText()).includes(text), text);
              if (stage === "completed") await record.getByText("Distinct performance evidence", { exact: true }).waitFor();
              if (stage === "cancelled") await record.getByText("Distinct cancellation reason", { exact: true }).waitFor();
           } else {
             assert.match(await record.locator('[data-record-section="route"]').innerText(), lang === "es" ? /Origen no proporcionado/ : /Origin not provided/);
             assert.match(await record.locator('[data-record-section="price"]').innerText(), lang === "es" ? /Sin acuerdo final verificable/ : /No verifiable final agreement/);
             assert.match(await record.locator('[data-record-section="estimate"]').innerText(), lang === "es" ? /aplicabilidad sin verificar/ : /applicability unverified/);
           }
           assert.equal(await record.getByTestId("quote-ratings-section").count(), 0);
           await page.evaluate(() => document.documentElement.style.fontSize = "24px");
           await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
           const overflow = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("body *")]
             .filter(el => (el.getBoundingClientRect().right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1) && el.getBoundingClientRect().width > 0)
             .slice(-12).map(el => ({ tag: el.tagName, text: el.textContent?.slice(0, 80), className: el.className })));
           assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${width}/${lang}/${stage}: enlarged text fits ${JSON.stringify(overflow)}`);
           await page.evaluate(() => document.documentElement.style.fontSize = "");
           await record.locator('[data-record-section="delivery"]').getByRole("button", { name: lang === "es" ? "Ofertas y pagos" : "Offers & payments", exact: true }).click();
           await page.locator("#quote-workspace-finance").waitFor();
         }
       }
       incomplete = false; detailEvidence = true; stage = "sent";
       for (const lang of ["es", "en"] as const) {
         origin = { userId: null, user: null, contactName: "Distinct moving contact", contactEmail: "moving-contact@example.test", contactPhone: "5559876543",
           storageExistingAreaM2: "13.7", storageExistingHeightM: "2.9", storageRentalIntent: "no_reservation",
           storageSelectedUnitSnapshot: { code: "DISTINCT-UNIT", usableSizeM2: "18.2", dimensions: "4.55 × 4", floor: "3", priceMxn: "1743", promotion: "Distinct saved promotion", characteristics: ["Distinct unit access"] },
           inventoryItems: [{ id: "distinct-inventory", itemName: "Distinct measured cabinet", quantity: 4, room: "Distinct study", category: "Distinct cabinets",
             notes: "Distinct fragile note", measuredLengthM: "1.37", measuredWidthM: "0.83", measuredHeightM: "2.19" }] };
         await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=${lang}`);
         await page.locator('[data-quote-tab="details"]').click();
         const customerRecord = page.getByTestId("record-customer");
         await customerRecord.getByText("Distinct moving contact", { exact: true }).waitFor();
         await customerRecord.getByText(lang === "es" ? "Sin cuenta vinculada. El contacto principal se conserva." : "No linked account. The primary contact is preserved.", { exact: true }).waitFor();
         assert.doesNotMatch(await customerRecord.innerText(), /Sin cliente asociado|No customer associated/);
         await page.getByText("Distinct frozen recipient", { exact: true }).waitFor();
         for (const section of ["route", "inventory"]) await page.locator(`[data-record-section="${section}"] > summary`).click();
         const routeFacts = await page.locator('[data-record-section="route"]').innerText();
         for (const value of ["13.7", "2.9", "DISTINCT-UNIT", "18.2", "4.55 × 4", "1743", "Distinct saved promotion", "Distinct unit access"])
           assert.ok(routeFacts.includes(value), value);
         const inventoryFacts = await page.locator('[data-record-section="inventory"]').innerText();
         for (const value of ["Distinct measured cabinet", "Distinct study", "Distinct cabinets", "Distinct fragile note", "1.37", "0.83", "2.19"])
           assert.ok(inventoryFacts.includes(value), value);
         origin = { ...origin, userId: "verified-linked", user: { id: "verified-linked", fullName: "Distinct account owner", email: "account-owner@example.test", phone: "5551112233" } };
         await page.evaluate(() => (window as any).fixtureRefreshQuote("workspace-fixture"));
         await customerRecord.getByText("Distinct account owner", { exact: true }).waitFor();
         await customerRecord.getByText("Distinct moving contact", { exact: true }).waitFor();
         await page.getByText("Distinct frozen recipient", { exact: true }).waitFor();
         assert.equal(await customerRecord.getByText("account-owner@example.test", { exact: true }).count(), 1);
       }
       origin = {}; incomplete = false; detailEvidence = false; stage = "under_review";
       await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=en`);
       const callDraft = page.getByRole("textbox", { name: "General call comment", exact: true });
       await callDraft.fill("Retain this unsaved conversation across workspace changes");
       await page.locator('[data-quote-tab="details"]').click();
       await page.locator('[data-record-section="editors"] > summary').click();
       await page.getByRole("button", { name: "Open intake details", exact: true }).click();
       await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
       await page.locator('[data-quote-tab="stage"]').click();
       assert.equal(await callDraft.inputValue(), "Retain this unsaved conversation across workspace changes");
       await page.getByTestId("review-call-summary").getByRole("button", { name: "Save comment", exact: true }).click();
       await page.getByTestId("review-call-summary").getByText("The review changed.", { exact: false }).waitFor();
       await page.locator('[data-quote-tab="details"]').click();
       await page.locator('[data-quote-tab="stage"]').click();
       assert.equal(await callDraft.inputValue(), "Retain this unsaved conversation across workspace changes", "conflicts and tab switches preserve the unsaved draft");
       origin = { workflowMode: "legacy", workflowStatus: "bidding_open", biddingClosesAt: "2030-07-15T12:00:00Z",
         bids: [{ id: "legacy-bid", amount: "1000", currency: "MXN", status: "submitted", adminReviewStatus: "pending",
           clientPreferenceRank: 1, moverProfile: { id: "legacy-mover", companyName: "Legacy Mover" } }],
         invitations: [{ id: "legacy-invitation", status: "invited", moverProfile: { id: "invited", companyName: "Invited Mover" } }] };
       await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=en`);
       await page.locator('[data-quote-tab="details"]').click();
       await page.locator('[data-record-section="assignment"] > summary').click();
       await page.getByText("Legacy bidding management", { exact: true }).click();
       for (const name of ["Approve", "Reject", "Invite Movers", "Remove", "Edit deadline", "Close bidding"])
         assert.equal(await page.getByRole("button", { name, exact: true }).isVisible(), true, `${name} legacy capability remains reachable`);
       origin = {}; placement = "advanced";
       await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=es`);
       await page.locator('[data-quote-tab="details"]').click();
       const record = page.getByTestId("quote-detail-record");
       await record.locator('[data-record-section="delivery"] > summary').click();
       await record.getByText("Avanzada sin enviar", { exact: true }).waitFor();
       assert.equal(commands, 0, "reference browsing never mutates lifecycle");
       placement = null; deny = true; recordReadError = true;
       await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=en`);
       await page.locator('[data-quote-tab="details"]').click();
       await record.getByText("Saved evidence could not be verified.", { exact: false }).waitFor();
       await record.locator('[data-record-section="editors"] > summary').click();
       await record.getByRole("button", { name: "Open intake details", exact: true }).click();
       const dialog = page.getByRole("dialog");
       assert.equal(await dialog.getByRole("button", { name: "Save changes", exact: true }).isDisabled(), true);
       assert.deepEqual(errors, []);
       return;
     }
     // A bounded matrix exercises this repair without claiming the much broader
     // editor/payment/accessibility journey below has passed.
     const intakeMatrixOnly = process.env.QUOTE_INTAKE_MATRIX_ONLY === "true";
     const startedMatrixOnly = process.env.QUOTE_STARTED_MATRIX_ONLY === "true";
     const commercialMatrixOnly = process.env.QUOTE_COMMERCIAL_MATRIX_ONLY === "true";
     const closedMatrixOnly = process.env.QUOTE_CLOSED_MATRIX_ONLY === "true";
     const boundedMatrix = intakeMatrixOnly || startedMatrixOnly || commercialMatrixOnly || closedMatrixOnly;
     if (!intakeMatrixOnly && !startedMatrixOnly && !commercialMatrixOnly) {
       // "Avanzar sin enviar": the quote page uses the Sales placement while the
       // stored stage stays En revisión, with honest not-sent labelling.
       await page.setViewportSize({ width: 1440, height: 900 });
       stage = "under_review"; placement = "advanced"; preparedArtifact = true;
       const summary = page.getByLabel("Resumen permanente de cotización");
       const tracker = page.getByTestId("quote-lifecycle-tracker");
       for (const reload of [false, true]) {
         if (reload) await page.reload(); else await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=es`);
         await page.getByTestId("quote-lifecycle-not-sent").getByText("Avanzada sin enviar", { exact: true }).waitFor();
         assert.equal((await tracker.locator('[aria-current="step"]').textContent())?.trim(), "3Enviada al cliente · sin enviar");
         assert.equal(await tracker.locator('[data-state="complete"]').count(), 2);
         await checkGuidance("es", guidanceByStage.sent.es);
         await page.locator('nav[role="tablist"]').getByRole("tab").nth(0).getByText("Enviada al cliente · sin enviar", { exact: true }).waitFor();
         // The focused workspace replaces the two duplicate stage panels.
         assert.equal(await page.getByTestId("commercial-guard-stage").count(), 0);
         assert.equal(await page.getByRole("button", { name: "Cerrada – Realizada", exact: true }).count(), 0,
           "a future completion action is absent from Enviada");
         assert.equal(await page.getByTestId("manual-stage-action").getByRole("button", { name: "Enviada al cliente", exact: true }).count(), 0,
           "no blocked transition to the stage the quote is already shown in");
         const followup = page.getByTestId("sent-quote-followup");
         await followup.getByTestId("sent-followup-not-sent").waitFor();
         await followup.getByRole("heading", { name: "Avanzada sin enviar", exact: true }).waitFor();
         assert.equal(await followup.getByRole("heading", { name: "Enviada al cliente", exact: true }).count(), 0, "no claim that an email was sent");
         assert.equal(await page.getByText(/se envió sin enlace de pago/).count(), 0, "no claim that a payment link was delivered");
         assert.equal(await page.getByText("Contactar cliente y preparar oferta final", { exact: false }).count(), 0);
         // A prepared, unsent offer PDF is never labelled as sent, even if a
         // stale send flag is present in the follow-up read.
         assert.equal(await followup.getByText("Documentos y revisiones", { exact: true }).count(), 0,
           "document history is not duplicated in the payment workspace");
         await page.getByRole("tab", { name: "Todos los detalles", exact: true }).click();
         const deliveryRecord = page.locator('[data-record-section="delivery"]');
         await deliveryRecord.locator("summary").click();
         await deliveryRecord.getByText("Avanzada sin enviar", { exact: true }).waitFor();
         await deliveryRecord.getByText("Versión 1 · Preparado · no acredita envío", { exact: true }).waitFor();
         assert.equal(await deliveryRecord.getByText("Evidencia de envío registrada", { exact: true }).count(), 0);
         await page.locator('nav[role="tablist"]').getByRole("tab").nth(0).click();
       }
        await page.getByTestId("sent-quote-followup").getByRole("button", { name: "Volver a revisión", exact: true }).click();
        await page.getByRole("dialog").getByRole("button", { name: "Confirmar regreso", exact: true }).click();
       // No reload: the lifecycle, next action and workspace refresh together.
       await summary.getByTestId("quote-lifecycle-status").getByText(COMMERCIAL_LABELS.under_review.es, { exact: true }).waitFor();
        assert.equal(progressionCommands.at(-1)?.command, "reopen");
        assert.equal(progressionCommands.at(-1)?.expectedVersion, 1, "the consolidated action uses the verified commercial version");
       assert.equal(await page.getByTestId("quote-lifecycle-not-sent").count(), 0);
       await checkGuidance("es", guidanceByStage.under_review.es);
       await page.getByTestId("sent-quote-followup").waitFor({ state: "detached" });
       // A real stored send with current send evidence keeps the sent label.
       stage = "sent"; placement = null;
       await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=es`);
        await page.getByTestId("sent-quote-followup").getByRole("heading", { name: "Pago y seguimiento", exact: true }).waitFor();
       assert.equal(await page.getByTestId("commercial-guard-stage").count(), 0);
       assert.equal(await page.getByTestId("quote-lifecycle-not-sent").count(), 0);
        await page.getByRole("tab", { name: "Todos los detalles", exact: true }).click();
        const sentDocument = page.locator('[data-record-section="delivery"]');
        await sentDocument.locator("summary").click();
        await sentDocument.getByText("Evidencia de envío registrada", { exact: true }).waitFor();
        await sentDocument.getByText("Versión 1 · Enviado", { exact: true }).waitFor();
       // Really emailed, awaiting manual confirmation: stays En revisión.
       placement = "manual";
       await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=es`);
       await summary.getByTestId("quote-lifecycle-status").getByText(COMMERCIAL_LABELS.under_review.es, { exact: true }).waitFor();
       assert.equal((await tracker.locator('[aria-current="step"]').textContent())?.trim(), "2En revisión");
       assert.equal(await page.getByTestId("quote-lifecycle-not-sent").count(), 0);
       assert.equal(await page.getByTestId("sent-quote-followup").count(), 0);
       placement = null; preparedArtifact = false;
       assert.deepEqual(errors, []);
       if (process.env.QUOTE_ADMIN_PLACEMENT_ONLY === "true") return;
     }
     for (const width of commercialMatrixOnly ? [1440, 320] : closedMatrixOnly ? [1440, 320] : boundedMatrix ? [1440, 390] : [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      for (const lang of ["en", "es"] as const) {
         for (stage of closedMatrixOnly ? [...COMMERCIAL_STAGES, "draft", "needs_review"] as const : commercialMatrixOnly ? ["under_review", "completed"] as const : startedMatrixOnly ? ["draft", "submitted_new"] as const : intakeMatrixOnly ? ["submitted_new", "under_review"] as const : [...COMMERCIAL_STAGES, "draft", "needs_review"] as const) {
          if (commercialMatrixOnly) console.info("Commercial header matrix", width, lang, stage);
          if (intakeMatrixOnly) console.info("Intake matrix case", width, lang, stage);
          if (intakeMatrixOnly) origin = { commercialStage: "submitted_new", workflowStatus: "submitted", commercialState: "submitted_new" };
          if (startedMatrixOnly) origin = { quoteOrigin: "public" };
          await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=${lang}`, { waitUntil: "domcontentloaded" });
          if (intakeMatrixOnly) console.info("Intake matrix page loaded");
           const tabs = page.locator('nav[role="tablist"]');
           await tabs.getByRole("tab").nth(3).waitFor();
           const summaryDownload = page.getByTestId("button-download-summary");
           assert.equal(await summaryDownload.count(), 1, "summary exists at every stage without documents");
           if (stage === "submitted_new") {
             const downloading = page.waitForEvent("download");
             await summaryDownload.click();
             assert.equal((await downloading).suggestedFilename(), "Summary_QUOTE-FIXTURE.pdf");
           }
          assert.equal(await tabs.getByRole("tab").count(), 4);
           const stageTab = tabs.getByRole("tab").nth(0);
           const stageLabel = stageTab.locator("span").nth(1);
           const expectedLabel = COMMERCIAL_LABELS[stage][lang];
           await stageLabel.getByText(expectedLabel, { exact: true }).waitFor();
           if (stage === "needs_review") {
             await page.getByTestId("commercial-evidence-conflict").waitFor();
             assert.doesNotMatch(await page.locator("body").innerText(), /Registro histórico — requiere revisión|Historical record — review required/);
           }
           assert.equal(await stageTab.locator("span").nth(0).textContent(), lang === "es" ? "Espacio de etapa" : "Stage workspace");
           const checkStageTab = async (selected: boolean) => {
              await stageLabel.getByText(expectedLabel, { exact: true }).waitFor();
             assert.equal(await stageTab.getAttribute("aria-selected"), String(selected));
             assert.equal(await stageLabel.textContent(), expectedLabel);
             assert.ok(await stageLabel.isVisible());
             assert.ok(await stageTab.evaluate(button => {
               const label = button.lastElementChild!;
               const range = document.createRange();
               range.selectNodeContents(label);
               const box = button.getBoundingClientRect();
               const style = getComputedStyle(label);
               return style.visibility === "visible" && style.opacity !== "0" &&
                 Array.from(range.getClientRects()).every(rect =>
                   rect.left >= box.left && rect.right <= box.right && rect.top >= box.top && rect.bottom <= box.bottom) &&
                 button.scrollWidth <= button.clientWidth && button.scrollHeight <= button.clientHeight;
             }), `${width}/${lang}/${stage}: full stage label fits selected=${selected}`);
           };
           await checkStageTab(true);
           if (stage === "submitted_new" || stage === "needs_review") {
            const nueva = page.getByTestId("nueva-intake");
            await nueva.waitFor();
            assert.deepEqual(await nueva.locator("h2").allTextContents(), lang === "es"
              ? ["Cliente", "Resumen de solicitud", "Adicionales seleccionados", "Origen del lead"]
              : ["Customer", "Request summary", "Selected add-ons", "Lead origin"]);
            assert.equal(await nueva.getByText("Fixture chair", { exact: true }).count(), 0, "Nueva has no item-by-item detail");
            assert.equal(await nueva.getByTestId("intake-availability").count(), 0);
            assert.equal(await nueva.getByText("Fixture attachment.pdf", { exact: true }).count(), 0);
          } else {
            assert.equal(await page.getByTestId("nueva-intake").count(), 0, "later stages do not receive the Nueva overview");
          }
          assert.ok(await page.getByLabel(lang === "en" ? "Persistent quote summary" : "Resumen permanente de cotización").getByText(COMMERCIAL_LABELS[stage as keyof typeof COMMERCIAL_LABELS][lang], { exact: false }).count());
           await checkGuidance(lang, guidanceByStage[stage][lang]);
            await checkLifecycle(lang, stage);
            const summary = page.getByLabel(lang === "es" ? "Resumen permanente de cotización" : "Persistent quote summary");
            assert.ok(await summary.evaluate(element => element.getBoundingClientRect().height <= (innerWidth >= 1024 ? 250 : 390)),
              `${width}/${lang}/${stage}: compact normal summary height`);
            await page.getByTestId("button-back-to-quotes").scrollIntoViewIfNeeded();
            await tabs.scrollIntoViewIfNeeded();
            assert.ok(await tabs.evaluate(element => {
              const summary = document.querySelector('[data-testid="quote-lifecycle-tracker"]')!.closest("section")!;
              const box = element.getBoundingClientRect();
              return box.top >= summary.getBoundingClientRect().bottom - 1 && box.top >= 0;
            }), "scrolling to tabs does not hide them under the summary");
          if (stage === "under_review" && lang === "en") {
            await mkdir("generated-artifacts", { recursive: true });
            await page.screenshot({ path: `generated-artifacts/quote-workspace-${width}.png` });
          }
          await tabs.getByRole("tab").nth(1).click();
           await checkStageTab(false);
          await page.locator('[data-record-section="files"] > summary').click();
          await page.getByTestId("quote-detail-record").getByText("Fixture attachment.pdf", { exact: true }).waitFor();
          await page.locator('[data-record-section="route"] > summary').click();
          await page.getByTestId("quote-detail-record").getByText("Fixture origin access", { exact: true }).waitFor();
          await page.getByTestId("quote-detail-record").waitFor();
           await checkLifecycle(lang, stage);
           assert.equal(await page.getByTestId("card-canonical-lifecycle").getByTestId("quote-lifecycle-tracker").count(), 0);
           assert.ok(await page.getByTestId("quote-detail-record").evaluate(element =>
             !!(document.querySelector('[role="tablist"]')!.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)),
             "reference record stays below navigation");
          await page.locator('[data-record-section="inventory"] > summary').click();
           await page.locator('[data-record-section="inventory"]').getByText(/^Fixture chair · \d+$/).waitFor();
          await tabs.getByRole("tab").nth(2).click();
           await checkStageTab(false);
          await page.getByText(/Fixture historical note/).waitFor();
           await checkLifecycle(lang, stage);
           await tabs.getByRole("tab").nth(3).click();
           await page.locator("#quote-workspace-finance[role=tabpanel]").waitFor();
            await checkLifecycle(lang, stage);
           // Every panel is reachable using keyboard navigation as well as clicks.
           await stageTab.focus();
           for (const index of [1, 2, 3]) {
             await page.keyboard.press("ArrowRight");
             const tab = tabs.getByRole("tab").nth(index);
             assert.equal(await tab.getAttribute("aria-selected"), "true");
             assert.ok(await tab.evaluate(button => button === document.activeElement));
             const id = await tab.getAttribute("aria-controls");
             await page.locator(`[id="${id}"][role="tabpanel"]`).waitFor();
           }
          await tabs.getByRole("tab").nth(0).focus();
          await page.keyboard.press("End");
          assert.equal(await tabs.getByRole("tab").nth(3).getAttribute("aria-selected"), "true");
           await checkStageTab(false);
           assert.ok(await tabs.getByRole("tab").nth(3).evaluate(button => button === document.activeElement && button.matches(":focus-visible") && getComputedStyle(button).boxShadow !== "none"));
           await page.keyboard.press("ArrowRight");
           await checkStageTab(true);
           assert.ok(await stageTab.evaluate(button => button === document.activeElement));
           await page.keyboard.press("ArrowLeft");
           assert.equal(await tabs.getByRole("tab").nth(3).getAttribute("aria-selected"), "true");
           await page.keyboard.press("Home");
           await checkStageTab(true);
           assert.equal(await stageTab.getAttribute("tabindex"), "0");
           assert.equal(await tabs.locator('[tabindex="0"]').count(), 1);
           const panelId = await stageTab.getAttribute("aria-controls");
           assert.equal(await page.locator(`[id="${panelId}"][role="tabpanel"]`).count(), 1);
           assert.ok(await page.getByTestId("button-record-follow-up").evaluate(element => {
             const box = element.getBoundingClientRect();
             return box.left >= 0 && box.right <= innerWidth + 1;
           }), "existing quote-header actions stay readable within the viewport");
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1
            ? Array.from(document.querySelectorAll("button, input, textarea, select, pre, p, h3")).filter(element =>
              element.getBoundingClientRect().right > innerWidth + 1).map(element => ({
                tag: element.tagName, text: element.textContent?.slice(0, 100), classes: element.className,
              })) : []);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
            `${width}/${lang}/${stage} must fit viewport: ${JSON.stringify(overflow)}`);
        }
     if (boundedMatrix) {
       console.info(`${closedMatrixOnly ? "Closed outcome" : commercialMatrixOnly ? "Commercial header" : startedMatrixOnly ? "Iniciada/Nueva" : "Nueva/under-review"} matrix only: full editor/payment journey intentionally not run`);
       if (width === (commercialMatrixOnly || closedMatrixOnly ? 320 : 390) && lang === "es") return;
       continue;
     }
     // Exercise the actual call editor, not just static tab navigation.
     stage = "under_review";
     origin = {};
     await page.setViewportSize({ width: 1440, height: 900 });
     await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=en`);
     await page.getByTestId("review-call-sections").waitFor();
     await page.getByRole("button", { name: "Edit request", exact: true }).click();
     const callDialog = page.getByRole("dialog");
     await callDialog.getByLabel("Customer name", { exact: true }).fill("Reviewed Customer Fixture");
     await callDialog.getByRole("button", { name: "Save changes", exact: true }).click();
     await callDialog.waitFor({ state: "hidden" });
     await page.locator("#quote-workspace-stage").getByText("Reviewed Customer Fixture", { exact: true }).waitFor();
     assert.equal(workspacePatches.at(-1).expectedReviewVersion, 0);
     assert.equal(await page.getByText("Another revision changed the data.", { exact: false }).count(), 0, "own saves are not conflicts");
     const callTabs = page.getByRole("tablist");
     const outcome = page.getByLabel("Customer contact outcome", { exact: true });
     await outcome.fill("No answer; follow up tomorrow");
     await callTabs.getByRole("tab").nth(1).click();
     await callTabs.getByRole("tab").nth(0).click();
     assert.equal(await outcome.inputValue(), "No answer; follow up tomorrow", "tab changes retain unsaved call evidence");
     await page.getByRole("button", { name: "Edit request", exact: true }).click();
     assert.equal(await callDialog.getByLabel("Customer name", { exact: true }).inputValue(), "Reviewed Customer Fixture");
     await callDialog.getByLabel("Customer name", { exact: true }).fill("Never silently overwrite");
     workspacePatchConflict = true;
     await callDialog.getByRole("button", { name: "Save changes", exact: true }).click();
     await callDialog.getByText("Quote changed while the workspace was open", { exact: true }).waitFor();
     assert.equal(await callDialog.getByLabel("Customer name", { exact: true }).inputValue(), "Never silently overwrite");
     await callDialog.getByRole("button", { name: "Cancel", exact: true }).click();
     workspacePatchConflict = false;
     await page.reload();
     await page.getByRole("button", { name: "Edit request", exact: true }).click();
     assert.equal(await callDialog.getByLabel("Customer name", { exact: true }).inputValue(), "Reviewed Customer Fixture", "saved intake survives reload");
     await callDialog.getByRole("button", { name: "Cancel", exact: true }).click();
     origin = {};
     for (const width of [1440, 390]) {
       await page.setViewportSize({ width, height: 900 });
       for (const lang of ["en", "es"] as const) {
         // Later action scenarios change viewport size; restore each language's
         // advertised viewport before its stage/layout matrix.
         await page.setViewportSize({ width, height: 900 });
         stage = "submitted_new";
         await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=${lang}`);
         const stageLabel = page.getByRole("tablist").getByRole("tab").nth(0).locator("span").nth(1);
         await stageLabel.getByText(COMMERCIAL_LABELS.submitted_new[lang], { exact: true }).waitFor();
         let navigations = 0;
         const onNavigate = () => { navigations++; };
         page.on("framenavigated", onNavigate);
         await page.getByRole("button", { name: lang === "es" ? "Pasar a Revisión" : "Move to review", exact: true }).click();
         const claimDialog = page.getByRole("dialog");
         await claimDialog.getByLabel(lang === "es" ? "Motivo de avance (obligatorio)" : "Transition reason (required)").fill("Revisión de la solicitud");
         await claimDialog.getByRole("button", { name: lang === "es" ? "Confirmar cambio" : "Confirm change", exact: true }).click();
         await stageLabel.getByText(COMMERCIAL_LABELS.under_review[lang], { exact: true }).waitFor();
         assert.equal(stage, "under_review");
          await checkLifecycle(lang, "under_review");
         assert.equal(navigations, 0, "successful transition updates the label without a reload");
         page.off("framenavigated", onNavigate);
         await page.getByRole("tablist").getByRole("tab").nth(1).click();
         assert.equal(await stageLabel.textContent(), COMMERCIAL_LABELS.under_review[lang]);
       }
     }
     assert.equal(commands, 4);
     commands = 0;
      }
    }
      // Raw missing/invalid historical stage uses authoritative server New,
      // not client inference, in both languages. Its warning does not gate review.
      for (const lang of ["en", "es"] as const) {
        stage = "submitted_new";
        legacyFallback = true;
        origin = { commercialStage: null, workflowStatus: "unknown_legacy", commercialState: "submitted_new" };
        await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=${lang}`);
        await checkLifecycle(lang, "submitted_new");
        await page.getByTestId("historical-evidence-warning").waitFor();
        const button = page.getByRole("button", { name: lang === "es" ? "Pasar a Revisión" : "Move to review", exact: true });
        assert.equal(await button.isEnabled(), true);
        await button.click();
        const dialog = page.getByRole("dialog");
        await dialog.getByLabel(lang === "es" ? "Motivo de avance (obligatorio)" : "Transition reason (required)").fill("Revisión de la solicitud");
        await dialog.getByRole("button", { name: lang === "es" ? "Confirmar cambio" : "Confirm change", exact: true }).click();
        await checkLifecycle(lang, "under_review");
        stage = "submitted_new";
        intakeBlocked = true;
        await page.reload();
        await checkLifecycle(lang, "submitted_new");
        assert.equal(await button.isEnabled(), true, "retained obligations do not block review ownership");
        intakeBlocked = false;
      }
      legacyFallback = false;
      origin = {};
      commands = 0;
      // 640 CSS pixels models a 1280px desktop at 200% browser zoom;
     // independently enlarge root text to exercise wrapping, not just scaling.
     stage = "under_review";
     origin = { contactName: "Long customer identity ".repeat(8) };
     for (const width of [1440, 640, 390]) for (const lang of ["en", "es"] as const) {
       await page.setViewportSize({ width, height: 900 });
       await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=${lang}`);
       const tabs = page.locator('nav[role="tablist"]');
       await tabs.getByRole("tab").nth(3).waitFor();
       await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
       for (const index of [0, 1, 2, 3]) {
         const tab = tabs.getByRole("tab").nth(index);
         await tab.focus();
         await page.keyboard.press("Enter");
         await tab.scrollIntoViewIfNeeded();
         assert.equal(await tab.getAttribute("aria-selected"), "true");
         assert.ok(await tab.evaluate(element => {
           const box = element.getBoundingClientRect();
           const summary = document.querySelector('[data-testid="quote-lifecycle-tracker"]')!.closest("section")!;
           return box.left >= 0 && box.right <= innerWidth + 1 &&
             box.top >= 0 && box.bottom <= innerHeight &&
             (getComputedStyle(summary).position !== "sticky" || box.top >= summary.getBoundingClientRect().bottom - 1) &&
             element.scrollHeight <= element.clientHeight + 1;
         }), `${width}/${lang}: enlarged-text tab ${index} is reachable and not covered`);
       }
       await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
     }
     origin = {};
     stage = "submitted_new";
     for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      for (const lang of ["en", "es"] as const) {
        for (const scenario of [
          { stage: "submitted_new", data: { followUpOwnerId: null, followUpOwner: null }, en: "Assign an owner", es: "Asignar responsable" },
          { stage: "sent", data: { followUpOwnerId: null, followUpOwner: null }, en: "Assign an owner", es: "Asignar responsable" },
          { stage: "confirmed", data: { followUpOwnerId: null, followUpOwner: null }, en: "Assign an owner", es: "Asignar responsable" },
          { stage: "sent", data: { paymentDeadline: "2099-12-31T12:00:00Z" }, en: "Verify full payment and follow up", es: "Verificar pago completo y dar seguimiento" },
          { stage: "sent", data: { priceClientResponse: "change_requested" }, en: "Review customer changes", es: "Revisar cambios solicitados" },
        ] as const) {
          stage = scenario.stage;
          origin = scenario.data;
          await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=${lang}`);
          await checkGuidance(lang, scenario[lang]);
        }
      }
    }
    origin = {};
    stage = "submitted_new";
    const longName = "Creator".repeat(35);
    const longCampaign = "Campaign".repeat(40);
    const longUrl = `https://example.test/${"long-path".repeat(40)}`;
    const originCases = [
      { data: { quoteOrigin: "assisted", creator: { fullName: "Original creator", email: "original@example.test" }, followUpOwner: { fullName: "Replacement owner" } }, capture: ["Assisted sale", "Venta asistida"], creator: "Original creator" },
      { data: { quoteOrigin: "assisted", creator: { fullName: longName }, utmSource: "google", utmMedium: "cpc", partner: "partner".repeat(40), utmCampaign: longCampaign, utmTerm: "term-fixture", utmContent: "content-fixture", landingPage: longUrl, referrerUrl: longUrl }, capture: ["Assisted sale", "Venta asistida"], creator: longName, channel: "google" },
      { data: { quoteOrigin: "assisted", creator: { fullName: " ", email: "creator@example.test" } }, capture: ["Assisted sale", "Venta asistida"], creator: "creator@example.test" },
      { data: { quoteOrigin: "assisted", creator: null, createdBy: { fullName: "Not the creator" }, actingEmployeeId: "acting", followUpOwner: { fullName: "Not the creator" } }, capture: ["Assisted sale", "Venta asistida"], creator: null },
      { data: { quoteOrigin: "assisted", creator: { fullName: " ", email: "" } }, capture: ["Assisted sale", "Venta asistida"], creator: null },
      { data: { quoteOrigin: "self_service", creator: { fullName: "Must not disclose" } }, capture: ["Self-service", "Autoservicio"] },
      { data: { quoteOrigin: "public" }, capture: ["Public form (self-service)", "Formulario público (autoservicio)"] },
      { data: {}, capture: null },
      { data: { quoteOrigin: "future_unknown", utmCampaign: "Campaign only", landingPage: "/landing-only" }, capture: null },
      { data: { utmSource: "source-only" }, capture: null, channel: "source-only" },
      { data: { utmMedium: "medium-only" }, capture: null, channel: "medium-only" },
      { data: { referrerUrl: longUrl }, capture: null, channel: longUrl },
    ];
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [index, lang] of (["en", "es"] as const).entries()) {
        const missing = lang === "en" ? "Not recorded" : "No registrado";
        for (const scenario of originCases) {
          origin = scenario.data;
          await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=${lang}`);
          const card = page.getByTestId("lead-origin");
          assert.equal(await card.count(), 0, "origin stays in the details tab");
          await page.getByRole("tab").nth(1).click();
          await page.locator('[data-record-section="attribution"] > summary').click();
          await card.waitFor();
          assert.equal(await card.getByTestId("lead-capture").textContent(), scenario.capture?.[index] || missing);
          const channel = await card.getByTestId("lead-channel").textContent();
          if (scenario.channel) assert.ok(channel?.includes(scenario.channel));
          else assert.equal(channel, scenario.data.quoteOrigin === "assisted" ? scenario.capture?.[index] : missing,
            "assisted capture is explicit; missing tags never prove a marketing channel");
          if ("creator" in scenario) {
            assert.equal((await card.getByTestId("lead-creator").textContent())?.trim(), scenario.creator || missing);
            if (scenario.data.creator?.fullName === "Original creator") {
              assert.equal((await card.getByTestId("lead-creator-email").textContent())?.trim(), "original@example.test");
            }
            assert.equal(await card.getByText("Replacement owner", { exact: true }).count(), 0);
            assert.equal(await card.getByText("Not the creator", { exact: true }).count(), 0);
          } else {
            assert.equal(await card.getByTestId("lead-creator").count(), 0);
          }
          if ("utmCampaign" in scenario.data && scenario.data.utmCampaign === longCampaign) {
            for (const value of [longCampaign, longUrl, "term-fixture", "content-fixture"]) {
              assert.ok(await card.getByText(value, { exact: true }).count(), `full value stays readable: ${value.slice(0, 30)}`);
            }
            await mkdir("generated-artifacts", { recursive: true });
            await card.screenshot({ path: `generated-artifacts/lead-origin-${width}-${lang}.png` });
          }
          assert.ok(await card.evaluate(element => element.scrollWidth <= element.clientWidth + 1), "origin card must not overflow");
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${width}/${lang} origin must fit viewport`);
        }
        origin = { quoteOrigin: "assisted", creator: { fullName: "Original creator" }, followUpOwner: { fullName: "Another owner" } };
        await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=${lang}`);
        await page.getByRole("tab").nth(1).click();
        await page.locator('[data-record-section="attribution"] > summary').click();
        await page.getByTestId("lead-creator").waitFor();
        assert.equal((await page.getByTestId("lead-creator").textContent())?.trim(), "Original creator", "owner changes do not change original attribution");
      }
    }
    origin = {};
    // Keep the summary authoritative even when operational labels disagree,
    // during a delayed verification, and while navigating without a page reload.
    for (const lang of ["en", "es"] as const) {
      stage = "confirmed";
      commercialOverride = "under_review";
      await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=${lang}`);
      await page.getByTestId("quote-lifecycle-status").getByText(COMMERCIAL_LABELS.under_review[lang], { exact: true }).waitFor();
      await checkLifecycle(lang, "under_review");
      commercialOverride = null;
      commercialDelayMs = 1200;
      await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=${lang}`);
      await page.getByTestId("quote-lifecycle-status").getByText(lang === "es" ? "Verificando etapa comercial" : "Verifying commercial stage", { exact: true }).waitFor();
      await checkLifecycle(lang, null);
      await page.getByTestId("quote-lifecycle-status").getByText(COMMERCIAL_LABELS.confirmed[lang], { exact: true }).waitFor();
      commercialDelayMs = 0;
      await page.getByRole("tab").nth(2).click();
      stage = "lost";
      await page.evaluate(() => history.pushState({}, "", location.href.replace("workspace-fixture", "workspace-fixture-other")));
      await page.getByRole("heading", { name: "QUOTE-OTHER", exact: true }).waitFor();
      await page.getByTestId("quote-lifecycle-status").getByText(COMMERCIAL_LABELS.lost[lang], { exact: true }).waitFor();
      await checkLifecycle(lang, "lost");
      stage = "confirmed";
      // Revisit the cached quote with failed re-verification: no stale progress.
      deny = true;
      await page.evaluate(() => history.pushState({}, "", location.href.replace("workspace-fixture-other", "workspace-fixture")));
      await page.getByTestId("quote-lifecycle-status").getByText(lang === "es" ? "No se pudo verificar la etapa comercial" : "Commercial stage could not be verified", { exact: true }).waitFor();
      await checkLifecycle(lang, null);
      deny = false;
    }
    stage = "submitted_new";
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 700 });
      for (const lang of ["en", "es"] as const) {
        const customerName = "CustomerName".repeat(22);
        const ownerName = "OwnerName".repeat(22);
        origin = { contactName: customerName, followUpOwner: { id: "admin-fixture", fullName: ownerName } };
        await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=${lang}`);
        await checkGuidance(lang, guidanceByStage.submitted_new[lang]);
        const summary = page.getByLabel(lang === "es" ? "Resumen permanente de cotización" : "Persistent quote summary");
        for (const text of [customerName, ownerName]) {
          const value = summary.getByText(text, { exact: true });
          assert.ok(await value.evaluate(element => {
            const range = document.createRange(); range.selectNodeContents(element);
            const box = element.getBoundingClientRect();
            return getComputedStyle(element).textOverflow !== "ellipsis" && element.scrollWidth <= element.clientWidth + 1
              && Array.from(range.getClientRects()).every(rect => rect.left >= box.left - 1 && rect.right <= box.right + 1);
          }), "long identities wrap in full, not ellipses or hover-only text");
        }
        await page.getByRole("tablist").scrollIntoViewIfNeeded();
        assert.ok(await page.getByRole("tablist").evaluate(element => {
          const box = element.getBoundingClientRect();
          return box.top >= 0 && box.bottom <= innerHeight;
        }), "long summaries do not obscure tabs on a short viewport");
        origin = { contactName: null, user: null, contactEmail: null, followUpOwnerId: null, followUpOwner: null,
          finalPrice: null, priceProposalAmount: null, suggestedPrice: null, estimatedCost: null, paymentDeadline: null };
        await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=${lang}`);
        await checkGuidance(lang, lang === "es" ? "Asignar responsable" : "Assign an owner");
        await summary.getByText(lang === "es" ? "Cliente sin nombre" : "Unnamed customer", { exact: true }).waitFor();
        await summary.getByText(lang === "es" ? "Sin asignar" : "Unassigned", { exact: true }).waitFor();
        await summary.getByText(lang === "es" ? "Sin fecha límite" : "No deadline set", { exact: true }).waitFor();
      // The unchanged global header renders label/value separately and does
      // not fabricate an estimate when neither saved range nor offer exists.
      const priceGroup = summary.locator("dl > div").filter({ has: page.getByText(lang === "es" ? "Precio final" : "Final price", { exact: true }) });
      await priceGroup.getByText(lang === "es" ? "Pendiente" : "Pending", { exact: true }).waitFor();
      }
    }
    origin = {};
    deny = true;
    await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=en`);
    await page.getByText("Stage could not be verified. Changes are blocked.", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Assign / unassign" }).count(), 0);
    deny = false;
    conflict = true;
    await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=en`);
    await page.getByRole("button", { name: "Move to review", exact: true }).click();
    await page.getByRole("dialog").getByLabel("Transition reason (required)").fill("Reviewed intake");
    await page.getByRole("dialog").getByRole("button", { name: "Confirm change", exact: true }).click();
    await page.getByRole("dialog").getByText("Quote changed; reload before retrying", { exact: false }).waitFor();
    assert.equal(commands, 1, "stale commands never replay automatically");
    await page.goto(`${base}/dashboard/quotes/workspace-fixture?lang=en`);
    await page.getByRole("heading", { name: "QUOTE-FIXTURE" }).waitFor();
    assert.equal(await page.getByText("INTERNAL-NOTE-FIXTURE").count(), 0);
    stage = "confirmed";
    hasFinalOffer = true;
    await page.goto(`${base}/dashboard/quotes/workspace-fixture?lang=en`);
    await page.getByText("Confirmed", { exact: true }).first().waitFor();
    assert.equal(await page.getByText("CATALOG-PRIVATE-FIXTURE").count(), 0);
    assert.equal(await page.getByRole("link", { name: "Continue to payment" }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Accept final offer" }).count(), 0);
    assert.equal(await page.getByText(/This offer has expired/).count(), 0, "confirmed quotes are not expired by an old offer deadline");
    await page.goto(`${base}/admin/dashboard/quotes?lang=en`);
    await page.getByTestId("quote-row-workspace-fixture").waitFor();
    await page.getByRole("combobox", { name: "Filter by current follow-up owner" }).click();
    await page.getByRole("option", { name: "Assigned to me", exact: true }).click();
    assert.equal(await page.getByTestId("quote-row-workspace-fixture").count(), 1);
    await page.getByRole("combobox", { name: "Filter by current follow-up owner" }).click();
    await page.getByRole("option", { name: "Unassigned", exact: true }).click();
     await page.getByText("No matching work", { exact: true }).waitFor();
    stage = "submitted_new";
    incomplete = true;
    await page.goto(`${base}/admin/dashboard/quotes/workspace-fixture?lang=es`);
    await page.getByRole("tab", { name: "Todos los detalles" }).click();
    await page.locator('[data-record-section="inventory"] > summary').click();
    await page.getByTestId("toggle-inventory-collapse").click();
    await page.getByText("No hay artículos en el inventario", { exact: true }).waitFor();
    for (const lang of ["en", "es"]) {
      await page.goto(`${base}/__quote-status-hooks?lang=${lang}`);
      await page.getByRole("combobox", { name: "Partner status", exact: true }).waitFor();
      const partnerOptions = await platformOptions(page.getByRole("combobox", { name: "Partner status", exact: true }));
      assert.deepEqual(partnerOptions.map(option => option.value),
        ["pending", "documents_review", "approved", "active", "suspended", "inactive"]);
      assert.equal(partnerOptions.find(option => option.value === "active")?.label, lang === "en" ? "Active" : "Activo");
      assert.equal(partnerOptions.find(option => option.value === "suspended")?.label, lang === "en" ? "Suspended" : "Suspendido");
      assert.deepEqual((await platformOptions(page.getByRole("combobox", { name: "Commercial status", exact: true }))).map(option => option.value), [...COMMERCIAL_STAGES]);
      assert.deepEqual((await platformOptions(page.getByRole("combobox", { name: "Catalog status", exact: true }))).map(option => option.value), ["intake"]);
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Browser errors:", errors);
    console.error("Rendered page:", (await page.locator("body").innerText()).slice(0, 3000));
    throw error;
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
