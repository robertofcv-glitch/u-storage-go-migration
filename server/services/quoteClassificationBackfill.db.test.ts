import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sql, inArray } from "drizzle-orm";
import { db, pool } from "../db";
import { quotes, users, userRoles, adminPermissions, quoteActivityLog, quoteAuditEvents } from "@shared/schema";
import { commercialCompatibilityMigrations } from "../../scripts/commercial-compatibility-plan";
import { prepareClassificationBackfill, renderClassificationBackfill, classificationBackfillDigest,
  type ClassificationBackfillPlan } from "./quoteClassificationBackfill";
import { projectSalesAttribution } from "./quoteSalesAttribution";

test("owner-reviewed backfill persists only eligible history atomically without new submission credit", { timeout: 90000 }, async () => {
  const preview = (actor: string, ids: string[]) => db.transaction(tx => prepareClassificationBackfill(tx, actor, ids),
    { isolationLevel: "repeatable read", accessMode: "read only" });
  const approved = (plan: ClassificationBackfillPlan) =>
    renderClassificationBackfill(plan).replace("'NOT_APPROVED'", `'${classificationBackfillDigest(plan)}'`);
  const stages = async () => (await pool.query("SELECT id,commercial_stage FROM quotes ORDER BY id")).rows;
  try {
    const [actor] = await db.insert(users).values({ fullName: "Synthetic owner", isActive: true }).returning();
    const [denied] = await db.insert(users).values({ fullName: "Synthetic denied", isActive: true }).returning();
    await db.insert(userRoles).values({ userId: actor.id, role: "super_admin", isActive: true });
    await db.insert(adminPermissions).values({ userId: actor.id, isSuperAdmin: true, canManageQuotes: true });
    for (const [id, stage, partial] of [
      ["a", null, false], ["b", "unknown", false], ["c", null, false],
      ["draft", null, true], ["explicit", "under_review", false],
      ["sent", null, false], ["linked", null, false], ["stale", null, false],
    ] as const) await db.insert(quotes).values({ id, commercialStage: stage, isPartial: partial,
      workflowStatus: "completed", serviceMode: "general_move", homeSize: "studio",
      fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
      quoteOrigin: "manual_admin", createdByAdminId: actor.id, actingEmployeeId: actor.id,
      priceProposalVersion: 1, priceProposalAmount: "100", priceProposalCurrency: "MXN" });
    await db.execute(sql`UPDATE quotes SET created_at='2020-01-02 12:34:56.123456',
      updated_at='2020-01-03 12:34:56.654321'`);
    await db.execute(sql`INSERT INTO quote_offer_revisions(id,quote_id,version,amount,currency,sent_by)
      VALUES ('offer-sent','sent',1,100,'MXN',${actor.id}), ('offer-b','b',1,100,'MXN',${actor.id})`);
    await db.execute(sql`INSERT INTO quote_customer_decisions(quote_id,offer_revision_id,decision,actor_id)
      VALUES ('sent','offer-sent','offer_sent',${actor.id})`);
    await db.execute(sql`INSERT INTO operational_services(quote_id,stage,snapshot) VALUES ('linked','scheduled','{}')`);
    await assert.rejects(preview(actor.id, ["a"]), /guards.*not ready/);
    await db.transaction(async tx => {
      for (const file of commercialCompatibilityMigrations)
        await tx.execute(sql.raw(await readFile(`migrations/${file}`, "utf8")));
    });
    await assert.rejects(preview(denied.id, ["a"]), /superadmin/);
    await assert.rejects(preview(actor.id, ["a", "missing"]), /no longer exist/);
    await assert.rejects(preview(actor.id, ["a", "a"]), /Duplicate/);
    const before = await stages();
    const initial = await preview(actor.id, ["a", "b", "draft", "explicit", "sent", "linked"]);
    assert.deepEqual(initial.plan?.rows.map(row => row.id), ["a", "b"]);
    assert.deepEqual(initial.excluded.map(row => row.id).sort(), ["draft", "explicit", "linked", "sent"]);
    assert.deepEqual(await stages(), before, "Dry run does not persist initialization or audit");
    assert.equal((await db.select().from(quoteActivityLog)).length, 0);
    await assert.rejects(db.execute(sql.raw(renderClassificationBackfill(initial.plan!))), /Failed query/);
    assert.deepEqual(await stages(), before, "Unapproved SQL is locked");
    const wrongTarget = { ...initial.plan!, target: "0".repeat(32) };
    await assert.rejects(db.execute(sql.raw(approved(wrongTarget))));
    const expired = { ...initial.plan!, preparedAt: "2020-01-01T00:00:00.000Z" };
    await assert.rejects(db.execute(sql.raw(approved(expired))));
    const changedGuards = { ...initial.plan!, guardFingerprint: "0".repeat(32) };
    await assert.rejects(db.execute(sql.raw(approved(changedGuards))));
    await db.execute(sql`UPDATE admin_permissions SET is_super_admin=false WHERE user_id=${actor.id}`);
    await db.execute(sql`UPDATE user_roles SET is_active=false WHERE user_id=${actor.id} AND role='super_admin'`);
    await assert.rejects(db.execute(sql.raw(approved(initial.plan!))), "Authority must be rechecked on execution");
    await db.execute(sql`UPDATE user_roles SET is_active=true WHERE user_id=${actor.id} AND role='super_admin'`);
    // The current canonical assignment, not the now-false historical flag,
    // authorizes the reviewed execution below.
    // Late obligations on the SECOND row roll back the first row's stage AND
    // its audit/activity. No trigger or payment history is disabled/deleted.
    await db.execute(sql`INSERT INTO quote_payment_receipts(quote_id,offer_revision_id,key,fingerprint,amount,currency,
      reference,evidence_reference,effective_at,transaction_fee,fee_evidence,actor_id)
      VALUES ('b','offer-b','pending','synthetic',30,'MXN','synthetic-ref','synthetic-proof',now(),0,'',${actor.id})`);
    await assert.rejects(db.execute(sql.raw(approved(initial.plan!))));
    assert.deepEqual(await stages(), before);
    assert.equal((await db.select().from(quoteActivityLog)).length, 0, "Failed batch rolls activity back");
    assert.equal((await db.select().from(quoteAuditEvents).where(inArray(quoteAuditEvents.quoteId, ["a"]))).length, 0);
    const funded = await preview(actor.id, ["b"]);
    assert.equal(funded.plan, null);
    assert.equal(funded.excluded[0].reason, "existing_obligations");
    const stale = await preview(actor.id, ["stale"]);
    await db.execute(sql`UPDATE quotes SET client_notes='Changed after review' WHERE id='stale'`);
    await assert.rejects(db.execute(sql.raw(approved(stale.plan!))));
    const ready = await preview(actor.id, ["a", "c"]);
    const retained = async () => (await pool.query(`SELECT id,to_jsonb(q)-ARRAY['commercial_stage','commercial_version'] AS row
      FROM quotes q ORDER BY id`)).rows;
    const protectedBefore = await retained();
    await db.execute(sql.raw(approved(ready.plan!)));
    assert.deepEqual(await retained(), protectedBefore, "Full precision dates, actors, workflow and other fields are unchanged");
    const records = await db.select().from(quotes);
    assert.equal(records.find(q => q.id === "a")?.commercialStage, "submitted_new");
    assert.equal(records.find(q => q.id === "c")?.commercialStage, "submitted_new");
    const activity = await db.select().from(quoteActivityLog);
    assert.equal(activity.length, 2);
    assert.ok(activity.every(row => row.actionType === "commercial.classification_initialized"));
    const audits = await db.select().from(quoteAuditEvents);
    assert.equal(projectSalesAttribution(records, activity, actor.id, audits).mine.length, 0,
      "Even the original creator earns no new submission credit from a backfill");
    const auditCount = audits.length;
    await db.execute(sql.raw(approved(ready.plan!)));
    assert.equal((await db.select().from(quoteActivityLog)).length, 2);
    assert.equal((await db.select().from(quoteAuditEvents)).length, auditCount, "Exact replay is a no-op");
    const repeat = await preview(actor.id, ["a", "c"]);
    assert.equal(repeat.plan, null, "Persisted Nueva is no longer eligible");
    // Missing/failed evidence cannot produce a permissive plan.
    await db.execute(sql`ALTER TABLE quote_offer_revisions RENAME COLUMN snapshot TO retained_snapshot`);
    await assert.rejects(preview(actor.id, ["stale"]));
  } finally { await pool.end(); }
});
