import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { createServer } from "node:http";
import express from "express";
import { clerkClient } from "@clerk/express";
import { eq } from "drizzle-orm";
import { db, pool, closeAccountDatabase, closeQuoteDatabase } from "./db";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { freshLaunchState, quotes, users, userRoles, adminPermissions, inventoryItems,
  quoteOfferRevisions, quotePaymentReceipts, quoteFinalOfferStates, tokuLinks, tokuOperations,
  operationalServices, serviceConfirmations, assignmentReservations, moverProfiles,
  partnerParticipation, partnerVehicles, vehicleAvailabilityWindows, truckTypes,
  partnerCrews, crewAvailabilityWindows } from "@shared/schema";
import { quoteCommand } from "./services/quoteLifecycle";
import { saveFinalReview, prepareFinalOffer, sendFinalOffer } from "./services/finalOffers";
import { recalculateReviewedQuoteEstimate, recordCustomerDecision, handoffAcceptedQuote } from "./services/serviceOperations";
import { offerPayment } from "./services/finalOfferPayments";
import { approveOperation } from "./services/toku/links";
import { deliverOperation } from "./services/toku/worker";
import { TokuAdapter } from "./services/toku/adapter";
import { ingestEvent, processEvents } from "./services/toku/webhooks";
import { proposeAssignment, respondToAssignment } from "./services/dispatchService";
import { dispatchServiceConfirmation } from "./services/paidServiceConfirmation";
import { requireFinanceAuthority } from "./services/quoteFinance";

