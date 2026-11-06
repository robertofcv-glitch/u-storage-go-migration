import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { clerkClient } from "@clerk/express";
import { eq, sql } from "drizzle-orm";
import { db, pool, getAccountDatabase, closeAccountDatabase, closeQuoteDatabase } from "./db";
import { users, userRoles, authIdentities, platformRoles, platformRoleModules, quoteActivityLog, quoteProspects, clientProspects, quotes, adminPermissions } from "@shared/schema";
import { registerRoutes } from "./routes";
import { QUOTE_SAVING_REPAIR_DIGEST } from "./quotePersistenceRepair";
import { isAssistedPersistenceRoute, setQuotePersistenceReady } from "./quotePersistenceContext";
import { safeErrorMetadata } from "./privateLogging";
import { assertOutboundAllowed } from "./migrationSafety";
import { storage } from "./storage";
import { readFile } from "node:fs/promises";
import { assignPlatformAdminRole } from "./adminAccess";
import { guardedAssistedJourney } from "./testSupport/guardedAssistedJourney";

test("assisted starts allocate real numbers through the scoped writer, never the read-only general pool", { timeout: 300_000 }, async t => {
  process.env.NODE_ENV = "production";
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.MIGRATION_MODE = "true";
  process.env.SESSION_SECRET = "synthetic_assisted_start_session";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.QUOTE_SAVING_REPAIR_APPROVAL = QUOTE_SAVING_REPAIR_DIGEST;
  pool.options.options = "-c default_transaction_read_only=on";
  const setup = getAccountDatabase();
  const identities: Record<string, any> = {};
  for (const [subject, userType] of [["sales", "admin"], ["other", "admin"], ["denied", "admin"], ["reviewer", "admin"], ["manager", "admin"], ["client", "client"]] as const) {
    const [user] = await setup.insert(users).values({
      email: `${subject}@u-storagelogistics.com`, fullName: `Synthetic ${subject}`, userType,
      phone: "5512345678", isActive: true,
    }).returning();
    identities[subject] = user;
    await setup.insert(authIdentities).values({ subject, userId: user.id, initialVerifiedEmail: user.email! });
    await setup.insert(userRoles).values({ userId: user.id, role: userType });
  }
  const [role] = await setup.insert(platformRoles).values({ slug: "start_denied", name: "No Sales" }).returning();
  await setup.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:payments" });
  const [manualManager] = await setup.insert(platformRoles).values({ slug: "manual_quote_manager", name: "Manual quote management" }).returning();
  await setup.insert(platformRoleModules).values(["module:quotes", "action:quotes:manage"].map(moduleKey =>
    ({ roleId: manualManager.id, moduleKey })));
  await setup.insert(userRoles).values([
    { userId: identities.sales.id, role: "commercial" },
    { userId: identities.other.id, role: "commercial" },
    { userId: identities.denied.id, role: role.slug },
    { userId: identities.reviewer.id, role: "super_admin" },
    { userId: identities.manager.id, role: manualManager.slug },
  ]);
  // This fixture explicitly approves Capture requests; Sales viewing alone
  // must no longer create or continue an intake.
  await setup.execute(sql`INSERT INTO platform_role_modules(role_id,module_key)
    SELECT id,'capability:quotes:assisted' FROM platform_roles WHERE slug='commercial'
    ON CONFLICT DO NOTHING`);
  await setup.insert(adminPermissions).values({ userId: identities.reviewer.id, isSuperAdmin: true });
  await setup.execute(sql`UPDATE ustorage_settings SET general_moves_enabled=true`);
  const [inactive] = await setup.insert(users).values({
    fullName: "Inactive synthetic client", email: "inactive@example.test", userType: "client", isActive: false,
  }).returning();
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, passwordEnabled: true, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: identities[subject]?.email, verification: { status: "verified" } }],
  }));
  const app = express();
  // Model the trusted TLS-terminating proxy so production secure preference
  // cookies actually persist selected roles in this loopback-only harness.
  app.set("trust proxy", "loopback");
  app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  app.post("/api/fixture-unrelated-write", async (_req, res) => {
    try { await db.execute(sql`UPDATE users SET full_name=full_name`); res.sendStatus(204); }
    catch (error) { res.status(503).json(safeErrorMetadata(error)); }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const cookies: Record<string, string> = {};
  const call = async (path: string, method = "GET", body?: unknown, actor = "sales") => {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method, headers: { Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}`, "Content-Type": "application/json",
        "X-Forwarded-Proto": "https" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (cookie) cookies[actor] = cookie.split(";")[0];
    return response;
  };
  const prefixes = ["/api/admin/assisted-quotes", "/api/admin/quotes/assisted"];
  let phoneSequence = 0;
  const lead = () => ({ startKey: randomUUID(), customerName: "Synthetic new lead", customerPhone: `55999${String(++phoneSequence).padStart(5, "0")}` });
  const count = async () => Number((await setup.execute(sql`SELECT count(*)::int AS n FROM quotes`)).rows[0].n);
  try {
    await t.test("reproduces the reported nextval failure outside an authorized request", async () => {
      await assert.rejects(db.execute(sql`SELECT nextval('quote_number_seq')`), error => {
        assert.equal(safeErrorMetadata(error).code, "25006"); return true;
      });
    });
    await t.test("selected clients hydrate safely and new leads persist unclaimed profiles without accounts", async () => {
      const before = await setup.select().from(users);
      for (const prefix of prefixes) {
        const response = await call(`${prefix}/drafts`, "POST", { customerId: identities.client.id, startKey: randomUUID() });
        assert.equal(response.status, 201, await response.clone().text());
        const { quote } = await response.json();
        assert.match(quote.quoteNumber, /^RK-\d{6,}$/);
        assert.equal(quote.userId, null, "staff selection associates the prospect, not authorized ownership");
        assert.equal(quote.leadCustomerId, identities.client.id);
        assert.equal(quote.actingEmployeeId, identities.sales.id);
        assert.equal(quote.createdByAdminId, identities.sales.id);
        assert.equal(quote.contactName, identities.client.fullName);
        assert.equal(quote.contactPhone, identities.client.phone);
        assert.equal((await call(`${prefix}/drafts/${quote.id}`, "PATCH", { contactName: "Quote contact only" })).status, 200);
        const resumed = await call(`${prefix}/drafts/${quote.id}/resume`, "POST", {});
        assert.equal(resumed.status, 200);
        assert.equal((await resumed.json()).quote.contactPhone, identities.client.phone);
        assert.equal((await storage.getAdminQuotesList()).find(row => row.id === quote.id)?.contactPhone, identities.client.phone);
        const phoneOnly = lead();
        const created = await call(`${prefix}/drafts`, "POST", phoneOnly);
        assert.equal(created.status, 201, await created.clone().text());
        const createdQuote = (await created.json()).quote;
        assert.equal(createdQuote.userId, null);
        assert.equal(createdQuote.contactEmail, null);
        assert.equal(createdQuote.contactPhone, phoneOnly.customerPhone);
        const continued = await call(`${prefix}/drafts/${createdQuote.id}/resume`, "POST", {});
        assert.equal(continued.status, 200);
        assert.equal((await continued.json()).quote.contactPhone, phoneOnly.customerPhone);
        const [link] = await setup.select().from(quoteProspects).where(eq(quoteProspects.quoteId, createdQuote.id));
        assert.equal((await setup.select().from(clientProspects).where(eq(clientProspects.userId, link.userId)))[0].state, "unclaimed");
      }
      const after = await setup.select().from(users);
      assert.deepEqual(after.filter(user => before.some(original => original.id === user.id)), before, "Existing identities unchanged");
      assert.equal(after.length, before.length + prefixes.length);
    });
    await t.test("server-side exact matches need deliberate resolution; search never exposes staff or inactive clients", async () => {
      const response = await call(`${prefixes[0]}/drafts`, "POST", {
        ...lead(), customerEmail: identities.client.email,
      });
      assert.equal(response.status, 409);
      const payload = await response.json();
      assert.equal(payload.code, "ASSISTED_CUSTOMER_MATCH");
      assert.deepEqual(Object.keys(payload.customers[0]).sort(), ["email", "fullName", "id", "phone"]);
      const separate = await call(`${prefixes[0]}/drafts`, "POST", {
        ...lead(), customerEmail: identities.client.email, confirmNewLead: true,
      });
      assert.equal(separate.status, 201);
      assert.equal((await separate.json()).quote.userId, null);
      for (const user of [identities.sales, inactive]) {
        assert.equal((await call(`${prefixes[0]}/drafts`, "POST", { customerId: user.id, startKey: randomUUID() })).status, 404);
        const result = await (await call(`${prefixes[0]}/customers?q=${encodeURIComponent(user.email)}`)).json();
        assert.deepEqual(result.customers, []);
      }
      for (const body of [{ customerName: "Missing contact" }, { customerName: "Invalid contact", customerPhone: "abc" },
        { customerName: "Invalid email", customerEmail: "bad" }]) {
        assert.equal((await call(`${prefixes[0]}/drafts`, "POST", body)).status, 422);
      }
    });
    await t.test("email-only assisted prospect claims preserve ID, require reference after finalization and never grant staff draft editing", async () => {
      const response = await call(`${prefixes[0]}/drafts`, "POST", {
        startKey: randomUUID(), customerName: "Email-only assisted lead", customerEmail: "assisted-return@example.test",
        fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "small",
      });
      assert.equal(response.status, 201, await response.clone().text());
      const { quote } = await response.json();
      const [link] = await setup.select().from(quoteProspects).where(eq(quoteProspects.quoteId, quote.id));
      identities.returnclient = { email: "assisted-return@example.test" };
      const signed = await call("/api/auth/user", "GET", undefined, "returnclient");
      assert.equal(signed.status, 200, await signed.clone().text());
      assert.equal((await signed.json()).id, link.userId);
      assert.equal((await storage.getQuote(quote.id))?.userId, null, "claiming a profile cannot acquire a staff draft");
      assert.equal((await call(`/api/quotes/${quote.id}`, "GET", undefined, "returnclient")).status, 403);
      const access = { reference: quote.quoteNumber, email: identities.returnclient.email };
      assert.equal((await call("/api/quote-access/claim", "POST", access, "returnclient")).status, 403);
      assert.equal((await call(`${prefixes[0]}/drafts/${quote.id}`, "PATCH", { contactName: "Forbidden" }, "returnclient")).status, 403);
      await setup.update(quotes).set({ adminNotes: "Internal staff note - never disclose" }).where(eq(quotes.id, quote.id));
      const updated = await call(`${prefixes[0]}/drafts/${quote.id}`, "PATCH", {
        moveAvailabilityStart: "2035-02-01", moveAvailabilityEnd: "2035-02-03",
        preferredMoveDates: ["2035-02-02"], blockedMoveDates: [],
        inventoryItems: [{ name: "Synthetic chair", quantity: 1, category: "chairs", room: "living" }],
      });
      assert.equal(updated.status, 200, await updated.clone().text());
      const final = await call(`${prefixes[0]}/drafts/${quote.id}/finalize`, "POST", {});
      assert.equal(final.status, 200, await final.clone().text());
      const claimed = await call("/api/quote-access/claim", "POST", access, "returnclient");
      assert.equal(claimed.status, 200, await claimed.clone().text());
      assert.deepEqual(await claimed.json(), { quoteId: quote.id });
      const stored = await storage.getQuote(quote.id);
      assert.equal(stored?.userId, link.userId);
      assert.equal(stored?.workflowStatus, "intake", "assisted return does not launch partner solicitation");
      assert.equal(stored?.companyId, null);
      assert.equal(stored?.actingEmployeeId, identities.sales.id);
      const visible = await call(`/api/quotes/${quote.id}`, "GET", undefined, "returnclient");
      assert.equal(visible.status, 200);
      const dto = (await visible.json()).quote;
      assert.equal(dto.adminNotes, undefined);
      assert.equal(dto.actingEmployeeId, undefined);
      assert.equal(dto.quoteSessionId, undefined);
      assert.equal((await call(`${prefixes[0]}/drafts/${quote.id}/resume`, "POST", {}, "returnclient")).status, 403);
    });
    await t.test("management-only manual creation preserves contacts without granting assisted capture; Usuarios exposes associations", async () => {
      const input = { customerName: "Manual contact", customerEmail: "manual@example.test", customerPhone: "5588887777",
        fromAddress: "Manual origin", toAddress: "Manual destination", homeSize: "small" };
      assert.equal((await call("/api/admin/quotes", "POST", input, "client")).status, 403);
      const saved = await call("/api/admin/quotes", "POST", input, "manager");
      assert.equal(saved.status, 200, await saved.clone().text());
      const { quote } = await saved.json();
      assert.equal(quote.contactEmail, input.customerEmail);
      assert.equal(quote.contactPhone, input.customerPhone);
      assert.equal(quote.contactName, input.customerName);
      assert.equal(quote.userId, null);
      assert.equal(quote.quoteOrigin, "manual_admin");
      assert.equal(quote.createdByAdminId, identities.manager.id);
      assert.equal((await call(`${prefixes[0]}/drafts`, "POST", {}, "manager")).status, 403,
        "manual quote management is not permission to start assisted capture");
      const [link] = await setup.select().from(quoteProspects).where(eq(quoteProspects.quoteId, quote.id));
      const detail = await call(`/api/admin/users/${link.userId}`, "GET", undefined, "reviewer");
      assert.equal(detail.status, 200, await detail.clone().text());
      assert.equal((await detail.json()).user.clientAccessState, "unclaimed");
      const associated = await call(`/api/admin/users/${link.userId}/quotes`, "GET", undefined, "reviewer");
      assert.equal(associated.status, 200, await associated.clone().text());
      assert.equal((await associated.json()).quotes.find((q: any) => q.id === quote.id).prospectOnly, true);
      const list = await call("/api/admin/users", "GET", undefined, "reviewer");
      assert.equal(list.status, 200);
      assert.equal((await list.json()).users.find((u: any) => u.id === link.userId).clientAccessState, "unclaimed");
      const canonicalList = await call("/api/admin/organization/users", "GET", undefined, "reviewer");
      assert.equal(canonicalList.status, 200, await canonicalList.clone().text());
      assert.equal((await canonicalList.json()).users.find((u: any) => u.id === link.userId).clientAccessState, "unclaimed");
      assert.equal((await call(`/api/admin/users/${link.userId}`, "GET", undefined, "client")).status, 403);
      assert.equal((await db.execute(sql`SELECT current_setting('transaction_read_only') AS mode`)).rows[0].mode, "on");
      await assert.rejects(db.insert(users).values({ email: "unscoped@example.test" }));
    });
    await t.test("both authenticated quote creation routes retain personal ownership and preserve captured contact snapshots through the scoped writer", async () => {
      for (const path of ["/api/quotes", "/api/client/quotes"]) {
        const response = await call(path, "POST", {
          fromAddress: "Authenticated origin", toAddress: "Authenticated destination", homeSize: "small",
          date: "2035-02-02", contactName: "Snapshot name", contactEmail: "snapshot@example.test", contactPhone: "5554443333",
        }, "client");
        assert.ok([200, 201].includes(response.status), await response.clone().text());
        const { quote } = await response.json();
        const stored = await storage.getQuote(quote.id);
        assert.equal(stored?.contactEmail, "snapshot@example.test");
        assert.equal(stored?.userId, identities.client.id);
        assert.equal(stored?.companyId, null);
        const [association] = await setup.select().from(quoteProspects).where(eq(quoteProspects.quoteId, quote.id));
        assert.equal(association.userId, identities.client.id);
        assert.equal((await storage.getUser(identities.client.id))?.email, identities.client.email, "contact capture cannot rewrite a verified identity");
      }
    });
    await t.test("concurrent retries across aliases recover one draft; distinct starts get distinct numbers", async () => {
      const input = lead(), before = await count();
      const responses = await Promise.all(prefixes.map(prefix => call(`${prefix}/drafts`, "POST", input)));
      assert.deepEqual(responses.map(response => response.status).sort(), [200, 201]);
      const results = await Promise.all(responses.map(response => response.json()));
      assert.equal(results[0].quote.id, results[1].quote.id);
      assert.equal(await count(), before + 1);
      const changed = await call(`${prefixes[0]}/drafts`, "POST", { ...input, customerName: "Different lead" });
      assert.equal(changed.status, 409);
      assert.equal((await changed.json()).code, "ASSISTED_START_ALREADY_SAVED");
      const different = await Promise.all(Array.from({ length: 6 }, () => call(`${prefixes[0]}/drafts`, "POST", lead())));
      const quotes = await Promise.all(different.map(async r => { assert.equal(r.status, 201); return (await r.json()).quote; }));
      assert.equal(new Set(quotes.map(q => q.quoteNumber)).size, quotes.length);
    });
    await t.test("key-only recovery is read-only, operator-bound and permits an explicitly new attempt", async () => {
      const input = lead(), before = await count();
      const created = await (await call(`${prefixes[0]}/drafts`, "POST", input)).json();
      for (const prefix of prefixes) {
        const recovered = await call(`${prefix}/starts/${input.startKey}`);
        assert.equal(recovered.status, 200, await recovered.clone().text());
        assert.equal(recovered.headers.get("cache-control"), "no-store");
        assert.deepEqual(await recovered.json(), { state: "saved", saved: {
          quoteId: created.quote.id, quoteNumber: created.quote.quoteNumber,
          contactName: input.customerName, canResume: true,
        } });
        const differentOperator = await call(`${prefix}/starts/${input.startKey}`, "GET", undefined, "other");
        assert.deepEqual(await differentOperator.json(), { state: "not_found" });
        assert.equal((await call(`${prefix}/starts/not-a-key`)).status, 400);
        for (const actor of ["denied", "client", ""]) {
          assert.ok([401, 403].includes((await call(`${prefix}/starts/${input.startKey}`, "GET", undefined, actor)).status));
        }
      }
      assert.equal(await count(), before + 1, "Recovery never creates a quote");
      const changed = await call(`${prefixes[0]}/drafts`, "POST", { ...input, customerName: "New identity after reload" });
      assert.equal(changed.status, 409);
      assert.equal((await changed.json()).quoteId, created.quote.id);
      const next = await call(`${prefixes[0]}/drafts`, "POST", { ...input, startKey: randomUUID(), customerName: "Acknowledged separate start", confirmNewLead: true });
      assert.equal(next.status, 201);
      assert.notEqual((await next.json()).quote.id, created.quote.id);
      assert.equal(await count(), before + 2);
      assert.equal((await db.execute(sql`SELECT current_setting('transaction_read_only') AS mode`)).rows[0].mode, "on");
    });
    await t.test("missing sequence and readiness fail closed without runtime schema creation", async () => {
      setQuotePersistenceReady(false);
      assert.equal((await call(`${prefixes[0]}/drafts`, "POST", lead())).status, 503);
      setQuotePersistenceReady(true);
      const before = await count();
      await setup.execute(sql`ALTER SEQUENCE quote_number_seq RENAME TO fixture_hidden_quote_number_seq`);
      try {
        const response = await call(`${prefixes[0]}/drafts`, "POST", lead());
        assert.equal(response.status, 503);
        const body = await response.json();
        assert.equal(body.code, "ASSISTED_SAVING_UNAVAILABLE");
        assert.equal(body.outcome, "not_saved");
        assert.equal(await count(), before);
        assert.equal((await setup.execute(sql`SELECT to_regclass('quote_number_seq') AS seq`)).rows[0].seq, null);
      } finally { await setup.execute(sql`ALTER SEQUENCE fixture_hidden_quote_number_seq RENAME TO quote_number_seq`); }
    });
    await t.test("audit failure rolls back the whole start, and raw exception details never reach the user", async () => {
      const before = await count(), input = lead();
      const profilesBefore = (await setup.select().from(clientProspects)).length;
      const usersBefore = (await setup.select().from(users)).length;
      const broken = mock.method(storage, "createQuoteActivityLog", async () => { throw new Error("Failed query SELECT private@example.test params secret"); });
      const response = await call(`${prefixes[0]}/drafts`, "POST", input);
      broken.mock.restore();
      assert.equal(response.status, 503);
      const text = await response.text();
      assert.doesNotMatch(text, /SELECT|params|private@example|secret/);
      assert.ok(JSON.parse(text).supportReference);
      assert.equal(await count(), before);
      assert.equal((await setup.select().from(clientProspects)).length, profilesBefore);
      assert.equal((await setup.select().from(users)).length, usersBefore);
      assert.equal((await call(`${prefixes[0]}/drafts`, "POST", input)).status, 201);
    });
    await t.test("detached transaction callbacks lose their writer after the response", async () => {
      let detached: Promise<unknown> | undefined;
      const original = storage.createQuoteActivityLog.bind(storage);
      const watched = mock.method(storage, "createQuoteActivityLog", async (...args: Parameters<typeof original>) => {
        if (!detached) detached = new Promise(resolve => setTimeout(async () => {
          try { await db.execute(sql`UPDATE users SET full_name=full_name`); resolve({ unexpectedWrite: true }); }
          catch (error) { resolve(safeErrorMetadata(error)); }
        }, 150));
        return original(...args);
      });
      try {
        assert.equal((await call(`${prefixes[0]}/drafts`, "POST", lead())).status, 201);
        assert.deepEqual((await detached as any).code, "25006");
      } finally { watched.mock.restore(); }
    });
    await t.test("staff access and all unrelated migration protections remain enforced", async () => {
      for (const prefix of prefixes) for (const actor of ["denied", "client", ""]) {
        const response = await call(`${prefix}/drafts`, "POST", lead(), actor);
        assert.ok([401, 403].includes(response.status), `${actor}: ${response.status}`);
      }
      const unrelated = await call("/api/fixture-unrelated-write", "POST", {});
      assert.equal((await unrelated.json()).code, "25006");
      assert.equal((await db.execute(sql`SELECT current_setting('transaction_read_only') AS mode`)).rows[0].mode, "on");
      for (const provider of ["Email", "Payments", "CRM", "WhatsApp"]) assert.throws(() => assertOutboundAllowed(provider));
      for (const path of ["/api/admin/assisted-quotes/drafts/example/discard", "/api/admin/assisted-quotes/drafts/extra/unknown",
        "/api/admin/quotes", "/api/internal/workers/run"]) assert.equal(isAssistedPersistenceRoute("POST", path), false);
      assert.equal(process.env.MIGRATION_MODE, "true");
      assert.ok((await setup.select().from(quoteActivityLog).where(eq(quoteActivityLog.actionType, "assisted_draft_created"))).length);
    });
    await t.test("partial guard installation fails before consulting legacy owner permissions", async () => {
      // The current command contract must reject an incomplete rollout, rather
      // than allowing the old owner flags to decide a role-authorized command.
      for (const file of ["0017_quote_commercial_foundation.sql", "0020_quote_finance.sql",
        "0063_commercial_outcomes.sql", "0064_direct_sourcing.sql", "0064_unresolved_quote_intake.sql",
        "0072_review_entry_ownership.sql"]) {
        await setup.execute(sql.raw(await readFile(`migrations/${file}`, "utf8")));
      }
      await assignPlatformAdminRole({
        targetUserId: identities.sales.id, newRole: "ventas", actorId: identities.reviewer.id,
      });
      await setup.execute(sql`INSERT INTO platform_role_modules(role_id,module_key)
        SELECT id,'capability:quotes:assisted' FROM platform_roles WHERE slug='ventas'
        ON CONFLICT DO NOTHING`);
      const [permissions] = await setup.select().from(adminPermissions)
        .where(eq(adminPermissions.userId, identities.sales.id));
      for (const key of ["canManageQuotes", "canManageUsers", "canManageMovers",
        "canManageSettings", "canAccessDatabase", "canManageAdmins", "isSuperAdmin"] as const)
        assert.equal(permissions[key], false, key);
      const activate = await call("/api/admin/active-platform-role", "POST", { role: "ventas" });
      assert.equal(activate.status, 200, await activate.clone().text());
      assert.ok((await activate.json()).effectivePermissions.includes("module:quotes"));
      const counts = async () => (await setup.execute(sql`SELECT
        (SELECT count(*)::int FROM quotes) AS quotes,
        (SELECT count(*)::int FROM quote_activity_log) AS activity,
        (SELECT count(*)::int FROM quote_audit_events) AS audit,
        (SELECT count(*)::int FROM quote_prospects) AS associations,
        (SELECT count(*)::int FROM quote_client_intakes) AS intakes,
        (SELECT count(*)::int FROM client_prospects) AS prospects,
        (SELECT count(*)::int FROM users) AS users`)).rows[0];
      const before = await counts();
      const original = storage.createQuote.bind(storage);
      let verifiedOwnerRejections = 0;
      const observed = mock.method(storage, "createQuote", async (...args: Parameters<typeof original>) => {
        assert.equal(args[0].followUpOwnerId, identities.sales.id);
        assert.equal(args[0].actingEmployeeId, identities.sales.id);
        try { return await original(...args); }
        catch (error) {
          // Inspect only inside the synthetic test. Never emit raw DB errors.
          let cause: any = error;
          for (let depth = 0; depth < 8 && cause; depth++, cause = cause.cause) {
            if (cause.code === "P0001" &&
                cause.message === "Owner must be an active eligible quote administrator") {
              verifiedOwnerRejections++;
              break;
            }
          }
          throw error;
        }
      });
      try {
        for (const prefix of prefixes) {
          for (const input of [lead(), { customerId: identities.client.id, startKey: randomUUID() }]) {
            // A repeat of the same start must also leave no partial history.
            for (let attempt = 0; attempt < 2; attempt++) {
              const response = await call(`${prefix}/drafts`, "POST", input);
              assert.equal(response.status, 503);
              const payload = await response.json();
              assert.equal(payload.code, "ASSISTED_START_UNCONFIRMED");
              assert.match(payload.supportReference, /^[a-f0-9-]{36}$/);
              assert.doesNotMatch(JSON.stringify(payload), /Owner must|P0001|SELECT|@/);
              assert.deepEqual(await counts(), before);
            }
          }
        }
        assert.equal(verifiedOwnerRejections, 0,
          "an incomplete installation cannot delegate authorization to old owner flags");
        assert.equal(observed.mock.callCount(), 0,
          "schema readiness rejects before entering quote creation");
      } finally { observed.mock.restore(); }
    });
    await t.test("approved initial ownership supports guarded capture through submission, including the real browser", async () => {
      await guardedAssistedJourney({ setup, app, server, call, identities, lead });
    });
  } finally {
    mock.restoreAll(); setQuotePersistenceReady(false);
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeQuoteDatabase(); await closeAccountDatabase(); await pool.end();
  }
});
