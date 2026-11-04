import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase, closeQuoteDatabase } from "./db";
import { users, userRoles, adminPermissions, quotes, quoteBusinessActions, quoteActivityLog, quoteAuditEvents, quoteStatusHistory } from "@shared/schema";
import { registerServiceOperationsRouter } from "./serviceOperationsRouter";
import { installPrivateConsole, requestLogging } from "./privateLogging";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";

test("routed review entry repairs the missing-relation 500 with reviewed guards on a core-only schema", { timeout: 90_000 }, async () => {
  assertIsolatedTestTarget(process.env);
  const install = async (file: string) => db.execute(sql.raw(await readFile(`migrations/${file}`, "utf8")));
  await install("0017_quote_commercial_foundation.sql");
  await install("0063_commercial_outcomes.sql");
  await install("0064_unresolved_quote_intake.sql");
  const actor = async () => {
    const [user] = await db.insert(users).values({ isActive: true }).returning();
    await db.insert(userRoles).values({ userId: user.id, role: "admin", isActive: true });
    await db.insert(adminPermissions).values({ userId: user.id, isSuperAdmin: true, canManageQuotes: true });
    return user;
  };
  const admin = await actor();
  const other = await actor();
  const create = async (owner: string | null, legacy = false) => (await db.insert(quotes).values({
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio",
    serviceMode: "general_point_to_point", workflowMode: "dispatch",
    isPartial: false, followUpOwnerId: owner,
    // The INSERT guard initializes real submissions. Historical absence is
    // represented below before optional storage is removed.
    commercialStage: legacy ? null : "submitted_new",
  }).returning())[0];
  const entries = await Promise.all([create(null), create(admin.id), create(other.id), create(null, true)]);
  await db.execute(sql`ALTER TABLE quotes DISABLE TRIGGER guard_quote_commercial`);
  try {
    await db.update(quotes).set({ commercialStage: null }).where(eq(quotes.id, entries[3].id));
  } finally { await db.execute(sql`ALTER TABLE quotes ENABLE TRIGGER guard_quote_commercial`); }
  entries[3] = (await db.query.quotes.findFirst({ where: eq(quotes.id, entries[3].id) }))!;
  // Actually absent optional storage, not simply empty tables or mocked reads.
  await db.execute(sql.raw(`DROP TABLE quote_final_offer_states, quote_payment_receipts,
    quote_additional_charge_receipts, quote_finance_events, quote_service_completions,
    quote_cancellations CASCADE`));
  const logs: string[] = [];
  const restore = installPrivateConsole(line => logs.push(line));
  const app = express();
  app.use(express.json(), requestLogging);
  app.use((req: any, _res, next) => { req.clerkLocalUserId = admin.id; req.session = {}; next(); });
  app.use("/api", registerServiceOperationsRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/admin/quotes`;
  const body = (quote: typeof quotes.$inferSelect) => ({
    command: "claim_review", reason: "claim_to_review", expectedVersion: quote.commercialVersion,
    key: `deliberate-retry-${quote.id}`,
  });
  const post = (quote: typeof quotes.$inferSelect) => fetch(`${base}/${quote.id}/commercial`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body(quote)),
  });
  try {
    const auditBeforeFailure = await db.select().from(quoteAuditEvents);
    const historyBeforeFailure = await db.select().from(quoteStatusHistory);
    const failed = await post(entries[0]);
    assert.equal(failed.status, 500);
    const failure = await failed.json();
    assert.equal(failure.code, "SERVICE_OPERATION_FAILED");
    assert.match(failure.supportReference, /^[0-9a-f-]{36}$/);
    assert.ok(!JSON.stringify(failure).includes("quote_payment_receipts"));
    const diagnostic = logs.map(line => JSON.parse(line)).find(line => line.supportReference === failure.supportReference);
    assert.equal(diagnostic.code, "42P01", "same failure class as the correlated published request");
    assert.equal(diagnostic.failureClass, "technical");
    const request = logs.map(line => JSON.parse(line)).find(line =>
      line.event === "http.request" && line.requestId === diagnostic.requestId && line.status === 500);
    assert.equal(request.route, "/api/admin/quotes/:quoteId/commercial");
    const unchanged = (await db.query.quotes.findFirst({ where: eq(quotes.id, entries[0].id) }))!;
    assert.equal(unchanged.commercialStage, "submitted_new");
    assert.equal(unchanged.followUpOwnerId, null);
    assert.equal(unchanged.commercialVersion, entries[0].commercialVersion);
    assert.equal((await db.select().from(quoteBusinessActions)).length, 0);
    assert.deepEqual(await db.select().from(quoteAuditEvents), auditBeforeFailure);
    assert.deepEqual(await db.select().from(quoteStatusHistory), historyBeforeFailure);
    const activityBeforeRepair = await db.select().from(quoteActivityLog);
    const auditBeforeRepair = await db.select().from(quoteAuditEvents);
    // This is the actual persistence repair, not error-message recovery.
    // Rehearsal only; live installation requires separate target approval.
    await install("0072_review_entry_ownership.sql");
    await install("0072_review_entry_ownership.sql");
    assert.deepEqual(await db.select().from(quoteActivityLog), activityBeforeRepair);
    assert.deepEqual(await db.select().from(quoteAuditEvents), auditBeforeRepair);
    // Reproduce the published connection policy, not just the writable fixture.
    const generalClients = await Promise.all(Array.from({ length: pool.totalCount }, () => pool.connect()));
    await Promise.all(generalClients.map(client => client.query("SET default_transaction_read_only=on")));
    generalClients.forEach(client => client.release());
    const protectNewGeneralClient = (client: any) => { void client.query("SET default_transaction_read_only=on"); };
    pool.on("connect", protectNewGeneralClient);
    await assert.rejects(
      db.update(quotes).set({ updatedAt: new Date() }).where(eq(quotes.id, entries[0].id)),
      (error: any) => (error.cause?.code || error.code) === "25006",
      "ordinary writes must stay read-only while review claims use their bounded writer",
    );
    for (const quote of entries) {
      const saved = await post(quote);
      assert.equal(saved.status, 200, await saved.clone().text());
      const result = await saved.json();
      assert.equal(result.commercialStage, "under_review");
      assert.equal(result.followUpOwnerId, admin.id);
      const reload = await fetch(`${base}/${quote.id}/commercial`);
      assert.equal(reload.status, 200);
      const current = await reload.json();
      assert.equal(current.stage, "under_review");
      assert.equal(current.owner.id, admin.id);
      assert.equal(current.version, result.commercialVersion);
      const replay = await post(quote);
      assert.equal(replay.status, 200);
      assert.deepEqual(await replay.json(), result, "deliberate retry retains the exact operation identity");
      const claims = (await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, quote.id)))
        .filter(row => row.actionType === "claim_to_review");
      assert.equal(claims.length, 1);
      assert.equal((claims[0].metadata as any).previousOwnerId, quote.followUpOwnerId);
    }
    assert.equal((await pool.query("SHOW default_transaction_read_only")).rows[0].default_transaction_read_only, "on");
    pool.removeListener("connect", protectNewGeneralClient);
    const restoredClients = await Promise.all(Array.from({ length: pool.totalCount }, () => pool.connect()));
    await Promise.all(restoredClients.map(client => client.query("SET default_transaction_read_only=off")));
    restoredClients.forEach(client => client.release());
    // Optional-schema independence does not turn review entry into send,
    // payment or service-completion authority.
    for (const target of ["sent", "confirmed", "completed"]) {
      const response = await fetch(`${base}/${entries[0].id}/commercial`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: "transition", toStage: target, reason: "unsupported shortcut",
          key: `unsupported-${target}`, expectedVersion: (await db.query.quotes.findFirst({ where: eq(quotes.id, entries[0].id) }))!.commercialVersion }),
      });
      assert.notEqual(response.status, 200);
      assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, entries[0].id) }))!.commercialStage, "under_review");
    }
    const recordedActions = await db.select().from(quoteBusinessActions);
    await db.execute(sql.raw("ALTER TABLE quotes DISABLE TRIGGER guard_quote_commercial"));
    const unavailable = await post(entries[0]);
    assert.equal(unavailable.status, 503, "schema-only publication must not bypass missing version/audit protection");
    assert.equal((await unavailable.json()).code, "COMMERCIAL_REVIEW_SETUP_REQUIRED");
    assert.deepEqual(await db.select().from(quoteBusinessActions), recordedActions);
    assert.ok(!logs.join("\n").includes("Synthetic origin"));
    assert.ok(!logs.join("\n").includes("deliberate-retry-"));
  } finally {
    restore();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeAccountDatabase();
    await closeQuoteDatabase();
    await pool.end();
  }
});
