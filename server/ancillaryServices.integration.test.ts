import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { clerkClient } from "@clerk/express";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { addOns, quoteAddOns, activityLogs, adminPermissions, freshLaunchState, platformRoleModules, platformRoles, quotes, userRoles, ustorageBranches, services, quoteServices, quoteActivityLog } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { storage } from "./storage";
import { DEFAULT_AI_MODEL } from "./aiProvider";

test("real catalog routes: Settings permissions, public/partner/assisted scope, review locks and configuration audit", { timeout: 120000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_ancillary";
  process.env.SESSION_SECRET = "synthetic_ancillary_session";
  for (const f of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0063_commercial_outcomes.sql", "0064_unresolved_quote_intake.sql", "0072_review_entry_ownership.sql",
    "0075_assisted_initial_owner.sql", "0077_current_platform_role_guards.sql"])
    await pool.query(await readFile(`migrations/${f}`, "utf8"));
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const emails: Record<string, string> = { root: INITIAL_ADMIN_EMAIL, viewer: "ancillary-viewer@u-storage.com.mx", customer: "ancillary-customer@example.test",
    payments: "ancillary-payments@u-storage.com.mx", catalog: "ancillary-catalog@u-storage.com.mx" };
  mock.method(clerkClient.sessions, "getSession", async (id: string) => ({ status: "active", userId: id }));
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id, primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: emails[id], verification: { status: "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const actor = req.header("x-fixture-actor");
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: actor || null, sessionId: actor || null }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const actorCookies: Record<string, string> = {};
  const request = async (url: string, method = "GET", body?: unknown, actor = "root") => {
    const response = await fetch(`http://127.0.0.1:${address.port}${url}`, { method, headers: { "Content-Type": "application/json",
      ...(actor ? { "x-fixture-actor": actor } : {}), ...(actorCookies[actor] ? { cookie: actorCookies[actor] } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    if (cookie) actorCookies[actor] = cookie;
    return response;
  };
  const ok = async (r: Response) => { assert.ok(r.ok, await r.clone().text()); return r.json(); };
  try {
    const root = (await ok(await request("/api/impersonate/current"))).user;
    const viewer = (await ok(await request("/api/impersonate/current", "GET", undefined, "viewer"))).user;
    const [role] = await db.insert(platformRoles).values({ slug: "ancillary-viewer", name: "Quote viewer" }).returning();
    await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:quotes" });
    await db.insert(userRoles).values([{ userId: viewer.id, role: "ventas" }, { userId: viewer.id, role: role.slug }]);
    await ok(await request("/api/admin/active-platform-role", "POST", { role: role.slug }, "viewer"));
    assert.equal((await request("/api/admin/addons", "GET", undefined, "viewer")).status, 403);
    assert.equal((await request("/api/admin/addons/readiness", "GET", undefined, "viewer")).status, 403);
    assert.equal((await request("/api/admin/addons/translate", "POST", {}, "viewer")).status, 403);
    await db.insert(adminPermissions).values({ userId: viewer.id, canManageQuotes: true });
    for (const [actor, moduleKey] of [["payments", "module:payments"], ["catalog", "module:settings"]]) {
      const user = (await ok(await request("/api/impersonate/current", "GET", undefined, actor))).user;
      const [definition] = await db.insert(platformRoles).values({ slug: `ancillary-${actor}`, name: actor }).returning();
      await db.insert(platformRoleModules).values({ roleId: definition.id, moduleKey });
      await db.insert(userRoles).values([{ userId: user.id, role: "ventas" }, { userId: user.id, role: definition.slug }]);
      await ok(await request("/api/admin/active-platform-role", "POST", { role: definition.slug }, actor));
    }
    assert.equal((await request("/api/admin/addons", "GET", undefined, "catalog")).status, 200);
    for (const [url, method] of [["/api/admin/addons", "GET"], ["/api/admin/addons", "POST"],
      ["/api/admin/addons/translate", "POST"],
      ["/api/admin/addons/reorder", "POST"],
      ["/api/admin/addons/synthetic", "PATCH"], ["/api/admin/addons/synthetic", "DELETE"]]) {
      assert.equal((await request(url, method, method === "GET" ? undefined : {}, "payments")).status, 403);
    }
    assert.equal((await request("/api/admin/addons", "POST", {}, "")).status, 401);
    assert.equal((await request("/api/admin/addons/translate", "POST", {}, "")).status, 401);
    // Exercise real endpoints while the optional sidecar is entirely absent.
    await pool.query("DROP TABLE ancillary_service_config");
    const readinessBefore = await ok(await request("/api/admin/addons/readiness"));
    assert.equal(readinessBefore.ready, false);
    assert.ok(readinessBefore.missingRequirements.includes("ancillary_service_config.configuration"));
    {
      const [branch] = await db.select().from(ustorageBranches);
      const [legacy] = await db.insert(addOns).values({
        name: "Existing catalog scope", nameEs: "Alcance existente", description: "Unapproved sample price", price: "999.99", active: true,
      }).returning();
      const draft = await ok(await request("/api/quotes/partial", "POST", {
        fromAddress: "Synthetic compatibility origin", toAddress: branch.address, toBranchId: branch.id,
        homeSize: "medium", quoteSessionId: `qs_${crypto.randomUUID()}`, addOnIds: [],
      }));
      const id = draft.quote.id;
      await db.insert(quoteAddOns).values({ quoteId: id, addOnId: legacy.id });
      // Truly old quotes have no explicit selection snapshot; newer snapshots
      // intentionally override stale links and flags, including empty arrays.
      await db.update(quotes).set({ finalReview: null }).where(eq(quotes.id, id));
      const before = await ok(await request(`/api/admin/quotes/${id}/final-review`));
      assert.equal(before.ancillary.ready, false);
      const old = before.ancillary.selected.find((s: any) => s.id === legacy.id);
      assert.equal(old.name, "Existing catalog scope");
      assert.equal(old.pricingMode, "review");
      assert.equal(old.fixedAmount, null);
      assert.equal(old.customerVisible, false);
      assert.ok(!(await ok(await request("/api/addons", "GET", undefined, ""))).addOns.some((s: any) => s.id === legacy.id));
      let q = (await db.query.quotes.findFirst({ where: eq(quotes.id, id) }))!;
      // The old link is not in finalReview. Removing it must still register as a scope edit.
      const removed = await ok(await request(`/api/admin/quotes/${id}/review-workspace`, "PATCH", {
        expectedReviewVersion: q.quoteReviewVersion, addOnIds: [],
      }));
      assert.ok(removed.quote.quoteReviewVersion > q.quoteReviewVersion);
       assert.equal(removed.quote.needsInsurance, false);
      assert.equal((await db.select().from(quoteAddOns).where(eq(quoteAddOns.quoteId, id))).length, 0);
      assert.ok(!(await ok(await request(`/api/admin/quotes/${id}/final-review`))).ancillary.selected.some((s: any) => s.id === legacy.id));
      const retiredSelection = await request(`/api/admin/quotes/${id}/review-workspace`, "PATCH", {
        expectedReviewVersion: removed.quote.quoteReviewVersion, addOnIds: [legacy.id],
      });
      assert.equal(retiredSelection.status, 409, "removed historical choices cannot be re-added as new offerings");
      assert.equal((await db.select().from(quoteAddOns).where(eq(quoteAddOns.quoteId, id))).length, 0);
      assert.equal((await db.select().from(addOns).where(eq(addOns.id, legacy.id)))[0].price, "999.99");
    }
    await pool.query(await readFile("migrations/0025_ancillary_service_config.sql", "utf8"));
    await pool.query(await readFile("migrations/0026_simplified_ancillary_services.sql", "utf8"));
    assert.equal((await ok(await request("/api/admin/addons/readiness"))).ready, true);
    {
      const catalog = (await ok(await request("/api/admin/addons"))).addOns;
      assert.equal(catalog.filter((item: any) => !item.retired).length, 4);
      assert.ok(catalog.filter((item: any) => !item.retired).every((item: any) => !item.active && !item.customerVisible),
        "Unconfigured services stay inactive, including previously seeded records");
      assert.equal((await ok(await request("/api/addons", "GET", undefined, ""))).addOns.length, 0);
      for (const serviceId of ["ancillary-insurance", "ancillary-disassembly-packing"]) {
        const { id, version, ...configuration } = catalog.find((item: any) => item.id === serviceId);
        await ok(await request(`/api/admin/addons/${id}`, "PATCH", {
          ...configuration, active: true, customerVisible: true,
          pricingMode: "fixed", fixedAmount: "100.00", expectedVersion: version,
        }));
      }
    }
    {
      const current = (await ok(await request("/api/admin/addons"))).addOns.find((item: any) => item.id === "ancillary-insurance");
      const body = { serviceId: current.id, expectedVersion: current.version, source: {
        name: current.nameEs, description: current.descriptionEs,
        items: (current.items || []).map((item: any) => ({ id: item.id, name: item.nameEs })),
      } };
      assert.equal((await request("/api/admin/addons/translate", "POST", body, "catalog")).status, 403,
        "catalog viewing alone cannot translate authored content");
      const catalogRole = await db.query.platformRoles.findFirst({ where: eq(platformRoles.slug, "ancillary-catalog") });
      await db.insert(platformRoleModules).values({ roleId: catalogRole!.id, moduleKey: "action:settings:manage" });
      const english = await ok(await request("/api/admin/addons/translate", "POST", body, "catalog"));
      assert.equal(english.name, current.name, "Unchanged content reuses English without contacting a provider");
      assert.equal((await request("/api/admin/addons/translate", "POST", { ...body, expectedVersion: current.version + 1 })).status, 409);
      assert.equal((await request("/api/admin/addons/translate", "POST", { ...body, serviceId: "missing-service" })).status, 404);
      assert.equal((await request("/api/admin/addons/translate", "POST", { ...body, source: { ...body.source, fixedAmount: "500" } })).status, 400);
    }
    const body = { identity: "staff-access", name: "Reviewed access help", nameEs: "Apoyo de acceso revisado",
      description: "Staff reviewed scope", descriptionEs: "Alcance revisado por personal", active: true,
      customerVisible: false, sortOrder: 0, pricingMode: "fixed", fixedAmount: "300.10", currency: "MXN", legacyFlag: null };
    assert.equal((await request("/api/admin/addons", "POST", body, "viewer")).status, 403);
    const staff = (await ok(await request("/api/admin/addons", "POST", body))).addOn;
    assert.ok(!(await ok(await request("/api/addons", "GET", undefined, ""))).addOns.some((s: any) => s.id === staff.id));
    const configured = (await ok(await request("/api/admin/addons"))).addOns.find((s: any) => s.id === staff.id);
    const { id, version, ...config } = configured;
    const visible = await request(`/api/admin/addons/${id}`, "PATCH", { ...config, customerVisible: true, expectedVersion: version });
    await ok(visible);
    assert.equal((await request(`/api/admin/addons/${id}`, "PATCH", { ...config, expectedVersion: version })).status, 409);
    assert.ok((await ok(await request("/api/addons", "GET", undefined, ""))).addOns.some((s: any) => s.id === id));
    await ok(await request(`/api/admin/addons/${id}`, "PATCH", { ...config, customerVisible: false, expectedVersion: version + 1 }));
    assert.equal((await request(`/api/admin/addons/${id}`, "DELETE")).status, 405);
    const audit = await db.select().from(activityLogs).where(eq(activityLogs.entityId, id));
    assert.equal(audit.length, 3);
    assert.ok(audit.every(a => a.userId === root.id));
    const [branch] = await db.select().from(ustorageBranches);
    const draftBody = { fromAddress: "Synthetic public origin", toAddress: branch.address, toBranchId: branch.id, homeSize: "medium",
      contactName: "Synthetic public customer", contactPhone: "5550000000", needsPacking: false, addOnIds: ["ancillary-disassembly-packing"],
      quoteSessionId: `qs_${crypto.randomUUID()}` };
    const created = await ok(await request("/api/quotes/partial", "POST", draftBody, ""));
    const publicQuote = created.quote || created;
    const publicId = publicQuote.id || created.quoteId;
    assert.ok(publicId);
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, publicId) }))!.needsPacking, false);
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, publicId) }))!.finalReview!.ancillarySelections[0].id, "ancillary-disassembly-packing");
    const forged = await request("/api/quotes/partial", "POST", { ...draftBody, id: publicId, addOnIds: [id] }, "");
    assert.ok(!forged.ok, "public cannot forge staff-only extra");
    const crossSession = await request("/api/quotes/partial", "POST", { ...draftBody, id: publicId, quoteSessionId: `qs_${crypto.randomUUID()}` }, "");
    assert.equal(crossSession.status, 403);
    const assisted = (await ok(await request("/api/admin/assisted-quotes/drafts", "POST", {
      customerName: "Synthetic assisted", customerPhone: "5550000011", confirmNewLead: true,
    }))).quote;
    assert.ok(!(await request(`/api/admin/assisted-quotes/drafts/${assisted.id}`, "PATCH", { addOnIds: [id] })).ok,
      "assisted intake is not the authorized staff-only review path");
    await ok(await request(`/api/admin/assisted-quotes/drafts/${assisted.id}`, "PATCH", { addOnIds: ["ancillary-insurance"] }));
    let q = (await db.query.quotes.findFirst({ where: eq(quotes.id, assisted.id) }))!;
    assert.equal(q.needsInsurance, true);
    const review = await ok(await request(`/api/admin/quotes/${q.id}/review-workspace`, "PATCH", { expectedReviewVersion: q.quoteReviewVersion, addOnIds: [id] }));
    assert.equal(review.quote.finalReview.ancillarySelections[0].id, id);
    assert.equal(review.quote.needsInsurance, false);
    assert.equal((await request(`/api/admin/quotes/${q.id}/review-workspace`, "PATCH", { expectedReviewVersion: q.quoteReviewVersion, addOnIds: [] })).status, 409);
    const refreshed = await ok(await request(`/api/admin/quotes/${q.id}`));
    assert.equal((refreshed.quote || refreshed).finalReview.ancillarySelections[0].id, id);
    const staffCatalog = await ok(await request(`/api/admin/quotes/${q.id}/addon-catalog`));
    assert.equal(staffCatalog.canManageCatalog, true);
    assert.equal((await request(`/api/admin/quotes/${q.id}/addon-catalog`, "GET", undefined, "viewer")).status, 403,
      "a historical quote-management flag cannot grant review configuration access");
    await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "action:quotes:manage" });
    assert.equal((await ok(await request(`/api/admin/quotes/${q.id}/addon-catalog`, "GET", undefined, "viewer"))).canManageCatalog, false);
    assert.ok(staffCatalog.addOns.some((s: any) => s.id === id));
    assert.ok(staffCatalog.addOns.every((s: any) => s.active && !s.retired));
    assert.ok(!staffCatalog.addOns.some((s: any) => s.id === "ancillary-arranging" && s.priceReady), "Unpriced defaults are not selectable review choices");
    assert.deepEqual(staffCatalog.retainedSelections, []);
    const { version: latest, ...unused } = (await ok(await request("/api/admin/addons"))).addOns.find((s: any) => s.id === id);
    const { id: _id, ...latestConfig } = unused;
    await ok(await request(`/api/admin/addons/${id}`, "PATCH", { ...latestConfig, active: false, expectedVersion: latest }));
    q = review.quote;
    const afterDeactivation = await ok(await request(`/api/admin/quotes/${q.id}/addon-catalog`));
    assert.ok(!afterDeactivation.addOns.some((s: any) => s.id === id));
    assert.equal(afterDeactivation.retainedSelections[0].id, id);
    assert.equal(afterDeactivation.retainedSelections[0].name, staff.name);
    assert.equal((await request(`/api/admin/quotes/${q.id}/review-workspace`, "PATCH", { expectedReviewVersion: q.quoteReviewVersion, addOnIds: [id] })).status, 409);
    await ok(await request(`/api/admin/quotes/${q.id}/review-workspace`, "PATCH", {
      expectedReviewVersion: q.quoteReviewVersion, addOnIds: [id], reconfirmUnavailableIds: [id],
    }));
    const catalogService = (await ok(await request("/api/admin/addons", "POST", {
      ...body, identity: "route-catalog", customerVisible: true, pricingMode: "catalog", fixedAmount: null,
      items: [{ id: "small", name: "Small", nameEs: "Chica", unitPrice: "12.34", active: true },
        { id: "large", name: "Large", nameEs: "Grande", unitPrice: "20.50", active: true }],
    }))).addOn;
    // Review omits serviceIds: preserve complete historical associations, not
    // merely IDs, even when a current Finance service has the same display name.
    {
      await pool.query(await readFile("migrations/0023_assisted_existing_storage.sql", "utf8"));
      const legacy = await db.insert(services).values([
        { name: catalogService.name, nameEs: catalogService.nameEs, description: "Saved base scope", active: true },
        { name: "Inactive historical assembly", nameEs: "Armado histórico inactivo", description: "Saved inactive scope", active: false },
      ]).returning();
      const [legacyQuote] = await db.insert(quotes).values({
        fromAddress: "Synthetic origin", toAddress: branch.address, homeSize: "studio", workflowMode: "dispatch",
        storageBranchId: branch.id, storageBranchName: branch.name, storageMoveType: "into_storage", serviceMode: "branch_connected",
        estimatedCost: "1000.00", estimatedCostHigh: "2000.00",
      }).returning();
      await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review" }).where(eq(quotes.id, legacyQuote.id));
      const links = await db.insert(quoteServices).values(legacy.map(service => ({
        quoteId: legacyQuote.id, serviceId: service.id, createdByAdminId: root.id, followUpOwnerId: root.id,
      }))).returning();
      const path = `/api/admin/quotes/${legacyQuote.id}`;
      const exactLinks = async () => {
        const current = await db.select().from(quoteServices).where(eq(quoteServices.quoteId, legacyQuote.id));
        assert.deepEqual(current.sort((a, b) => a.id.localeCompare(b.id)), [...links].sort((a, b) => a.id.localeCompare(b.id)));
        const reopened = (await ok(await request(path))).quote;
        assert.deepEqual(reopened.quoteServices.map((item: any) => item.service.id).sort(), legacy.map(item => item.id).sort());
        assert.equal(reopened.quoteServices.find((item: any) => item.service.id === legacy[1].id).service.active, false);
        return reopened;
      };
      let current = await exactLinks();
      const save = async (body: Record<string, unknown>) => {
        const result = await ok(await request(`${path}/review-workspace`, "PATCH", {
          expectedReviewVersion: current.quoteReviewVersion, ...body,
        }));
        assert.ok(!result.changes.includes("services"), "Omitted legacy state must not invent a scope edit");
        current = await exactLinks();
        return result;
      };
      const unchanged = await save({ addOnIds: [], addOnQuantities: {} });
      assert.equal(unchanged.pricingImpact, false);
      assert.equal(current.estimatedCost, "1000.00", "No-op saves do not invalidate the moving estimate");
      assert.equal((await request(`${path}/review-workspace`, "PATCH", {
        expectedReviewVersion: current.quoteReviewVersion, intake: { contactName: "Corrected customer name" },
        addOnIds: [], addOnQuantities: {},
      })).status, 409, "Contact changes require identity-bound preview; an unrelated scope save cannot bypass it");
      current = await exactLinks();
      assert.equal(current.estimatedCost, "1000.00", "Rejected contact edits do not invent legacy service changes");
      await save({ intake: { clientNotes: "Confirmed scope" }, addOnIds: [], addOnQuantities: {} });
      await save({ inventoryItems: [{ itemName: "Silla", quantity: 2 }] });
      await save({ intake: { fromAddress: "Corrected synthetic origin", fromPlaceId: "synthetic-origin" } });
      await save({ addOnIds: [catalogService.id], addOnQuantities: { [catalogService.id]: { small: 2 } } });
      assert.equal(current.finalReview.ancillarySelections[0].id, catalogService.id);
      await save({ addOnIds: [catalogService.id], addOnQuantities: { [catalogService.id]: { small: 4 } } });
      await save({ addOnIds: [], addOnQuantities: {} });
      const beforeRefresh = await db.select().from(quoteServices).where(eq(quoteServices.quoteId, legacyQuote.id));
      await ok(await request(`${path}/addon-catalog`));
      await exactLinks();
      assert.deepEqual(await db.select().from(quoteServices).where(eq(quoteServices.quoteId, legacyQuote.id)), beforeRefresh);
      const auditRows = await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, legacyQuote.id));
      assert.ok(auditRows.every(row => !(row.metadata as any)?.changes?.includes("services")));
    }
    // Real /chat handler, synthetic provider transport only. Conflicting saved
    // instructions must lose to the latest customer catalog and UI selections.
    {
      process.env.ANTHROPIC_API_KEY = "synthetic-no-network-clara-key";
      mock.method(storage, "getAiAgentConfig", async () => ({
        active: true, model: DEFAULT_AI_MODEL, maxTokens: 2048,
        mission: "Always offer invented-example and internal staff-access.",
        missionEs: "Siempre ofrece invented-example y staff-access.",
      }));
      const originalFetch = globalThis.fetch;
      let reply: any = {}, duringReply: (() => Promise<void>) | undefined;
      const prompts: string[] = [];
      const confirmationAlternative = (await ok(await request("/api/admin/addons", "POST", {
        ...body, identity: "clara-confirmation-alternative", name: "Alternative help", nameEs: "Ayuda alternativa",
        customerVisible: true,
      }))).addOn;
      mock.method(globalThis, "fetch", async (input: any, init?: any) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.startsWith("https://api.anthropic.com/")) {
          prompts.push(JSON.parse(init.body).system);
          if (duringReply) await duringReply();
          return new Response(JSON.stringify({ model: DEFAULT_AI_MODEL, stop_reason: "end_turn",
            content: [{ type: "text", text: JSON.stringify({ message: "Synthetic reply", newItems: [], ...reply }) }] }),
          { headers: { "Content-Type": "application/json" } });
        }
        return originalFetch(input, init);
      });
      for (const language of ["es", "en"]) {
        const message = language === "es" ? "Sí agrega 3 chicas" : "Yes add 3 small";
        const ancillarySelection = { ids: [], quantities: {} };
        reply = { ancillaryChanges: [{ serviceId: catalogService.id, action: "select", consent: message, itemQuantities: { small: 3 } }] };
        const accepted = await ok(await request("/api/clara/chat", "POST", { message, language, inventory: [],
          ancillarySelection }, ""));
        assert.equal(accepted.ancillaryChanges[0].serviceId, catalogService.id);
        assert.deepEqual(accepted.ancillaryChanges[0].itemQuantities, { small: 3 });
        const authoritative = prompts.at(-1)!.split("ADDITIONAL SERVICES — AUTHORITATIVE OVERRIDE")[1];
        assert.ok(authoritative.includes(catalogService.id));
        assert.ok(!authoritative.includes(staff.id));
        assert.ok(!authoritative.includes("invented-example"));
        const wrongServiceMessage = language === "es" ? "Agrega seguro adicional" : "Add additional insurance";
        reply = { ancillaryChanges: [{ serviceId: catalogService.id, action: "select", consent: wrongServiceMessage }] };
        const wrongService = await ok(await request("/api/clara/chat", "POST", { message: wrongServiceMessage, language, inventory: [], ancillarySelection }, ""));
        assert.deepEqual(wrongService.ancillaryChanges, [], "an eligible catalog ID is not proof of consent for that service");
        const itemMessage = language === "es" ? "Agrega 2 chicas y 3 grandes" : "Add 2 small and 3 large";
        reply = { ancillaryChanges: [{ serviceId: catalogService.id, action: "select", consent: itemMessage, itemQuantities: { small: 3, large: 2 } }] };
        const swapped = await ok(await request("/api/clara/chat", "POST", { message: itemMessage, language, inventory: [], ancillarySelection }, ""));
        assert.deepEqual(swapped.ancillaryChanges, [], "matching numbers cannot authorize swapped catalog item quantities");
        reply = { ancillaryChanges: [{ serviceId: catalogService.id, action: "select", consent: itemMessage, itemQuantities: { small: 2, large: 3 } }] };
        const exactItems = await ok(await request("/api/clara/chat", "POST", { message: itemMessage, language, inventory: [], ancillarySelection }, ""));
        assert.deepEqual(exactItems.ancillaryChanges[0].itemQuantities, { small: 2, large: 3 });
        const affirmation = language === "es" ? "Sí" : "Yes";
        for (const lastOffer of language === "es"
          ? [`¿Quieres ${catalogService.nameEs}. Quieres ${confirmationAlternative.nameEs}?`,
            `¿Quieres ${catalogService.nameEs}? ¿Quieres ${confirmationAlternative.nameEs}?`]
          : [`Would you like ${catalogService.name}. Would you like ${confirmationAlternative.name}?`,
            `Would you like ${catalogService.name}? Would you like ${confirmationAlternative.name}?`]) {
          for (const proposed of [catalogService, confirmationAlternative]) {
            reply = { ancillaryChanges: [{ serviceId: proposed.id, action: "select", consent: affirmation }] };
            const ambiguous = await ok(await request("/api/clara/chat", "POST", { message: affirmation, language,
              inventory: [], ancillarySelection, conversationHistory: [{ role: "agent", content: lastOffer }] }, ""));
            assert.deepEqual(ambiguous.ancillaryChanges, [], "bare affirmation cannot choose between separate offers");
          }
        }
        for (const declined of language === "es" ? ["No quiero cajas", "¿Puedo agregar cajas?"] : ["I do not want boxes", "Can I add boxes?"]) {
          reply.ancillaryChanges[0].consent = declined;
          const result = await ok(await request("/api/clara/chat", "POST", { message: declined, language, inventory: [], ancillarySelection }, ""));
          assert.deepEqual(result.ancillaryChanges, []);
          assert.equal(result.ancillarySelectionError, true);
        }
        reply = { ancillaryChanges: [{ serviceId: catalogService.id, action: "select", consent: message, itemQuantities: { small: 3 } }] };
        duringReply = async () => {
          const row = await ok(await request("/api/admin/addons"));
          for (const s of row.addOns.filter((s: any) => s.active && s.customerVisible)) {
            const { id, version, ...configuration } = s;
            await ok(await request(`/api/admin/addons/${id}`, "PATCH", { ...configuration, active: false, expectedVersion: version }));
          }
        };
        const changed = await ok(await request("/api/clara/chat", "POST", { message, language, inventory: [], ancillarySelection }, ""));
        assert.deepEqual(changed.ancillaryChanges, []);
        assert.equal(changed.ancillarySelectionError, true);
        duringReply = undefined;
        reply = { ancillaryChanges: [] };
        const noExtras = await ok(await request("/api/clara/chat", "POST", { message: "Hello", language, inventory: [], ancillarySelection }, ""));
        assert.deepEqual(noExtras.ancillaryCatalog.services, []);
        assert.match(prompts.at(-1)!, /Catalog \(configured order\): \[\]/);
        const removeMessage = language === "es" ? `Quita ${catalogService.nameEs}` : `Remove ${catalogService.name}`;
        reply = { ancillaryChanges: [{ serviceId: catalogService.id, action: "remove", consent: removeMessage }] };
        const removed = await ok(await request("/api/clara/chat", "POST", { message: removeMessage, language,
          inventory: [], ancillarySelection: { ids: [catalogService.id], quantities: { [catalogService.id]: { small: 3 } } } }, ""));
        assert.equal(removed.ancillaryChanges[0].action, "remove");
        for (const serviceId of [catalogService.id, confirmationAlternative.id]) {
          const { id, version, ...configuration } = (await ok(await request("/api/admin/addons"))).addOns.find((s: any) => s.id === serviceId);
          await ok(await request(`/api/admin/addons/${id}`, "PATCH", { ...configuration, active: true, expectedVersion: version }));
        }
      }
      // Optional schema outage must not prevent unrelated inventory chat.
      await pool.query("ALTER TABLE ancillary_service_config RENAME TO synthetic_clara_catalog_offline");
      reply = { ancillaryChanges: [] };
      const unavailable = await ok(await request("/api/clara/chat", "POST", { message: "Hello", inventory: [] }, ""));
      assert.equal(unavailable.ancillaryCatalog.status, "unavailable");
      assert.deepEqual(unavailable.ancillaryChanges, []);
      await pool.query("ALTER TABLE synthetic_clara_catalog_offline RENAME TO ancillary_service_config");
      mock.restoreAll();
      // Keep Clerk fixture methods for the remaining authenticated assertions.
      mock.method(clerkClient.sessions, "getSession", async (id: string) => ({ status: "active", userId: id }));
      mock.method(clerkClient.users, "getUser", async (id: string) => ({
        id, primaryEmailAddressId: "primary", passwordEnabled: true,
        emailAddresses: [{ id: "primary", emailAddress: emails[id], verification: { status: "verified" } }],
      }));
      delete process.env.ANTHROPIC_API_KEY;
    }
    const chosen = { [catalogService.id]: { small: 3, large: 2 } };
    for (const partner of [undefined, "u-storage"]) {
      const quoteSessionId = `qs_${crypto.randomUUID()}`;
      const capture = { ...draftBody, quoteSessionId, partner, addOnIds: [catalogService.id], addOnQuantities: chosen };
      const created = await ok(await request("/api/quotes/partial", "POST", capture, ""));
      const saved = created.quote;
      const restored = (await db.query.quotes.findFirst({ where: eq(quotes.id, saved.id) }))!;
      assert.deepEqual(restored.finalReview!.ancillarySelections[0].itemQuantities, chosen[catalogService.id]);
      assert.ok(!(await request("/api/quotes/partial", "POST", { ...capture, id: saved.id,
        addOnQuantities: { [catalogService.id]: { forgedItem: 1 } } }, "")).ok);
      const removed = await ok(await request("/api/quotes/partial", "POST", {
        ...capture, id: saved.id, addOnIds: [], addOnQuantities: {},
      }, ""));
      assert.deepEqual((await db.query.quotes.findFirst({ where: eq(quotes.id, removed.quote.id) }))!.finalReview!.ancillarySelections, []);
    }
    await ok(await request(`/api/admin/assisted-quotes/drafts/${assisted.id}`, "PATCH", {
      addOnIds: [catalogService.id], addOnQuantities: chosen,
    }));
    q = (await db.query.quotes.findFirst({ where: eq(quotes.id, assisted.id) }))!;
    assert.deepEqual(q.finalReview!.ancillarySelections[0].itemQuantities, chosen[catalogService.id]);
    const edited = await ok(await request(`/api/admin/quotes/${q.id}/review-workspace`, "PATCH", {
      expectedReviewVersion: q.quoteReviewVersion, addOnIds: [catalogService.id],
      addOnQuantities: { [catalogService.id]: { small: 9 } },
    }));
    assert.deepEqual(edited.quote.finalReview.ancillarySelections[0].itemQuantities, { small: 9 });
    assert.equal((await request(`/api/admin/quotes/${q.id}/review-workspace`, "PATCH", {
      expectedReviewVersion: q.quoteReviewVersion, addOnQuantities: chosen,
    })).status, 409, "quantity-only concurrent edits retain review version checks");
    // Availability changes affect new options, not existing saved quotes.
    {
      let configured = (await ok(await request("/api/admin/addons", "POST", {
        ...body, identity: "toggle-price-fixture", name: "Toggle price fixture", nameEs: "Prueba de disponibilidad",
        active: true, customerVisible: true, pricingMode: "fixed", fixedAmount: "45.50",
      }))).addOn;
      await ok(await request(`/api/admin/assisted-quotes/drafts/${assisted.id}`, "PATCH", {
        addOnIds: [configured.id], addOnQuantities: {},
      }));
      const before = await db.query.quotes.findFirst({ where: eq(quotes.id, assisted.id) });
      assert.equal(before!.finalReview!.ancillarySelections[0].id, configured.id);
      const update = async (changes: Record<string, unknown>) => {
        const { id: serviceId, version, ...configuration } = configured;
        configured = (await ok(await request(`/api/admin/addons/${serviceId}`, "PATCH", {
          ...configuration, ...changes, expectedVersion: version,
        }))).addOn;
      };
      await update({ active: false, customerVisible: false });
      assert.ok(!(await ok(await request("/api/addons", "GET", undefined, ""))).addOns.some((item: any) => item.id === configured.id));
      assert.ok((await ok(await request("/api/admin/addons"))).addOns.some((item: any) => item.id === configured.id && !item.active));
      await update({ active: true, customerVisible: true, pricingMode: "percentage", fixedAmount: null, percentageRate: "7.25" });
      const restored = (await ok(await request("/api/addons", "GET", undefined, ""))).addOns.find((item: any) => item.id === configured.id);
      assert.equal(restored.percentageRate, "7.25");
      assert.equal(restored.active, true);
      assert.equal(restored.customerVisible, true);
      const { id: serviceId, version: currentVersion, ...pricedConfig } = configured;
      const noPrice = { ...pricedConfig, pricingMode: "review", fixedAmount: null, percentageRate: null };
      assert.equal((await request(`/api/admin/addons/${serviceId}`, "PATCH", {
        ...noPrice, expectedVersion: currentVersion,
      })).status, 400, "An active configured price cannot be removed without disabling the service");
      await update({ active: false, customerVisible: false, pricingMode: "review", fixedAmount: null, percentageRate: null });
      const { id: inactiveId, version: inactiveVersion, ...inactiveConfig } = configured;
      assert.equal((await request(`/api/admin/addons/${inactiveId}`, "PATCH", {
        ...inactiveConfig, active: true, customerVisible: true, expectedVersion: inactiveVersion,
      })).status, 400, "Direct API callers also cannot activate an unpriced service");
      assert.equal((await request("/api/admin/addons", "POST", {
        ...noPrice, identity: "unpriced-activation-fixture",
      })).status, 400, "Creation cannot bypass the activation price requirement");
      assert.deepEqual(await db.query.quotes.findFirst({ where: eq(quotes.id, assisted.id) }), before);
      const currentCatalog = (await ok(await request("/api/admin/addons"))).addOns.filter((item: any) => !item.retired);
      const order = [...currentCatalog].reverse();
      const reorderBody = { services: order.map((item: any) => ({ id: item.id, expectedVersion: item.version })) };
      await ok(await request("/api/admin/addons/reorder", "POST", reorderBody, "catalog"));
      assert.deepEqual((await ok(await request("/api/admin/addons"))).addOns.filter((item: any) => !item.retired).map((item: any) => item.id),
        order.map((item: any) => item.id), "Admin order is persisted");
      assert.deepEqual((await ok(await request("/api/addons", "GET", undefined, ""))).addOns.map((item: any) => item.id),
        order.filter((item: any) => item.active && item.customerVisible).map((item: any) => item.id),
        "Public quoting uses the same configured order");
      assert.equal((await request("/api/admin/addons/reorder", "POST", reorderBody)).status, 409, "Stale reorders cannot overwrite another edit");
      assert.equal((await request("/api/admin/addons/reorder", "POST", { services: [reorderBody.services[0], reorderBody.services[0]] })).status, 409);
      assert.deepEqual(await db.query.quotes.findFirst({ where: eq(quotes.id, assisted.id) }), before, "Ordering never rewrites existing quote snapshots");
    }
    // Review calls retain official route identity and retire branch-specific measurements.
    {
      await pool.query(await readFile("migrations/0023_assisted_existing_storage.sql", "utf8"));
      const branches = await db.select().from(ustorageBranches);
      assert.ok(branches.length >= 1, "isolated official branch fixture");
      const [first] = branches;
      const [second] = await db.insert(ustorageBranches).values({
        externalId: "review-second-branch", googlePlaceId: "synthetic-review-second-place",
        name: "Synthetic second branch", address: "Synthetic canonical second branch address",
        lat: "19.4300000", lng: "-99.1400000", isActive: true, catalogStatus: "official",
      }).returning();
      const [reviewQuote] = await db.insert(quotes).values({
        fromAddress: "Synthetic review origin", toAddress: first.address!, homeSize: "studio",
        workflowMode: "dispatch", storageBranchId: first.id, storageBranchName: first.name,
        storageMoveType: "into_storage", serviceMode: "branch_connected",
        estimatedCost: "5000", estimatedCostHigh: "6500", estimatedCurrency: "MXN",
        storageContractStatus: "existing", storageSizeM2: "12",
        storageSelectedUnitSnapshot: { code: "stale-unit" }, storageSelectedUnitCode: "stale-unit", storageAvailabilityStatus: "available",
      }).returning();
      await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review" }).where(eq(quotes.id, reviewQuote.id));
      await pool.query("UPDATE quotes SET storage_existing_area_m2=12, storage_existing_height_m=3 WHERE id=$1", [reviewQuote.id]);
      const changed = await ok(await request(`/api/admin/quotes/${reviewQuote.id}/review-workspace`, "PATCH", {
        expectedReviewVersion: 0, intake: { toBranchId: second.id, toAddress: "Untrusted typed branch address" },
      }));
      assert.equal(changed.quote.toAddress, second.address, "canonical catalog address wins over submitted text");
      assert.equal(changed.quote.storageBranchId, second.id);
      assert.equal(changed.quote.storageSelectedUnitSnapshot, null);
      assert.equal(changed.quote.storageSelectedUnitCode, null);
      assert.equal(changed.quote.storageAvailabilityStatus, null);
      assert.equal(changed.quote.storageSizeM2, null);
      assert.equal(changed.quote.estimatedCost, null);
      const measurements = await pool.query("SELECT storage_existing_area_m2, storage_existing_height_m FROM quotes WHERE id=$1", [reviewQuote.id]);
      assert.deepEqual(measurements.rows[0], { storage_existing_area_m2: null, storage_existing_height_m: null });
      const review = await ok(await request(`/api/admin/quotes/${reviewQuote.id}/final-review`));
      assert.equal(review.estimateHistory.original, null, "an existing range is not proof of the original estimate");
      assert.equal(review.estimateHistory.previous.low, "5000.00");
      assert.equal(review.estimateHistory.previous.high, "6500.00");
      assert.ok(review.estimateHistory.staleChanges.includes("route.identity"));
      assert.equal((await request(`/api/admin/quotes/${reviewQuote.id}/review-workspace`, "PATCH", {
        expectedReviewVersion: 0, intake: { contactName: "Concurrent overwrite" },
      })).status, 409);
      assert.equal((await request(`/api/admin/quotes/${reviewQuote.id}/review-workspace`, "PATCH", {
        expectedReviewVersion: changed.quote.quoteReviewVersion, intake: { storageExistingAreaM2: "-1" },
      })).status, 400);
      await ok(await request(`/api/admin/quotes/${reviewQuote.id}/review-workspace`, "PATCH", {
        expectedReviewVersion: changed.quote.quoteReviewVersion,
        intake: { storageExistingAreaM2: "14.5", storageExistingHeightM: "2.8" },
      }));
      const current = (await db.query.quotes.findFirst({ where: eq(quotes.id, reviewQuote.id) }))!;
      assert.equal((await request(`/api/admin/quotes/${reviewQuote.id}/review-workspace`, "PATCH", {
        expectedReviewVersion: current.quoteReviewVersion,
        intake: { moveAvailabilityStart: "2030-02-30", moveAvailabilityEnd: "2030-03-01" },
      })).status, 400, "impossible calendar days cannot be saved");
      assert.equal((await request(`/api/admin/quotes/${reviewQuote.id}/review-workspace`, "PATCH", {
        expectedReviewVersion: current.quoteReviewVersion, intake: { fromBranchId: "nonexistent-fixture-branch" },
      })).status, 422, "both-branch combinations are rejected before persistence");
      const newBranchDetails = await ok(await request(`/api/admin/quotes/${reviewQuote.id}/review-workspace`, "PATCH", {
        expectedReviewVersion: current.quoteReviewVersion, intake: { toBranchId: first.id, toAddress: first.address,
          storageExistingAreaM2: "18.25", storageExistingHeightM: "3.10",
          storageContractStatus: "existing", storageRentalIntent: "no_reservation" },
      }));
      assert.equal(newBranchDetails.quote.storageBranchId, first.id);
      const reloadedDetails = await ok(await request(`/api/admin/quotes/${reviewQuote.id}`));
      assert.equal(Number(reloadedDetails.quote.storageExistingAreaM2), 18.25, "new-route measurements survive reload");
      assert.equal(Number(reloadedDetails.quote.storageExistingHeightM), 3.10);
      assert.equal(reloadedDetails.quote.storageContractStatus, "existing");
      assert.equal(reloadedDetails.quote.storageRentalIntent, "no_reservation");
      assert.equal(reloadedDetails.quote.storageSelectedUnitSnapshot, null);
      assert.equal(reloadedDetails.quote.storageAvailabilityStatus, null);
      await db.update(quotes).set({ storageReservationStatus: "confirmed" }).where(eq(quotes.id, reviewQuote.id));
      assert.equal((await request(`/api/admin/quotes/${reviewQuote.id}/review-workspace`, "PATCH", {
        expectedReviewVersion: newBranchDetails.quote.quoteReviewVersion, intake: { toBranchId: second.id },
      })).status, 409, "an existing confirmed storage commitment must be reconciled, not silently discarded");
      assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, reviewQuote.id) }))!.quoteReviewVersion,
        newBranchDetails.quote.quoteReviewVersion, "invalid requests do not advance version");
    }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    mock.restoreAll();
    await pool.end();
  }
});
