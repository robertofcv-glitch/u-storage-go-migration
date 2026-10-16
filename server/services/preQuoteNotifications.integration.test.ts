import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db, pool, getAccountDatabase, closeAccountDatabase } from "../db";
import { preQuoteNotifications, quotes } from "@shared/schema";
import { initializePreQuoteNotifications, preQuoteNotificationSchemaReady, PRE_QUOTE_SCHEMA_DIGEST } from "./preQuoteNotificationSchema";
import {
  enqueuePreQuoteReceipts, renderPreQuoteReceipt, processPreQuoteNotifications,
  preQuoteEmailAvailability, preQuoteAutomationStatus, closePreQuoteNotificationWriter,
} from "./preQuoteNotifications";

test("durable pre-quote receipts: immutable snapshots, safe dispatch, pauses and no WhatsApp calls", async t => {
  await initializePreQuoteNotifications();
  assert.equal(preQuoteNotificationSchemaReady(), true);
  const ready = async () => ({ state: "ready" as const, reason: "synthetic-approved" });
  const paused = async () => ({ state: "paused" as const, reason: "synthetic-paused" });
  let counter = 0;
  async function quote() {
    const [row] = await db.insert(quotes).values({
      fromAddress: "Synthetic origin <script>alert(1)</script>",
      toAddress: "Synthetic destination", homeSize: "medium", serviceMode: "general_move",
      contactName: 'Test & <img src=x onerror="alert(1)"> {{reference}}',
      contactEmail: "synthetic@example.test", contactPhone: "+525500000000",
      moveAvailabilityStart: "2035-02-01", moveAvailabilityEnd: "2035-02-02",
      isPartial: false, quoteNumber: `SYNTH-${++counter}`,
    }).returning();
    return row;
  }
  try {
    await t.test("templates are bilingual, escaped, truthful and independent of email for WhatsApp", async () => {
      const row = await quote();
      const es = renderPreQuoteReceipt(row, "email", "es");
      const en = renderPreQuoteReceipt(row, "email", "en");
      assert.match(es.subject, /Recibimos tu pre-cotización SYNTH-/);
      assert.match(es.text, /no es una cotización final/);
      assert.match(en.text, /not a final quote/);
      assert.ok(!es.html.includes("<script>"));
      assert.ok(!es.html.includes("<img"));
      assert.match(es.html, /&lt;script&gt;/);
      assert.ok(es.text.includes("{{reference}}"), "Customer text must not be re-interpolated");
      assert.equal(renderPreQuoteReceipt(row, "whatsapp", "es").to, row.contactPhone);
    });
    await t.test("paused receipts remain held and have one immutable snapshot per quote/channel", async () => {
      const row = await quote();
      await db.transaction(tx => enqueuePreQuoteReceipts(tx, row, "es", { state: "paused", reason: "migration_safeguards" }));
      await db.transaction(async tx => enqueuePreQuoteReceipts(tx, { ...row, contactEmail: "changed@example.test" }, "en", await ready()));
      const result = await db.select().from(preQuoteNotifications).where(eq(preQuoteNotifications.quoteId, row.id));
      assert.equal(result.length, 2);
      assert.equal(result.find(item => item.channel === "email")!.state, "held");
      assert.equal((result.find(item => item.channel === "email")!.payload as any).to, row.contactEmail);
      let calls = 0;
      const output = await processPreQuoteNotifications(async () => { calls++; return { id: "unexpected", state: "accepted" }; }, ready);
      assert.equal(output.processed, 0);
      assert.equal(calls, 0, "Activation must not replay held receipts or send WhatsApp");
    });
    await t.test("transaction rollback rolls back notification capture too", async () => {
      const row = await quote();
      await assert.rejects(db.transaction(async tx => {
        await enqueuePreQuoteReceipts(tx, row, "es", await ready());
        throw new Error("synthetic rollback");
      }));
      assert.equal((await db.select().from(preQuoteNotifications).where(eq(preQuoteNotifications.quoteId, row.id))).length, 0);
    });
    await t.test("concurrent workers accept each email once and retain its quote-linked inbox identity", async () => {
      const row = await quote();
      await db.transaction(async tx => enqueuePreQuoteReceipts(tx, row, "en", await ready()));
      const calls: string[] = [];
      const send = async (to: string, subject: string, _html: string, id: string, quoteId: string) => {
        calls.push(id);
        assert.equal(quoteId, row.id);
        assert.equal(to, row.contactEmail);
        assert.match(subject, /We received your pre-quote/);
        return { id: "synthetic-support-message", state: "accepted" };
      };
      await Promise.all([processPreQuoteNotifications(send, ready), processPreQuoteNotifications(send, ready)]);
      await processPreQuoteNotifications(send, ready);
      assert.deepEqual(calls, [`pre-quote:${row.id}:email`]);
      const [saved] = await db.select().from(preQuoteNotifications).where(eq(preQuoteNotifications.id, calls[0]));
      assert.equal(saved.state, "accepted");
      assert.equal(saved.supportMessageId, "synthetic-support-message");
    });
    await t.test("uncertain acceptance is parked for review, not sent again", async () => {
      const row = await quote();
      await db.transaction(async tx => enqueuePreQuoteReceipts(tx, row, "es", await ready()));
      let calls = 0;
      const ambiguous = async () => { calls++; throw new Error("synthetic provider timeout"); };
      await processPreQuoteNotifications(ambiguous, ready);
      await processPreQuoteNotifications(ambiguous, ready);
      assert.equal(calls, 1);
      const [saved] = await db.select().from(preQuoteNotifications).where(eq(preQuoteNotifications.id, `pre-quote:${row.id}:email`));
      assert.equal(saved.state, "review");
    });
    await t.test("migration and mailbox pauses prevent dispatch; no historical backfill", async () => {
      const row = await quote();
      await db.transaction(async tx => enqueuePreQuoteReceipts(tx, row, "es", await ready()));
      let calls = 0;
      const send = async () => { calls++; return { id: "unexpected", state: "accepted" }; };
      assert.equal((await preQuoteEmailAvailability()).state, "paused", "Runner migration guard stays enabled");
      assert.equal((await processPreQuoteNotifications(send)).state, "paused");
      assert.equal((await processPreQuoteNotifications(send, paused)).state, "paused");
      assert.equal(calls, 0);
      const status = await preQuoteAutomationStatus();
      assert.equal(status.email.state, "paused");
      assert.equal(status.whatsapp.state, "not_configured");
      assert.ok(status.counts.held > 0);
      assert.ok(status.counts.review > 0);
    });
    await t.test("expired and interrupted receipts cannot be blindly retried", async () => {
      await db.execute(sql`UPDATE pre_quote_notifications SET expires_at=now()-interval '1 minute' WHERE state='pending'`);
      const row = await quote();
      await db.transaction(async tx => enqueuePreQuoteReceipts(tx, row, "es", await ready()));
      await db.execute(sql`UPDATE pre_quote_notifications SET state='sending', updated_at=now()-interval '11 minutes'
        WHERE id=${`pre-quote:${row.id}:email`}`);
      let calls = 0;
      await processPreQuoteNotifications(async () => { calls++; return { id: "unexpected", state: "accepted" }; }, ready);
      assert.equal(calls, 0);
      const [saved] = await db.select().from(preQuoteNotifications).where(eq(preQuoteNotifications.id, `pre-quote:${row.id}:email`));
      assert.equal(saved.state, "review");
    });
    await t.test("reviewed additive schema repairs only an absent table; partial drift fails closed", async () => {
      const statement = await readFile("pre-quote-notifications.sql", "utf8");
      assert.equal(createHash("sha256").update(statement).digest("hex"), PRE_QUOTE_SCHEMA_DIGEST);
      const priorCount = await db.execute(sql`SELECT count(*)::int AS count FROM quotes`);
      await db.execute(sql`DROP TABLE pre_quote_notifications`);
      process.env.NODE_ENV = "production";
      process.env.CLERK_ACCOUNT_MODE = "existing-platform";
      process.env.FRESH_LAUNCH_MODE = "false";
      process.env.PRE_QUOTE_SCHEMA_APPROVAL = "not-approved";
      await initializePreQuoteNotifications();
      assert.equal(preQuoteNotificationSchemaReady(), false);
      process.env.PRE_QUOTE_SCHEMA_APPROVAL = PRE_QUOTE_SCHEMA_DIGEST;
      await initializePreQuoteNotifications();
      assert.equal(preQuoteNotificationSchemaReady(), true);
      assert.equal((await getAccountDatabase().execute(sql`SELECT count(*)::int AS count FROM pre_quote_notifications`)).rows[0].count, 0);
      assert.deepEqual((await getAccountDatabase().execute(sql`SELECT count(*)::int AS count FROM quotes`)).rows, priorCount.rows);
      await getAccountDatabase().execute(sql`ALTER TABLE pre_quote_notifications DROP COLUMN payload`);
      await initializePreQuoteNotifications();
      assert.equal(preQuoteNotificationSchemaReady(), false);
    });
  } finally {
    await closePreQuoteNotificationWriter();
    await closeAccountDatabase();
    await pool.end();
  }
});