// Routes, commands, real PostgreSQL guards and injected external providers are
// connected here. This is deliberately NOT evidence of a published Clerk session.
import { cityAppointmentFixture, seedCityTimeFixture } from "./testSupport/cityTimeFixture";
test("customer and assisted intake connect to reviewed Toku settlement and one paid service", { timeout: 240_000 }, async t => {
  await seedCityTimeFixture(pool);
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_commercial_journey";
  process.env.SESSION_SECRET = "synthetic-commercial-session";
  for (const file of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql",
    "0020_quote_finance.sql", "0021_toku_payments.sql", "0022_assisted_draft_closure.sql",
    "0026_assisted_discard_creator.sql", "0028_final_offer_payment_binding.sql",
    "0029_sent_quote_followup.sql", "0059_paid_service_handoff.sql"]) {
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
  }
  const guards = await pool.query(`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'D'`);
  assert.ok(guards.rows.some(r => r.tgname === "guard_quote_commercial"));
  assert.ok(guards.rows.length > 10, "journey runs with database guards, not just ORM tables");
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const emails: Record<string, string> = { root: INITIAL_ADMIN_EMAIL, customer: "journey@example.test" };
  mock.method(clerkClient.sessions, "getSession", async (id: string) => ({ status: "active", userId: id }));
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id, primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: emails[id], verification: { status: "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const id = req.header("x-fixture-actor");
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: id || null, sessionId: id || null }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  const directory = await mkdtemp(path.join(tmpdir(), "commercial-journey-"));
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "vite-cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get("/__fixture/provider-session", (_req, res) => res.json({ isLoaded: true, isSignedIn: true, sessionId: "root" }));
  app.get("/admin/dashboard/quotes/:quoteId", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/quoteWorkspaceBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ extraHTTPHeaders: { "x-fixture-actor": "root" }, reducedMotion: "reduce" });
  await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort("blockedbyclient"));
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const browserErrors: string[] = [];
  page.on("pageerror", error => browserErrors.push(error.stack || error.message));
  const call = (url: string, method = "GET", body?: unknown, actor = "root") => fetch(base + url, {
    method, headers: { "Content-Type": "application/json", "x-fixture-actor": actor },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const ok = async (response: Response) => { assert.ok(response.ok, await response.clone().text()); return response.json(); };
  const load = async (id: string) => (await db.query.quotes.findFirst({ where: eq(quotes.id, id) }))!;
  try {
    const root = (await ok(await call("/api/impersonate/current"))).user;
    const customer = (await ok(await call("/api/impersonate/current", "GET", undefined, "customer"))).user;
    await db.update(users).set({ fullName: "Synthetic customer", phone: "5550000000" }).where(eq(users.id, customer.id));
    const details = { originAccess: "Floor 1, elevator yes, parking reserved, entry unrestricted",
      destinationAccess: "Floor 0, elevator none, parking loading zone, entry unrestricted", agreedHours: "09:00–13:00 America/Mexico_City",
      specialRequirements: "Customer confirmed no additional requirements" };
    for (const origin of ["customer", "assisted"] as const) await t.test(origin, async () => {
      // Real draft/finalization routes establish Nueva, not a forced stage update.
      const start = new Date(Date.now() + 10 * 86400_000);
      // Midday in Mexico, not the previous local calendar day near UTC midnight.
      start.setUTCHours(16, 0, 0, 0);
      const day = start.toISOString().slice(0, 10);
      const fields = { fromAddress: "Synthetic journey origin", toAddress: "Synthetic journey destination",
        homeSize: "studio", contactName: "Synthetic customer", contactEmail: customer.email,
        contactPhone: "5550000000", moveAvailabilityStart: day, moveAvailabilityEnd: day,
        preferredMoveDates: [day], blockedMoveDates: [] };
      let id: string;
      if (origin === "assisted") {
        const draft = await ok(await call("/api/admin/assisted-quotes/drafts", "POST", { customerId: customer.id, startKey: randomUUID() }));
        id = draft.quote.id;
        await ok(await call(`/api/admin/assisted-quotes/drafts/${id}`, "PATCH", {
          ...fields, inventoryItems: [{ name: "Synthetic chair", quantity: 2, category: "chairs", room: "living" }],
        }));
        await ok(await call(`/api/admin/assisted-quotes/drafts/${id}/finalize`, "POST", {}));
      } else {
        const input = { ...fields, quoteSessionId: `qs_${randomUUID()}`,
          inventoryItems: [{ name: "Synthetic chair", quantity: 2, category: "chairs", room: "living" }] };
        const draft = await ok(await call("/api/quotes/partial", "POST", input, "customer"));
        id = draft.quote.id;
        await ok(await call("/api/quotes/partial", "POST", { ...input, id }, "customer"));
        await ok(await call(`/api/quotes/${id}/submit`, "POST", input, "customer"));
      }
      let q = await load(id);
      assert.equal(q.commercialStage, "submitted_new");
      const creator = q.createdByAdminId;
      await page.goto(`${base}/admin/dashboard/quotes/${id}?lang=en`);
      await page.getByRole("button", { name: "Move to review", exact: true }).waitFor();
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 900 });
        const placement = await page.evaluate(() => {
          const summary = document.querySelector('[data-testid="quote-lifecycle-tracker"]')!.closest("section")!;
          const actions = document.querySelector('[data-testid="commercial-stage-actions"]')!;
          const workspace = document.querySelector('[role="tablist"]')!;
          return {
            followsSummary: !!(summary.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING),
            precedesWorkspace: !!(actions.compareDocumentPosition(workspace) & Node.DOCUMENT_POSITION_FOLLOWING),
            withinViewport: actions.getBoundingClientRect().left >= 0 && actions.getBoundingClientRect().right <= innerWidth,
          };
        });
        assert.deepEqual(placement, { followsSummary: true, precedesWorkspace: true, withinViewport: true },
          `real quote shell keeps the action below summary and above workspace at ${width}px`);
        assert.equal(await page.getByRole("button", { name: "Move to review", exact: true }).count(), 1,
          "there is no competing lower progression button");
      }
      await page.setViewportSize({ width: 1280, height: 900 });
      const reviewTrigger = page.getByRole("button", { name: "Move to review", exact: true });
      await reviewTrigger.focus();
      await reviewTrigger.press("Enter");
      await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
      assert.equal(await reviewTrigger.evaluate(element => element === document.activeElement), true);
      assert.equal((await load(id)).commercialVersion, q.commercialVersion, "cancel leaves persisted commercial state unchanged");
      await page.getByRole("button", { name: "Move to review", exact: true }).click();
      const claimDialog = page.getByRole("dialog");
       await claimDialog.getByLabel("Transition reason (required)").fill("Reviewed intake with the customer");
       await claimDialog.getByRole("button", { name: "Confirm change", exact: true }).click();
      await page.getByTestId("review-call-sections").waitFor();
      assert.equal((await load(id)).followUpOwnerId, root.id);
      await page.getByRole("button", { name: "Edit request and scope", exact: true }).click();
      const editor = page.getByRole("dialog");
      await editor.getByLabel("Customer name", { exact: true }).fill("Reviewed journey customer");
      await editor.getByRole("button", { name: "Save changes", exact: true }).click();
      await editor.waitFor({ state: "hidden" });
      assert.equal((await load(id)).contactName, "Reviewed journey customer", "rendered stage editor commits through the real route");
      // The stage call editor uses this exact versioned HTTP command.
      q = await load(id);
      const edit = { expectedReviewVersion: q.quoteReviewVersion, intake: { contactName: "Reviewed journey customer", moveDate: start.toISOString() },
        inventoryItems: [{ itemName: "Synthetic chair", quantity: 3, category: "chairs", room: "living" }] };
      await ok(await call(`/api/admin/quotes/${id}/review-workspace`, "PATCH", edit));
      assert.equal((await call(`/api/admin/quotes/${id}/review-workspace`, "PATCH", edit)).status, 409);
      q = await load(id);
      assert.equal(q.contactName, "Reviewed journey customer");
      assert.equal(q.createdByAdminId, creator, "claim and edits retain original attribution");
      assert.equal((await db.select().from(inventoryItems).where(eq(inventoryItems.quoteId, id)))[0].quantity, 3);
      await saveFinalReview(id, { expectedReviewVersion: q.quoteReviewVersion, details,
        preparationDraft: cityAppointmentFixture, contactOutcome: "Customer confirmed scope and exact price by telephone", validate: ["inventory", "route", "timing", "contact", "scope"] }, root.id);
      q = await load(id);
      await recalculateReviewedQuoteEstimate({ quoteId: id, actorId: root.id, expectedReviewVersion: q.quoteReviewVersion });
      q = await load(id);
      await saveFinalReview(id, { expectedReviewVersion: q.quoteReviewVersion, details,
        contactOutcome: "Customer confirmed scope and exact price by telephone", validate: ["pricing"] }, root.id);
      q = await load(id);
      Object.assign(process.env, { MIGRATION_MODE: "false", TOKU_API_KEY: "synthetic-key",
        TOKU_WEBHOOK_SECRET: "synthetic-webhook-secret", TOKU_OUTBOUND_APPROVED: "true",
        TOKU_ACTIVATION_EVIDENCE: "synthetic-only", TOKU_ACCOUNT_ID: "acc_synthetic",
        TOKU_ORGANIZATION_ID: "org_synthetic", TOKU_FLOW_NAME: "synthetic",
        TOKU_ENABLED_METHODS: "card,transfer_mx", TOKU_CANONICAL_ORIGIN: "https://payments.example.test",
        TOKU_REDIRECT_ORIGINS: "https://payments.example.test", TOKU_HOSTED_ORIGINS: "https://checkout.example.test" });
      const offer = await prepareFinalOffer(id, { ...cityAppointmentFixture, expectedReviewVersion: q.quoteReviewVersion, amount: "1160.00",
        currency: "MXN", subtotal: "1000.00", taxes: "160.00", fees: "0.00", exclusions: "No crane or storage rental",
        pricingAgreement: { baseAmount: "900.00", maneuverAdjustment: "100.00", reason: "Exact stairs and maneuver agreement confirmed by telephone" },
        terms: "Exact revision acknowledgment and full payment required", policyVersion: "approved-commercial-v1",
        agreedServiceStart: start.toISOString(), serviceTimezone: "America/Mexico_City",
        deadline: new Date(Date.now() + 24 * 3600_000), paymentProvider: "toku",
        paymentInstructions: "Use the exact quote-scoped managed Toku payment request." }, root.id);
      await offerPayment(id, offer.id, root.id, offer.version, "request");
      const link = (await db.query.tokuLinks.findFirst({ where: eq(tokuLinks.offerRevisionId, offer.id) }))!;
      const operation = (await db.query.tokuOperations.findFirst({ where: eq(tokuOperations.linkId, link.id) }))!;
      await approveOperation(operation.id, root.id, operation.payloadHash, "Synthetic exact operation approval");
      let creates = 0;
      await deliverOperation(operation.id, { call: async () => {
        creates++;
        return { id_checkout_session: `cs_${id}`, state: "OPEN", url: "https://checkout.example.test/pay",
          unique_external_id: `ruku:${link.id}`, billing_data: { id_account: "acc_synthetic", id_customer: `cus_${id}`, ids_invoice: [`in_${id}`] } };
      } } as any);
      assert.equal(creates, 1);
      await offerPayment(id, offer.id, root.id, offer.version, "bind");
      assert.ok((await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, offer.id) }))!.paymentBinding);
      let sends = 0;
      const send = async () => { sends++; return { id: `synthetic-message-${id}`, state: "accepted" }; };
      await Promise.allSettled([sendFinalOffer(id, offer.id, root.id, "es", send as any), sendFinalOffer(id, offer.id, root.id, "es", send as any)]);
      assert.equal(sends, 1);
      assert.equal((await load(id)).commercialStage, "sent");
      if (origin === "assisted") {
        const submitted = await load(id);
        assert.equal(submitted.userId, null, "staff prospect association does not grant customer quote authority");
        await ok(await call("/api/quote-access/claim", "POST", {
          reference: submitted.quoteNumber, email: customer.email,
        }, "customer"));
      }
      await recordCustomerDecision({ quoteId: id, actorId: customer.id, decision: "accepted", offerRevisionId: offer.id, expectedProposalVersion: offer.version });
      assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, id))).length, 0, "acknowledgment never books an unpaid service");
      const [partner] = await db.insert(moverProfiles).values({ userId: root.id, companyName: `Synthetic fleet ${origin}`, partnerStatus: "active", onboardingComplete: true }).returning();
      await db.insert(partnerParticipation).values({ moverProfileId: partner.id, enabled: true, directAllocation: true, reviewedBy: root.id });
      const [type] = await db.select().from(truckTypes).where(eq(truckTypes.isActive, true)).limit(1);
      const [vehicle] = await db.insert(partnerVehicles).values({ moverProfileId: partner.id, name: "Synthetic journey vehicle", truckTypeId: type.id }).returning();
      const endsAt = new Date(start.getTime() + 4 * 3600_000);
      await db.insert(vehicleAvailabilityWindows).values({ vehicleId: vehicle.id, startsAt: start, endsAt });
      const [driver] = await db.insert(partnerCrews).values({
        moverProfileId: partner.id, name: "Synthetic journey driver", identityKind: "individual", role: "driver",
      }).returning();
      await db.insert(crewAvailabilityWindows).values({ crewId: driver.id, startsAt: start, endsAt });
      const eventId = `wheve_${randomUUID()}`, transactionId = `trs_${randomUUID()}`;
      const raw = Buffer.from(JSON.stringify({ id: eventId, event_type: "transaction.success", transaction: { id: transactionId, amount: "999999" } }));
      const timestamp = Math.floor(Date.now() / 1000);
      const signature = `t=${timestamp},s=${createHmac("sha256", "synthetic-webhook-secret").update(`${timestamp}.${eventId}`).digest("hex")}`;
      await ingestEvent(raw, signature);
      assert.equal((await ingestEvent(raw, signature)).duplicate, true);
      let lookups = 0;
      const api = new TokuAdapter(() => process.env, (async (url: any) => {
        lookups++;
        return new Response(JSON.stringify(String(url).endsWith("/fees")
          ? { transaction_id: transactionId, transaction_amount: "1160.00", fee_amount: "30.00", fees: [{ account_id: "acc_synthetic" }] }
          : { customer: { id: `cus_${id}` }, transaction: { id: transactionId, id_organization: "org_synthetic",
            id_account: "acc_synthetic", id_checkout_session: `cs_${id}`, amount: "1160.00", currency: "MXN",
            type: "PAYMENT", status: "SUCCESS", toku_product: "card", transaction_date: new Date().toISOString() } }));
      }) as typeof fetch);
      await processEvents(api);
      await processEvents(api);
      assert.equal(lookups, 2, "one authenticated transaction lookup and one fee lookup");
      assert.equal((await load(id)).commercialStage, "confirmed");
      // Modern direct allocation is intentionally after paid confirmation.
      const assignment = await proposeAssignment({ quoteId: id, moverProfileId: partner.id, vehicleIds: [vehicle.id], crewIds: [driver.id], startsAt: start, endsAt, actorId: root.id });
      await respondToAssignment({ assignmentId: assignment.id, moverProfileId: partner.id, response: "accepted", actorId: root.id });
      await Promise.all([handoffAcceptedQuote(id, root.id), handoffAcceptedQuote(id, root.id)]);
      const services = await db.select().from(operationalServices).where(eq(operationalServices.quoteId, id));
      assert.equal(services.length, 1);
      assert.equal(services[0].assignmentId, assignment.id);
      assert.equal((await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, assignment.id)))[0].status, "confirmed");
      const receipts = await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, id));
      assert.equal(receipts.length, 1);
      assert.equal(receipts[0].amount, "1160.00", "signed payload amount was not trusted");
      assert.equal(receipts[0].status, "verified");
      const intents = await db.select().from(serviceConfirmations).where(eq(serviceConfirmations.quoteId, id));
      assert.equal(intents.length, 1);
      assert.equal(intents[0].status, "suppressed", "no outbound release is inferred from synthetic payment approval");
      let confirmationSends = 0;
      await dispatchServiceConfirmation(id, async () => { confirmationSends++; throw new Error("must not send"); });
      assert.equal(confirmationSends, 0);
      assert.equal((await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, id))).length, 1);
      process.env.MIGRATION_MODE = "true";
    });
    assert.deepEqual(browserErrors, [], "connected stage UI has no runtime errors");
    await t.test("role matrix and revoked command replay", async () => {
      for (const role of ["commercial", "ventas", "operations", "admin", "finance", "denied"]) {
        const [actor] = await db.insert(users).values({ userType: "admin", isActive: true }).returning();
        await db.insert(userRoles).values({ userId: actor.id, role: role === "denied" ? "commercial" : role === "finance" ? "accounting" : role });
        await db.insert(adminPermissions).values({ userId: actor.id, canManageQuotes: !["denied", "finance"].includes(role), isSuperAdmin: role === "admin" });
        const [q] = await db.insert(quotes).values({ fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio", workflowMode: "dispatch", serviceMode: "general_point_to_point" }).returning();
        const command = { quoteId: q.id, actorId: actor.id, command: "claim_review" as const, expectedVersion: q.commercialVersion, key: randomUUID(), reason: "claim_to_review" };
        if (["denied", "finance"].includes(role)) await assert.rejects(quoteCommand(command), /capability/);
        else {
          if (role === "admin") await requireFinanceAuthority(actor.id, "verify");
          await quoteCommand(command);
          await db.update(users).set({ isActive: false }).where(eq(users.id, actor.id));
          await assert.rejects(quoteCommand(command), /capability|active|authority/i, "revocation checked before idempotent replay");
        }
        if (role === "finance") {
          // Accounting module access alone is not a delegated settlement grant.
          await assert.rejects(requireFinanceAuthority(actor.id, "verify"), /authority/);
          await assert.rejects(requireFinanceAuthority(actor.id, "approve"), /super-admin/);
          await db.update(users).set({ isActive: false }).where(eq(users.id, actor.id));
          await assert.rejects(requireFinanceAuthority(actor.id, "verify"), /Active authorized/);
        }
      }
    });
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
    await closeAccountDatabase(); await closeQuoteDatabase(); await pool.end();
  }
});
