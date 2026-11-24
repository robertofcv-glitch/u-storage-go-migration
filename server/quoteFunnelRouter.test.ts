import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { sql } from "drizzle-orm";
import { db, pool } from "./db";
import { users, userRoles, adminPermissions, quotes, quoteFinanceEvents, assistedDraftClosures, platformRoles, platformRoleModules } from "@shared/schema";
import { registerQuoteFunnelRouter } from "./quoteFunnelRouter";
import { quoteAuditContext } from "./quoteAuditContext";
import { getQuoteFunnel } from "./services/quoteFunnel";

const snapshots: Record<string, unknown>[] = [];
pool.on("connect", client => {
  const query = client.query.bind(client) as any;
  (client as any).query = async (config: any, ...args: any[]) => {
    const text = typeof config === "string" ? config : config?.text;
    if (quoteAuditContext.getStore() && /\bfrom "quotes"(?:\s|$)/i.test(text || "")) {
      const settings = await query(`select current_setting('transaction_isolation') as isolation,
        current_setting('transaction_read_only') as read_only,
        current_setting('app.quote_actor', true) as actor`);
      snapshots.push(settings.rows[0]);
    }
    return query(config, ...args);
  };
});

test("real read snapshot keeps successful paid history, administrative placement and discarded drafts distinct", async () => {
  const [owner] = await db.insert(users).values({ email: "report-scope@example.test", userType: "admin" }).returning();
  const at = new Date(Date.now() - 60000);
  const base = { fromAddress: "Synthetic A", toAddress: "Synthetic B", homeSize: "studio",
    serviceMode: "general_move", followUpOwnerId: owner.id, createdAt: at, isPartial: false };
  await db.insert(quotes).values([
    { ...base, id: "report-paid", commercialStage: "confirmed", commercialConfirmedAt: at, priceProposalVersion: 3 },
    { ...base, id: "report-admin", commercialStage: "under_review", finalReview: { administrativeOutcome: {
      target: "confirmed", kind: "advanced_with_warnings", actorId: owner.id, recordedAt: at.toISOString() } } },
    { ...base, id: "report-draft", commercialStage: "draft", isPartial: true },
    { ...base, id: "report-discarded", commercialStage: "draft", isPartial: true },
  ]);
  await db.insert(assistedDraftClosures).values({ quoteId: "report-discarded", discardedBy: owner.id });
  await db.insert(quoteFinanceEvents).values({ quoteId: "report-paid", type: "payment.confirmed",
    reason: "full_verified_payment", createdAt: at });
  const before = await db.execute(sql`select (select count(*) from quote_finance_events)::int as finance,
    (select count(*) from quote_activity_log)::int as activity, (select count(*) from quote_audit_events)::int as audit`);
  const report = await getQuoteFunnel({ owner: owner.id });
  assert.equal(report.submitted, 2);
  assert.equal(report.draftsExcluded, 1, "discarded drafts are removed before cohort aggregation");
  assert.equal(report.stages.find(s => s.stage === "confirmed")!.current, 2);
  assert.equal(report.stages.find(s => s.stage === "confirmed")!.reached, 1);
  assert.equal(report.opportunities.find(q => q.id === "report-admin")!.administrativePlacement, true);
  assert.equal(report.salesResults!.closedOutcomes.confirmed, 2);
  assert.equal(report.salesResults!.completed, 0);
  const after = await db.execute(sql`select (select count(*) from quote_finance_events)::int as finance,
    (select count(*) from quote_activity_log)::int as activity, (select count(*) from quote_audit_events)::int as audit`);
  assert.deepEqual(after.rows, before.rows, "report reads create no financial or activity evidence");
});

