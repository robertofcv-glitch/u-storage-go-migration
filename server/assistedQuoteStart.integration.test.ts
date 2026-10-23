import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { clerkClient } from "@clerk/express";
import { eq, sql } from "drizzle-orm";
import { db, pool, getAccountDatabase, closeAccountDatabase, closeQuoteDatabase } from "./db";
import { users, userRoles, authIdentities, platformRoles, platformRoleModules, quoteActivityLog } from "@shared/schema";
import { registerRoutes } from "./routes";
import { QUOTE_SAVING_REPAIR_DIGEST } from "./quotePersistenceRepair";
import { isAssistedPersistenceRoute, setQuotePersistenceReady } from "./quotePersistenceContext";
import { safeErrorMetadata } from "./privateLogging";
import { assertOutboundAllowed } from "./migrationSafety";
import { storage } from "./storage";

test("assisted starts allocate real numbers through the scoped writer, never the read-only general pool", { timeout: 120_000 }, async t => {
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
  for (const [subject, userType] of [["sales", "admin"], ["other", "admin"], ["denied", "admin"], ["client", "client"]] as const) {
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
  await setup.insert(userRoles).values([
    { userId: identities.sales.id, role: "commercial" },
    { userId: identities.other.id, role: "commercial" },
    { userId: identities.denied.id, role: role.slug },
  ]);
  const [inactive] = await setup.insert(users).values({
    fullName: "Inactive synthetic client", email: "inactive@example.test", userType: "client", isActive: false,
  }).returning();
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, passwordEnabled: true, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: identities[subject]?.email, verification: { status: "verified" } }],
  }));
  const app = express();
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
      method, headers: { Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (cookie) cookies[actor] = cookie.split(";")[0];
    return response;
  };
  const prefixes = ["/api/admin/assisted-quotes", "/api/admin/quotes/assisted"];
  const lead = () => ({ startKey: randomUUID(), customerName: "Synthetic new lead", customerPhone: "5599999999" });
  const count = async () => Number((await setup.execute(sql`SELECT count(*)::int AS n FROM quotes`)).rows[0].n);
  try {
    await t.test("reproduces the reported nextval failure outside an authorized request", async () => {
      await assert.rejects(db.execute(sql`SELECT nextval('quote_number_seq')`), error => {
        assert.equal(safeErrorMetadata(error).code, "25006"); return true;
      });
    });
    await t.test("selected clients hydrate from eligible identities and new leads do not create accounts", async () => {
      const before = await setup.select().from(users);
      for (const prefix of prefixes) {
        const response = await call(`${prefix}/drafts`, "POST", { customerId: identities.client.id, startKey: randomUUID() });
        assert.equal(response.status, 201, await response.clone().text());
        const { quote } = await response.json();
        assert.match(quote.quoteNumber, /^RK-\d{6,}$/);
        assert.equal(quote.userId, identities.client.id);
        assert.equal(quote.leadCustomerId, identities.client.id);
        assert.equal(quote.actingEmployeeId, identities.sales.id);
        assert.equal(quote.createdByAdminId, identities.sales.id);
        assert.equal(quote.contactName, identities.client.fullName);
        assert.equal(quote.contactPhone, identities.client.phone);
        assert.equal((await call(`${prefix}/drafts/${quote.id}`, "PATCH", { contactName: "Quote contact only" })).status, 200);
        assert.equal((await call(`${prefix}/drafts/${quote.id}/resume`, "POST", {})).status, 200);
        const created = await call(`${prefix}/drafts`, "POST", lead());
        assert.equal(created.status, 201, await created.clone().text());
        assert.equal((await created.json()).quote.userId, null);
      }
      assert.deepEqual(await setup.select().from(users), before, "No user profile edits or new accounts");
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
      const next = await call(`${prefixes[0]}/drafts`, "POST", { ...input, startKey: randomUUID(), customerName: "Acknowledged separate start" });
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
      const broken = mock.method(storage, "createQuoteActivityLog", async () => { throw new Error("Failed query SELECT private@example.test params secret"); });
      const response = await call(`${prefixes[0]}/drafts`, "POST", input);
      broken.mock.restore();
      assert.equal(response.status, 503);
      const text = await response.text();
      assert.doesNotMatch(text, /SELECT|params|private@example|secret/);
      assert.ok(JSON.parse(text).supportReference);
      assert.equal(await count(), before);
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
  } finally {
    mock.restoreAll(); setQuotePersistenceReady(false);
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeQuoteDatabase(); await closeAccountDatabase(); await pool.end();
  }
});
