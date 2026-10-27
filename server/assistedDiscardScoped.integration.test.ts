import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import express from "express";
import { clerkClient } from "@clerk/express";
import { eq, sql } from "drizzle-orm";
import { db, pool, getAccountDatabase, closeAccountDatabase, closeQuoteDatabase } from "./db";
import { users, userRoles, authIdentities, adminPermissions, quotes, quoteActivityLog, assistedDraftClosures } from "@shared/schema";
import { registerRoutes } from "./routes";
import { ASSISTED_DISCARD_APPROVAL, hasQuoteWriteScope, isAssistedDiscardRoute, setQuotePersistenceReady } from "./quotePersistenceContext";
import { assertOutboundAllowed } from "./migrationSafety";
import { inspectAssistedDiscardReadiness } from "./services/assistedDiscardReadiness";

test("owned discard has independent approval and a request-only writer under existing-platform read-only restrictions", { timeout: 120_000 }, async t => {
  process.env.NODE_ENV = "production";
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.MIGRATION_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_scoped_discard_session";
  delete process.env.ASSISTED_DISCARD_APPROVAL;
  delete process.env.QUOTE_SAVING_REPAIR_APPROVAL;
  pool.options.options = "-c default_transaction_read_only=on";
  const setup = getAccountDatabase();
  const actors: Record<string, typeof users.$inferSelect> = {};
  for (const subject of ["sales", "other", "root", "manager", "denied", "client"]) {
    const [user] = await setup.insert(users).values({
      fullName: `Synthetic ${subject}`, email: `${subject}@u-storagelogistics.com`,
      userType: subject === "client" ? "client" : "admin",
    }).returning();
    actors[subject] = user;
    await setup.insert(authIdentities).values({ subject, userId: user.id, initialVerifiedEmail: user.email! });
    await setup.insert(userRoles).values({ userId: user.id, role: subject === "client" ? "client" : "admin" });
    if (["sales", "other", "manager"].includes(subject)) await setup.insert(userRoles).values({ userId: user.id, role: "commercial" });
    await setup.insert(adminPermissions).values({
      userId: user.id, canManageQuotes: subject === "manager",
      canManageUsers: false, canManageMovers: false, isSuperAdmin: subject === "root",
    });
  }
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, passwordEnabled: true, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: actors[subject]?.email, verification: { status: "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  const detached: Promise<void>[] = [];
  app.use((req, res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }),
      { [Symbol.for("@clerk/express.auth")]: true });
    if (isAssistedDiscardRoute(req.method, req.path)) res.once("finish", () => {
      detached.push(new Promise<void>((resolve, reject) => setImmediate(async () => {
        try {
          assert.equal(hasQuoteWriteScope(), false);
          await assert.rejects(db.execute(sql`UPDATE users SET full_name=full_name`), (e: any) => (e.cause?.code || e.code) === "25006");
          resolve();
        } catch (error) { reject(error); }
      })));
    });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const prefixes = ["/api/admin/assisted-quotes/drafts", "/api/admin/quotes/assisted/drafts"];
  const call = (path: string, method = "GET", actor = "sales", body?: unknown) =>
    fetch(`http://127.0.0.1:${address.port}${path}`, {
      method, headers: { Cookie: `fixture_provider=${actor}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const create = async () => {
    const [quote] = await setup.insert(quotes).values({
      quoteOrigin: "assisted", createdByAdminId: actors.sales.id, actingEmployeeId: actors.sales.id,
      followUpOwnerId: actors.other.id, isPartial: true, commercialStage: "draft",
      fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio",
      serviceMode: "general_point_to_point",
    }).returning();
    return quote;
  };
  try {
    const draft = await create();
    await t.test("superadmin sees all drafts; ordinary users see only immutable own drafts, including direct links", async () => {
      const [otherDraft] = await setup.insert(quotes).values({
        quoteOrigin: "assisted", createdByAdminId: actors.other.id, actingEmployeeId: actors.other.id,
        followUpOwnerId: actors.sales.id, isPartial: true, commercialStage: "draft",
        fromAddress: "Synthetic other origin", toAddress: "Synthetic other destination", homeSize: "studio",
        serviceMode: "general_point_to_point",
      }).returning();
      const [unknownCreator] = await setup.insert(quotes).values({
        quoteOrigin: "assisted", isPartial: true, commercialStage: "draft", followUpOwnerId: actors.sales.id,
        fromAddress: "Synthetic unknown origin", toAddress: "Synthetic unknown destination", homeSize: "studio",
        serviceMode: "general_point_to_point",
      }).returning();
      const [manualDraft] = await setup.insert(quotes).values({
        quoteOrigin: "manual_admin", createdByAdminId: actors.sales.id, isPartial: true,
        fromAddress: "Synthetic manual origin", toAddress: "Synthetic manual destination", homeSize: "studio",
        serviceMode: "general_point_to_point",
      }).returning();
      for (const prefix of prefixes) {
        for (const [subject, expectedIds] of [
          ["root", [draft.id, otherDraft.id, unknownCreator.id]],
          ["sales", [draft.id]], ["other", [otherDraft.id]], ["manager", []],
        ] as const) {
          const result = await call(prefix, "GET", subject);
          assert.equal(result.status, 200, await result.clone().text());
          const payload = await result.json();
          assert.deepEqual(payload.drafts.map((q: any) => q.id).sort(), [...expectedIds].sort(), subject);
          assert.equal(payload.scope, subject === "root" ? "all" : "own");
          assert.ok(payload.drafts.every((q: any) => q.discard.allowed));
          const general = await (await call("/api/admin/quotes", "GET", subject)).json();
          assert.deepEqual(general.quotes.filter((q: any) => q.quoteOrigin === "assisted" && q.isPartial)
            .map((q: any) => q.id).sort(), [...expectedIds].sort());
          assert.equal(general.quotes.some((q: any) => q.id === manualDraft.id), subject === "root" || subject === "sales",
            "the general list must not expose a different creator's non-assisted draft");
        }
        for (const subject of ["other", "manager"]) {
          for (const [suffix, method] of [["", "GET"], ["", "PATCH"], ["/resume", "POST"],
            ["/finalize", "POST"], ["/follow-ups", "POST"], ["/follow-up-owner", "PATCH"]]) {
            const response = await call(`${prefix}/${draft.id}${suffix}`, method, subject, method === "GET" ? undefined : {});
            assert.equal(response.status, 403, `${method} ${prefix}${suffix}/${subject}: ${await response.clone().text()}`);
            assert.equal((await response.json()).code, "ASSISTED_DRAFT_FORBIDDEN");
          }
        }
        assert.equal((await call(`${prefix}/${unknownCreator.id}`, "GET", "sales")).status, 403);
        assert.equal((await call(`${prefix}/${draft.id}`, "GET", "sales")).status, 200);
        assert.equal((await call(`${prefix}/${otherDraft.id}`, "GET", "root")).status, 200);
        assert.equal((await call(`${prefix}/${unknownCreator.id}`, "GET", "root")).status, 200);
      }
      assert.equal((await call(`/api/admin/quotes/${draft.id}`, "GET", "manager")).status, 403);
      assert.equal((await call(`/api/admin/quotes/${manualDraft.id}`, "GET", "manager")).status, 403);
    });
    await t.test("read-only inspection lists real fixture blockers without installing anything", async () => {
      const before = await inspectAssistedDiscardReadiness();
      assert.equal(before.writable, false);
      assert.ok(before.blockers.includes("missing_or_disabled_guard:quotes.assisted_original_creator_guard"));
      await setup.execute(sql.raw(await readFile("migrations/0022_assisted_draft_closure.sql", "utf8")));
      await setup.execute(sql.raw(await readFile("migrations/0026_assisted_discard_creator.sql", "utf8")));
      const after = await inspectAssistedDiscardReadiness();
      assert.equal(after.schemaReady, true, JSON.stringify(after.blockers));
      assert.equal(after.writable, false);
    });
    await t.test("quote saving approval cannot approve discard; permission failures stay distinct", async () => {
      process.env.QUOTE_SAVING_REPAIR_APPROVAL = "synthetic-quote-approval";
      setQuotePersistenceReady(true);
      for (const prefix of prefixes) {
        const list = await (await call(prefix)).json();
        assert.equal(list.discard.available, false);
        assert.equal(list.discard.reason, "approval_required");
        assert.equal(list.drafts.find((q: any) => q.id === draft.id).discard.allowed, true);
        assert.equal((await call(`${prefix}/${draft.id}/discard`, "POST", "sales", { confirm: true })).status, 503);
        for (const actor of ["other", "manager", "denied", "client"]) {
          assert.equal((await call(`${prefix}/${draft.id}/discard`, "POST", actor, { confirm: true })).status, 403);
        }
      }
      setQuotePersistenceReady(false);
      delete process.env.QUOTE_SAVING_REPAIR_APPROVAL;
    });
    await t.test("independent approved writer still fails closed on disabled guards", async () => {
      process.env.ASSISTED_DISCARD_APPROVAL = ASSISTED_DISCARD_APPROVAL;
      await setup.execute(sql`ALTER TABLE inventory_items DISABLE TRIGGER assisted_closed_child_guard`);
      for (const prefix of prefixes) {
        assert.equal((await (await call(prefix)).json()).discard.reason, "schema_unavailable");
        const result = await call(`${prefix}/${draft.id}/discard`, "POST", "sales", { confirm: true });
        assert.equal(result.status, 503, await result.clone().text());
        assert.equal((await result.json()).code, "ASSISTED_DISCARD_UNAVAILABLE");
      }
      assert.equal((await setup.select().from(assistedDraftClosures)).length, 0);
      await setup.execute(sql`ALTER TABLE inventory_items ENABLE TRIGGER assisted_closed_child_guard`);
    });
    await t.test("both aliases serialize closure, record the real creator once and reject unauthorized retries", async () => {
      const list = await (await call(prefixes[0])).json();
      assert.equal(list.discard.available, true, "general connection stays read-only while dedicated writer is ready");
      assert.equal(list.discard.diagnostics, undefined, "ordinary Sales cannot read infrastructure diagnostics");
      const direct = await inspectAssistedDiscardReadiness(setup);
      for (const prefix of prefixes) {
        const response = await call(prefix, "GET", "root");
        assert.equal(response.headers.get("cache-control"), "no-store");
        const rootList = await response.json();
        assert.deepEqual(rootList.discard.diagnostics, {
          targetFingerprint: direct.targetFingerprint, schemaReady: true,
          writable: true, operationApproved: true, blockers: [],
        }, "schema and writability use the writer target, not the read-only general pool");
        assert.ok(Number.isFinite(Date.parse(rootList.discard.checkedAt)));
      }
      const before = (await setup.select().from(quotes).where(eq(quotes.id, draft.id)))[0];
      const results = await Promise.all(Array.from({ length: 6 }, (_, i) =>
        call(`${prefixes[i % 2]}/${draft.id}/discard`, "POST", "sales", { confirm: true })));
      for (const result of results) assert.equal(result.status, 200, await result.clone().text());
      const closures = await Promise.all(results.map(r => r.json()));
      assert.ok(closures.every(r => r.closure.discardedAt === closures[0].closure.discardedAt));
      assert.equal(closures[0].closure.discardedBy, actors.sales.id);
      assert.deepEqual((await setup.select().from(quotes).where(eq(quotes.id, draft.id)))[0], before);
      const events = await setup.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, draft.id));
      assert.equal(events.filter(e => e.actionType === "assisted_draft_discarded").length, 1);
      for (const prefix of prefixes) {
        assert.ok(!(await (await call(prefix)).json()).drafts.some((q: any) => q.id === draft.id));
        assert.equal((await call(`${prefix}/${draft.id}/discard`, "POST", "other", { confirm: true })).status, 403);
        assert.equal((await call(`${prefix}/${draft.id}/discard`, "POST", "root", { confirm: true })).status, 200);
        const another = await create();
        const result = await call(`${prefix}/${another.id}/discard`, "POST", "root", { confirm: true });
        assert.equal(result.status, 200, await result.clone().text());
        assert.equal((await result.json()).closure.discardedBy, actors.root.id);
      }
    });
    await t.test("scope expires and unrelated mutations, payments and outbound remain blocked", async () => {
      await Promise.all(detached);
      assert.equal(hasQuoteWriteScope(), false);
      assert.equal((await db.execute(sql`SELECT current_setting('transaction_read_only') AS mode`)).rows[0].mode, "on");
      await assert.rejects(db.execute(sql`UPDATE quotes SET admin_notes='forbidden'`), (e: any) => (e.cause?.code || e.code) === "25006");
      // Discard approval does not also approve assisted creation or public saving.
      assert.equal((await call(prefixes[0], "POST", "sales", {})).status, 503);
      for (const provider of ["Email", "Payments", "CRM", "WhatsApp"]) assert.throws(() => assertOutboundAllowed(provider));
      for (const path of ["/api/admin/quotes", "/api/admin/assisted-quotes/drafts/x/finalize",
        "/api/admin/assisted-quotes/drafts/x/discard/extra", "/api/internal/workers/run"])
        assert.equal(isAssistedDiscardRoute("POST", path), false);
      assert.equal(isAssistedDiscardRoute("GET", `${prefixes[0]}/x/discard`), false);
      assert.equal(process.env.MIGRATION_MODE, "true");
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await Promise.all(detached);
    await closeQuoteDatabase(); await closeAccountDatabase(); await pool.end();
  }
});
