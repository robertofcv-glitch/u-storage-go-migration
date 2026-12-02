import test from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { db, pool } from "../db";
import { quotes, users, quoteActivityLog, quoteAuditEvents } from "@shared/schema";
import { getSalesAttribution } from "./quoteSalesAttribution";
import { commercialQuoteReadProjection } from "./quoteLifecycle";
import { partitionSalesQuotes, salesSummary, matchesSalesStage } from "@shared/quoteSalesWorkspace";
import { quoteAuditContext } from "../quoteAuditContext";

test("batched sales read preserves original employee credit without current roles and fails explicitly if history cannot be read", async () => {
  let requestSnapshot: Record<string, unknown> | undefined;
  // Observe the actual service transaction without changing its query results.
  pool.on("connect", client => {
    const query = client.query.bind(client) as any;
    (client as any).query = async (config: any, ...args: any[]) => {
      const text = typeof config === "string" ? config : config?.text;
      if (quoteAuditContext.getStore()?.actorId === "former-staff" &&
        /^\s*select\b/i.test(text || "") && /\bfrom "quotes"/.test(text || "")) {
        const settings = await query(`select current_setting('transaction_isolation') as isolation,
          current_setting('transaction_read_only') as read_only,
          current_setting('app.quote_actor', true) as actor`);
        requestSnapshot = settings.rows[0];
      }
      return query(config, ...args);
    };
  });
  try {
    await db.insert(users).values([{ id: "former-staff" }, { id: "current-owner" }, { id: "customer" }]);
    const base = { fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio", serviceMode: "ordinary" };
    await db.insert(quotes).values([
      { ...base, id: "assisted-submitted", quoteOrigin: "assisted", createdByAdminId: "former-staff", followUpOwnerId: "current-owner", commercialStage: "sent" },
      { ...base, id: "staff-submitted", userId: "customer", followUpOwnerId: "current-owner", commercialStage: "cancelled", commercialConfirmedAt: new Date() },
      { ...base, id: "public-submitted", userId: "former-staff", commercialStage: "submitted_new" },
      { ...base, id: "legacy", followUpOwnerId: "former-staff" },
      { ...base, id: "draft", quoteOrigin: "assisted", createdByAdminId: "former-staff", isPartial: true, commercialStage: "draft" },
      { ...base, id: "started-lost", quoteOrigin: "assisted", createdByAdminId: "former-staff", isPartial: true, commercialStage: "lost" },
      { ...base, id: "audit-submission", createdByAdminId: "former-staff", commercialStage: "under_review" },
      { ...base, id: "stale-partial", quoteOrigin: "assisted", createdByAdminId: "former-staff", commercialStage: "submitted_new", isPartial: true },
    ]);
    await db.insert(quoteActivityLog).values([
      { quoteId: "staff-submitted", actorId: "former-staff", actorType: "admin", actionType: "quote_submitted", description: "Synthetic submission", createdAt: new Date("2026-10-01") },
      { quoteId: "staff-submitted", actorId: "current-owner", actorType: "admin", actionType: "quote_submitted", description: "Synthetic retry", createdAt: new Date("2026-10-02") },
      { quoteId: "public-submitted", actorId: "former-staff", actorType: "client", actionType: "quote_submitted", description: "Synthetic customer", createdAt: new Date("2026-10-01") },
    ]);
    await db.insert(quoteAuditEvents).values({
      quoteId: "audit-submission", actorId: "former-staff", actorType: "user", eventType: "quotes.insert",
      changes: { commercial_stage: { after: "submitted_new" } },
    });
    const result = await getSalesAttribution("former-staff");
    const requestResult = await quoteAuditContext.run({ actorId: "former-staff" },
      () => getSalesAttribution("former-staff"));
    assert.deepEqual(requestResult, result,
      "request audit initialization must not prevent the read-only attribution snapshot");
    assert.deepEqual(requestSnapshot, { isolation: "repeatable read", read_only: "on", actor: "former-staff" },
      "attribution uses a real read-only repeatable snapshot with the request's audit identity");
    const reusedConnection = await db.execute(sql`select current_setting('app.quote_actor', true) as actor`);
    assert.notEqual(reusedConnection.rows[0].actor, "former-staff",
      "request actor context must not leak into a later pooled request");
    assert.deepEqual(new Set(result.mine), new Set(["assisted-submitted", "staff-submitted", "audit-submission", "stale-partial"]));
    assert.deepEqual(result.unknown, ["legacy"]);
    const stored = await db.select().from(quotes);
    const projected = await Promise.all(stored.map(async q => ({ ...q, ...await commercialQuoteReadProjection(q) })));
    const submitted = partitionSalesQuotes(projected).submitted;
    const personal = submitted.filter(q => result.mine.includes(q.id));
    assert.equal(salesSummary(personal).total, 4, "personal total includes the same stale-partial submission as the list");
    const activeDrilldown = personal.filter(q => matchesSalesStage(q, "active"));
    assert.equal(activeDrilldown.length, salesSummary(personal).active);
    assert.ok(activeDrilldown.some(q => q.id === "stale-partial"), "the submitted-stage drilldown does not lose immutable assisted credit");
    assert.deepEqual((await getSalesAttribution("current-owner")).mine, []);
    const count = await db.execute(sql`select count(*)::int as n from quote_activity_log`);
    assert.equal(count.rows[0].n, 3, "read projection never backfills attribution history");
    await db.execute(sql`alter table quote_audit_events rename to synthetic_unavailable_audits`);
    await assert.rejects(quoteAuditContext.run({ actorId: "former-staff" },
      () => getSalesAttribution("former-staff")),
    "unavailable evidence must never turn into empty personal totals");
    await db.execute(sql`alter table synthetic_unavailable_audits rename to quote_audit_events`);
  } finally { await pool.end(); }
});