test.after(async () => pool.end());
test("funnel API enforces real roles/modules, rejects filter bypasses, returns no private quote details", async () => {
  const [definition] = await db.insert(platformRoles).values({ slug: "reporting_analytics", name: "Reporting analytics" }).returning();
  await db.insert(platformRoleModules).values({ roleId: definition.id, moduleKey: "module:analytics" });
  const [admin, sales, customer, partner] = await db.insert(users).values(
    ["admin", "sales", "client", "mover"].map(name => ({ email: `funnel-${name}@example.test`, userType: name }))).returning();
  await db.insert(userRoles).values([
    { userId: admin.id, role: definition.slug }, { userId: sales.id, role: "ventas" },
    { userId: customer.id, role: "client" }, { userId: partner.id, role: "mover" },
  ]);
  await db.insert(adminPermissions).values([{ userId: admin.id, isSuperAdmin: true }, { userId: sales.id, canManageQuotes: true }]);
  await db.insert(quotes).values({ id: "funnel-snapshot", quoteNumber: "SYNTHETIC-FUNNEL-001",
    userId: customer.id, fromAddress: "Synthetic A", toAddress: "Synthetic B",
    homeSize: "studio", serviceMode: "general_move", commercialStage: "submitted_new" });
  const app = express();
  // Only the disposable HTTP test harness supplies synthetic authenticated IDs.
  app.use((req, _res, next) => {
    const actorId = req.get("x-fixture-user") || null;
    (req as any).clerkLocalUserId = actorId;
    quoteAuditContext.run({ actorId }, next);
  });
  app.use("/api", registerQuoteFunnelRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as any).port}/api/admin/analytics/quote-funnel`;
  const request = (user?: string, query = "") => fetch(url + query, { headers: user ? { "x-fixture-user": user } : {} });
  try {
    assert.equal((await request()).status, 401);
    for (const user of [sales.id, customer.id, partner.id]) assert.equal((await request(user)).status, 403);
    assert.equal((await request(admin.id, "?attribution=invalid")).status, 400);
    assert.equal((await request(admin.id, "?from=2026-02-30")).status, 400);
    assert.equal((await request(admin.id, "?from=2026-10-03&to=2026-10-01")).status, 400);
    assert.equal((await request(admin.id, "?owner=a&owner=b")).status, 400);
    const ok = await request(admin.id);
    assert.equal(ok.status, 200); assert.equal(ok.headers.get("cache-control"), "no-store");
    const body = await ok.json();
    assert.ok(Array.isArray(body.stages)); assert.ok(Array.isArray(body.disclosures));
    for (const key of ["contactEmail", "evidenceReference", "hostedUrl", "fromAddress", "adminNotes"])
      assert.equal(JSON.stringify(body).includes(`"${key}"`), false);
    assert.deepEqual(snapshots, [{ isolation: "repeatable read", read_only: "on", actor: admin.id }],
      "the authenticated handler must preserve its audit identity and read-only snapshot");
    snapshots.length = 0;
    // Internal readers share this service without changing the HTTP access rules.
    await Promise.all(["synthetic-reader-a", "synthetic-reader-b"].map(actorId =>
      quoteAuditContext.run({ actorId }, () => getQuoteFunnel())));
    assert.deepEqual(snapshots.map(row => row.actor).sort(), ["synthetic-reader-a", "synthetic-reader-b"]);
    for (const row of snapshots) {
      assert.equal(row.isolation, "repeatable read");
      assert.equal(row.read_only, "on");
    }
    const reused = await db.execute(sql`select current_setting('app.quote_actor', true) as actor`);
    assert.ok(![admin.id, "synthetic-reader-a", "synthetic-reader-b"].includes(String(reused.rows[0].actor)),
      "transaction audit identity must not leak to the next pooled request");
    await db.execute(sql`alter table quote_audit_events rename to synthetic_unavailable_funnel_audits`);
    try {
      assert.equal((await request(admin.id)).status, 503, "unavailable evidence must not become an empty report");
    } finally {
      await db.execute(sql`alter table synthetic_unavailable_funnel_audits rename to quote_audit_events`);
    }
    assert.equal((await request(admin.id)).status, 200, "a failed read rolls back and the reader remains usable");
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
