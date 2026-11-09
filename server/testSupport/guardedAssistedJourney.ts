import assert from "node:assert/strict";
import { mock } from "node:test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { eq, sql } from "drizzle-orm";
import { chromium } from "playwright";
import { users, userRoles, platformRoles, platformRoleModules, adminPermissions } from "@shared/schema";
import { seedCityTimeFixture } from "./cityTimeFixture";
import { seedReviewPricingFixture } from "./reviewPricingFixture";
import { assistedWriteFailureStage } from "../services/assistedWriteDiagnostics";
import { storage } from "../storage";
import { assignPlatformAdminRole } from "../adminAccess";

/** Real routes/database/guards. Only identity and external routing are synthetic. */
export async function guardedAssistedJourney({ setup, app, server, call, identities, lead }: any) {
  const migration = await readFile("migrations/0075_assisted_initial_owner.sql", "utf8");
  const before = (await setup.execute(sql`SELECT pg_get_functiondef('guard_quote_commercial_write()'::regprocedure) AS body`)).rows[0].body as string;
  await setup.execute(sql.raw(migration));
  await setup.execute(sql.raw(migration)); // Reinstallation must be idempotent.
  const after = (await setup.execute(sql`SELECT pg_get_functiondef('guard_quote_commercial_write()'::regprocedure) AS body`)).rows[0].body as string;
  const originalOwnerCheck = "THEN RAISE EXCEPTION 'Owner must be an active eligible quote administrator'; END IF;";
  const patchedOwnerCheck = `THEN
      -- assisted_initial_owner_only
      IF TG_OP = 'INSERT' THEN
        IF NOT assisted_initial_owner_allowed(NEW) THEN
          RAISE EXCEPTION 'Owner must be an active eligible quote administrator';
        END IF;
      ELSE
        RAISE EXCEPTION 'Owner must be an active eligible quote administrator';
      END IF;
    END IF;`;
  assert.equal(after.replace(patchedOwnerCheck, originalOwnerCheck), before,
    "all other installed commercial guard code is byte-for-byte unchanged");
  await setup.execute(sql.raw(await readFile("migrations/0077_current_platform_role_guards.sql", "utf8")));
  assert.equal((await setup.execute(sql`SELECT platform_role_guard_contract() AS ready`)).rows[0].ready, true);
  // Match the affected production role: a custom Vendedor U-Storage role
  // with explicit creator-only capture and no full quote-management power.
  const roleSlug = "ventas_us";
  const [salesRole] = await setup.insert(platformRoles).values({ slug: roleSlug, name: "Vendedor U-Storage" }).returning();
  await setup.insert(platformRoleModules).values([
    { roleId: salesRole.id, moduleKey: "module:quotes" },
    { roleId: salesRole.id, moduleKey: "capability:quotes:assisted" },
  ]);
  await assignPlatformAdminRole({ targetUserId: identities.sales.id, newRole: roleSlug, actorId: identities.reviewer.id });
  // Commercial now has role-owned management authority. The rejected owner
  // target must genuinely be capture-only, not a current quote manager whose
  // old canManageQuotes flag happens to be false.
  await assignPlatformAdminRole({ targetUserId: identities.other.id, newRole: roleSlug, actorId: identities.reviewer.id });
  await call("/api/admin/active-platform-role", "POST", { role: roleSlug });
  const adapter = { query: (text: string) => setup.execute(sql.raw(text)) };
  await seedCityTimeFixture(adapter);
  await seedReviewPricingFixture(adapter);
  const data = {
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "medium",
    moveAvailabilityStart: "2035-02-01", moveAvailabilityEnd: "2035-02-03",
    preferredMoveDates: ["2035-02-02"], blockedMoveDates: [],
    needsPacking: false, needsUnpacking: false, needsInsurance: false, needsBox: false,
    inventoryItems: [{ name: "Synthetic chair", quantity: 2, category: "chairs", room: "living" }],
  };
  process.env.GOOGLE_PLACES_API_KEY = "synthetic_route_key";
  const localFetch = globalThis.fetch;
  const transport = mock.method(globalThis, "fetch", async (input: any, init: any) => {
    if (String(input) === "https://routes.googleapis.com/directions/v2:computeRoutes")
      return new Response(JSON.stringify({ routes: [{ distanceMeters: 7341, duration: "1221s" }] }), { status: 200 });
    return localFetch(input, init);
  });
  const prefixes = ["/api/admin/assisted-quotes", "/api/admin/quotes/assisted"];
  let savedId = "";
  const expect = async (response: Response, status: number) => {
    assert.equal(response.status, status, await response.clone().text());
    return response.json();
  };
  try {
    for (const prefix of prefixes) {
      for (const input of [lead(), { customerId: identities.client.id, startKey: crypto.randomUUID() }]) {
        const { quote } = await expect(await call(`${prefix}/drafts`, "POST", input), 201);
        savedId = quote.id;
        assert.equal(quote.followUpOwnerId, identities.sales.id);
        assert.equal(quote.createdByAdminId, identities.sales.id);
        const retry = await expect(await call(`${prefix}/drafts`, "POST", input), 200);
        assert.equal(retry.quote.id, quote.id);
        const recovery = await expect(await call(`${prefix}/starts/${input.startKey}`), 200);
        assert.equal(recovery.saved.quoteId, quote.id);
        await expect(await call(`${prefix}/drafts/${quote.id}`, "PATCH", data), 200);
        const resumed = await expect(await call(`${prefix}/drafts/${quote.id}/resume`, "POST", {}), 200);
        assert.equal(resumed.quote.inventoryItems[0].quantity, 2);
        const estimate = await expect(await call("/api/quotes/calculate-estimate", "POST", {
          quoteId: quote.id, items: data.inventoryItems, originCity: "Synthetic origin",
          fromAddress: data.fromAddress, toAddress: data.toAddress,
        }), 200);
        assert.ok(estimate.estimatedCost.high > 0);
        const final = await expect(await call(`${prefix}/drafts/${quote.id}/finalize`, "POST", {}), 200);
        assert.equal(final.quote.isPartial, false, "this is a submitted request, not just a saved draft");
        assert.equal(final.quote.commercialStage, "submitted_new");
        assert.equal(final.quote.workflowStatus, "intake");
        assert.equal(final.quote.followUpOwnerId, identities.sales.id);
        assert.equal(final.quote.actingEmployeeId, identities.sales.id);
        const again = await expect(await call(`${prefix}/drafts/${quote.id}/finalize`, "POST", {}), 200);
        assert.equal(again.quote.id, quote.id);
        const evidence = (await setup.execute(sql`SELECT
          (SELECT count(*) FROM quote_activity_log WHERE quote_id=${quote.id}
            AND action_type='assisted_draft_finalized')::int AS submitted,
          (SELECT count(*) FROM quote_audit_events WHERE quote_id=${quote.id}
            AND actor_id=${identities.sales.id})::int AS actor_audits`)).rows[0];
        assert.equal(evidence.submitted, 1);
        assert.ok(Number(evidence.actor_audits) > 0);
        assert.equal((await call(`${prefix}/drafts/${quote.id}`, "PATCH", data)).status, 409);
      }
    }
    // The current role (not legacy admin flags) defines owner eligibility.
    // Keep both negative targets: the capture-only account and the account
    // without quote access. The separate manager is genuinely eligible.
    const eligibility = (await setup.execute(sql`SELECT
      platform_quote_owner_eligible(${identities.manager.id}) AS eligible,
      platform_quote_owner_eligible(${identities.other.id}) AS capture_only,
      platform_quote_owner_eligible(${identities.denied.id}) AS ineligible`)).rows[0];
    assert.equal(eligibility.eligible, true);
    assert.equal(eligibility.capture_only, false);
    assert.equal(eligibility.ineligible, false);
    await assert.rejects(setup.execute(sql`UPDATE quotes SET follow_up_owner_id=${identities.other.id}
      WHERE id=${savedId}`));
    await assert.rejects(setup.execute(sql`UPDATE quotes SET follow_up_owner_id=${identities.denied.id}
      WHERE id=${savedId}`));
    assert.equal((await setup.execute(sql`SELECT follow_up_owner_id FROM quotes WHERE id=${savedId}`)).rows[0].follow_up_owner_id,
      identities.sales.id, "a rejected ineligible-owner change leaves the original owner intact");
    // Eligible target or not, creator-only capture still grants no reassignment.
    const fresh = await expect(await call(`${prefixes[0]}/drafts`, "POST", lead()), 201);
    assert.equal((await call(`${prefixes[0]}/drafts/${fresh.quote.id}/follow-up-owner`, "PATCH",
      { followUpOwnerId: identities.other.id })).status, 403);
    assert.equal((await call(`${prefixes[0]}/drafts/${fresh.quote.id}/follow-up-owner`, "PATCH",
      { followUpOwnerId: identities.manager.id })).status, 403);
    // Transaction-local initial authority cannot leak to an unrelated insert.
    await assert.rejects(setup.execute(sql`INSERT INTO quotes
      (from_address,to_address,home_size,is_partial,quote_origin,acting_employee_id,created_by_admin_id,follow_up_owner_id)
      VALUES ('Synthetic origin','Synthetic destination','medium',true,'assisted',
        ${identities.sales.id},${identities.sales.id},${identities.sales.id})`));
    for (const prefix of prefixes) {
      for (const actor of ["denied", "client", ""])
        assert.ok([401, 403].includes((await call(`${prefix}/drafts`, "POST", lead(), actor)).status));
      await setup.update(users).set({ isActive: false }).where(eq(users.id, identities.sales.id));
      assert.ok([401, 403].includes((await call(`${prefix}/drafts`, "POST", lead())).status));
      assert.ok([401, 403].includes((await call(`${prefix}/drafts/${fresh.quote.id}/finalize`, "POST", {})).status));
      await setup.update(users).set({ isActive: true }).where(eq(users.id, identities.sales.id));
      const role = (await setup.select().from(platformRoles).where(eq(platformRoles.slug, "start_denied")))[0];
      await setup.insert(userRoles).values({ userId: identities.sales.id, role: role.slug }).onConflictDoNothing();
      await expect(await call("/api/admin/active-platform-role", "POST", { role: role.slug }), 200);
      assert.equal((await call(`${prefix}/drafts`, "POST", lead())).status, 403);
      assert.equal((await call(`${prefix}/drafts/${fresh.quote.id}/finalize`, "POST", {})).status, 403);
      assert.equal((await call(`${prefix}/drafts/${fresh.quote.id}/finalize`, "POST", {})).status, 403);
      await expect(await call("/api/admin/active-platform-role", "POST", { role: roleSlug }), 200);
      await setup.update(userRoles).set({ isActive: false })
        .where(sql`user_id=${identities.sales.id} AND role=${roleSlug}`);
      assert.equal((await call(`${prefix}/drafts`, "POST", lead())).status, 403);
      await setup.update(userRoles).set({ isActive: true })
        .where(sql`user_id=${identities.sales.id} AND role=${roleSlug}`);
      await expect(await call("/api/admin/active-platform-role", "POST", { role: roleSlug }), 200);
    }
    // Guarded audit failure still rolls back quote, prospect and commercial audit.
    const counts = async () => (await setup.execute(sql`SELECT
      (SELECT count(*) FROM quotes)::int AS quotes,
      (SELECT count(*) FROM quote_audit_events)::int AS audit,
      (SELECT count(*) FROM quote_activity_log)::int AS activity,
      (SELECT count(*) FROM quote_prospects)::int AS associations,
      (SELECT count(*) FROM quote_client_intakes)::int AS intakes,
      (SELECT count(*) FROM users)::int AS users`)).rows[0];
    const snapshot = await counts(), input = lead();
    const broken = mock.method(storage, "createQuoteActivityLog", async () => { throw new Error("Synthetic audit failure"); });
    const auditFailed = await call(`${prefixes[0]}/drafts`, "POST", input);
    assert.equal(auditFailed.status, 503, await auditFailed.clone().text());
    broken.mock.restore();
    assert.deepEqual(await counts(), snapshot);
    await expect(await call(`${prefixes[0]}/drafts`, "POST", input), 201);
    await expect(await call(`${prefixes[0]}/drafts/${fresh.quote.id}`, "PATCH", data), 200);
    const submissionBefore = await counts();
    const activity = storage.createQuoteActivityLog.bind(storage);
    const blockedSubmit = mock.method(storage, "createQuoteActivityLog", async (...args: Parameters<typeof activity>) => {
      if (args[0].actionType === "assisted_draft_finalized") throw new Error("Synthetic submit audit failure");
      return activity(...args);
    });
    try {
      assert.equal((await call(`${prefixes[0]}/drafts/${fresh.quote.id}/finalize`, "POST", {})).status, 503);
      assert.deepEqual(await counts(), submissionBefore);
      assert.equal((await storage.getQuote(fresh.quote.id))?.isPartial, true);
    } finally { blockedSubmit.mock.restore(); }
    const retriedSubmit = await expect(await call(`${prefixes[0]}/drafts/${fresh.quote.id}/finalize`, "POST", {}), 200);
    assert.equal(retriedSubmit.quote.isPartial, false);
    assert.equal(assistedWriteFailureStage({ writeStage: "forged" }), undefined);
    await guardedBrowser({ app, server, setup, call, data, identities, expect, roleSlug });
    const [permissions] = await setup.select().from(adminPermissions).where(eq(adminPermissions.userId, identities.sales.id));
    assert.equal(permissions.canManageQuotes, false);
    assert.equal(permissions.isSuperAdmin, false);
  } finally { transport.mock.restore(); }
}

async function guardedBrowser({ app, server, setup, call, data, identities, expect, roleSlug }: any) {
  const directory = await mkdtemp(path.join(tmpdir(), "ventas-guarded-browser-"));
  const { createServer, loadConfigFromFile, mergeConfig } = await import("vite");
  const loaded = await loadConfigFromFile({ command: "serve", mode: "development" });
  assert.ok(loaded);
  const config = mergeConfig(loaded.config, {
    configFile: false, cacheDir: path.join(directory, "cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  config.plugins = config.plugins?.flat().filter((plugin: any) => plugin?.name !== "runtime-error-plugin");
  const vite = await createServer({
    ...config,
    // Do not install the workspace's websocket error overlay in an isolated
    // HTTP fixture with HMR disabled. Application errors remain asserted below.
  });
  app.use(async (req: any, res: any, next: any) => {
    if (!req.path.startsWith("/admin/dashboard")) return next();
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/assistedAccessBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({
    executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"],
  });
  const context = await browser.newContext({ extraHTTPHeaders: { "X-Forwarded-Proto": "https" } });
  await context.addCookies([{ name: "fixture_provider", value: "sales", url: origin }]);
  const selected = await context.request.post(origin + "/api/admin/active-platform-role", { data: { role: roleSlug } });
  assert.equal(selected.status(), 200, await selected.text());
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/__fixture/provider-session")
      return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "sales" } });
    return route.continue(); // No API response fixtures: all writes use real guards.
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const errors: string[] = [];
  const failedResponses: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", async response => {
    if (response.status() >= 400 && new URL(response.url()).pathname.startsWith("/api/admin/assisted-quotes"))
      failedResponses.push(`${response.status()} ${new URL(response.url()).pathname} ${(await response.text()).slice(0, 1200)}`);
  });
  try {
    await page.goto(origin + "/admin/dashboard/quotes/assisted?lang=en");
    await page.getByPlaceholder("Name and surname").fill("Guarded browser customer");
    await page.getByPlaceholder("+52 55...").fill("5599988888");
    const created = page.waitForResponse(response => response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/admin/assisted-quotes/drafts");
    await page.getByRole("button", { name: "Start quote", exact: true }).click();
    const createdResponse = await created;
    const { quote } = await expect(new Response(await createdResponse.text(), { status: createdResponse.status() }), 201);
    await page.getByRole("heading", { name: "Guarded browser customer", exact: true }).waitFor();
    // Prepare saved inputs through the real PATCH endpoint, then exercise the
    // actual restored wizard, calculation, final save and submit button.
    await expect(await call(`/api/admin/assisted-quotes/drafts/${quote.id}`, "PATCH", data), 200);
    await page.reload();
    await page.getByRole("heading", { name: "Guarded browser customer", exact: true }).waitFor();
    const submitted = page.waitForResponse(response => response.request().method() === "POST" &&
      response.url().endsWith(`/drafts/${quote.id}/finalize`));
    for (let step = 1; step < 4; step++) {
      await page.getByText(`Step ${step} of 4`, { exact: true }).waitFor();
      await page.getByTestId("button-next").click();
      await page.getByText(`Step ${step + 1} of 4`, { exact: true }).waitFor();
    }
    await page.getByTestId("button-submit-quote").click();
    const submittedResponse = await submitted;
    const final = await expect(new Response(await submittedResponse.text(), { status: submittedResponse.status() }), 200);
    assert.equal(final.quote.isPartial, false);
    assert.equal(final.quote.commercialStage, "submitted_new");
    assert.equal(final.quote.actingEmployeeId, identities.sales.id);
    await page.getByRole("heading", { name: "Moving request saved", exact: true }).waitFor();
    await page.reload();
    await page.getByRole("heading", { name: "Moving request saved", exact: true }).waitFor();
    const persisted = (await setup.execute(sql`SELECT is_partial,commercial_stage FROM quotes WHERE id=${quote.id}`)).rows[0];
    assert.equal(persisted.is_partial, false);
    assert.equal(persisted.commercial_stage, "submitted_new");
    assert.deepEqual(errors, []);
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : "Browser failure"}\nApplication fixture errors: ${errors.join("\n")}\nFailed fixture responses: ${failedResponses.join("\n")}\nRendered fixture: ${(await page.locator("body").innerText()).slice(-4500)}`);
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await rm(directory, { recursive: true, force: true });
  }
}
