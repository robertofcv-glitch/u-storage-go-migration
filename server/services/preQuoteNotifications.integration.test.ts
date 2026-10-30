import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db, pool, getAccountDatabase, closeAccountDatabase } from "../db";
import { preQuoteNotifications, quotes } from "@shared/schema";
import { initializePreQuoteNotifications, preQuoteNotificationSchemaReady, PRE_QUOTE_SCHEMA_DIGEST } from "./preQuoteNotificationSchema";
import {
  enqueuePreQuoteReceipts, renderPreQuoteReceipt, renderPreQuoteReceiptPreview, processPreQuoteNotifications,
  preQuoteEmailAvailability, preQuoteAutomationStatus, closePreQuoteNotificationWriter,
} from "./preQuoteNotifications";
import { preQuoteTemplates, preQuoteTemplatePreview } from "@shared/preQuoteCommunications";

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
      const en = renderPreQuoteReceiptPreview(row, "email", "en");
      assert.equal(renderPreQuoteReceipt(row, "email", "en").language, "es");
      assert.match(es.subject, /Recibimos tu pre-cotización SYNTH-/);
      assert.match(es.text, /no es una cotización final/);
      assert.match(en.text, /not a final quote/);
      assert.ok(!es.html.includes("<script>"));
      assert.ok(!es.html.includes("<img src=x"));
      assert.match(es.html, /alt="U-Storage Go"/);
      assert.match(es.html, /&lt;script&gt;/);
      assert.ok(es.text.includes("{{reference}}"), "Customer text must not be re-interpolated");
      assert.equal(renderPreQuoteReceipt(row, "whatsapp", "es").to, row.contactPhone);
    });
    await t.test("full and minimal bilingual details use only public fields and match the managed preview", async () => {
      const row = { ...await quote(), quoteNumber: "SYNTH\r\nBcc: nobody@example.test",
        preferredMoveDates: ["2035-02-02"], clientNotes: 'Fragile <script>x</script> & {{reference}}',
        adminNotes: "PRIVATE ADMIN", finalPrice: "987654.00", storageSelectedUnitSnapshot: { secret: "PRIVATE STORAGE" } };
      const details = {
        inventory: [{ itemName: "Chair <img src=x> {{name}}", quantity: 3, notes: "PRIVATE ITEM" }],
        services: [{ name: "Boxes", nameEs: "Cajas", price: "PRIVATE PRICE",
          items: [{ name: "Small", nameEs: "Chica", quantity: 4, unitPrice: "PRIVATE UNIT" }] }],
      };
      for (const language of ["es", "en"] as const) {
        const full = renderPreQuoteReceiptPreview(row, "email", language, details);
        assert.equal(full.to, row.contactEmail);
        for (const text of [row.contactEmail!, row.contactPhone!, "2035-02-02", "× 3", "× 4", "{{name}}", "{{reference}}"])
          assert.ok(full.text.includes(text), text);
        assert.match(full.text, language === "es" ? /Recibimos tu pre-cotización\. Nuestro equipo revisará los detalles y se pondrá en contacto contigo\./
          : /We received your pre-quote\. Our team will review the details and contact you\./);
        assert.match(full.text, language === "es" ? /sin confirmar/ : /not confirmed/);
        assert.ok(full.text.includes(language === "es" ? "Cajas (Chica × 4)" : "Boxes (Small × 4)"));
        assert.doesNotMatch(full.subject, /[\r\n]/);
        assert.doesNotMatch(full.html, /<script>|<img src=x/);
        assert.match(full.html, /&lt;script&gt;/);
        assert.doesNotMatch(JSON.stringify(full), /PRIVATE|987654/);
        const minimal = renderPreQuoteReceiptPreview({ ...row, contactName: null, contactPhone: null, contactEmail: null,
          moveAvailabilityStart: null, moveAvailabilityEnd: null, preferredMoveDates: [], clientNotes: "  " }, "email", language);
        assert.equal(minimal.to, null);
        assert.doesNotMatch(minimal.text, /Inventario|inventory|adicionales|additional services|Notas|Customer notes|Disponibilidad|availability|Fechas preferidas|Preferred dates|Teléfono|Phone|Correo|Email|undefined|null/);
        const template = preQuoteTemplates[0];
        const preview = preQuoteTemplatePreview(language === "es" ? template.bodyEs : template.bodyEn, language);
        assert.match(preview, /× \{\{quantity\}\}/);
        assert.match(preview, /\{\{customerNotes\}\}/);
        assert.match(preview, language === "es" ? /sin confirmar/ : /not confirmed/);
      }
    });
    await t.test("paused receipts remain held and have one immutable snapshot per quote/channel", async () => {
      const row = await quote();
      const details = { inventory: [{ itemName: "Original chair", quantity: 3 }], services: [{ name: "Original service", nameEs: "Servicio original" }] };
      await db.transaction(tx => enqueuePreQuoteReceipts(tx, { ...row, clientNotes: "Original customer notes" }, "es", { state: "paused", reason: "migration_safeguards" }, details));
      await db.transaction(async tx => enqueuePreQuoteReceipts(tx, { ...row, contactEmail: "changed@example.test" }, "en", await ready()));
      const result = await db.select().from(preQuoteNotifications).where(eq(preQuoteNotifications.quoteId, row.id));
      assert.equal(result.length, 2);
      assert.equal(result.find(item => item.channel === "email")!.state, "held");
      assert.equal((result.find(item => item.channel === "email")!.payload as any).to, row.contactEmail);
      const payload = (result.find(item => item.channel === "email")!.payload as any);
      assert.match(payload.text, /Original chair × 3/);
      assert.match(payload.text, /Servicio original/);
      assert.match(payload.text, /Original customer notes/);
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
        assert.match(subject, /Recibimos tu pre-cotización/);
        return { id: "synthetic-support-message", state: "accepted" };
      };
      await Promise.all([processPreQuoteNotifications(send, ready), processPreQuoteNotifications(send, ready)]);
      await processPreQuoteNotifications(send, ready);
      assert.deepEqual(calls, [`pre-quote:${row.id}:email`]);
      const [saved] = await db.select().from(preQuoteNotifications).where(eq(preQuoteNotifications.id, calls[0]));
      assert.equal(saved.state, "accepted");
      assert.equal(saved.supportMessageId, "synthetic-support-message");
    });
    await t.test("previously rendered outbox payloads dispatch unchanged without enrichment or re-rendering", async () => {
      const row = await quote();
      const payload = { to: row.contactEmail, language: "es", subject: "Existing receipt",
        text: "Existing immutable receipt", html: "<p>Existing immutable receipt</p>" };
      await db.insert(preQuoteNotifications).values({
        id: `pre-quote:${row.id}:email`, quoteId: row.id, channel: "email", payload, state: "pending",
        expiresAt: new Date(Date.now() + 60_000),
      });
      let calls = 0;
      await processPreQuoteNotifications(async (to, subject, html) => {
        calls++;
        assert.equal(to, payload.to);
        assert.equal(subject, payload.subject);
        assert.equal(html, payload.html);
        return { id: "synthetic-legacy-message", state: "accepted" };
      }, ready);
      assert.equal(calls, 1);
      const [saved] = await db.select().from(preQuoteNotifications).where(eq(preQuoteNotifications.id, `pre-quote:${row.id}:email`));
      assert.deepEqual(saved.payload, payload);
    });
    await t.test("a missing Spanish service label blocks communications without rolling back the saved request", async () => {
      const row = await quote();
      await db.transaction(async tx => enqueuePreQuoteReceipts(tx, row, "en", await ready(), { services: [{ name: "English only" }] }));
      const saved = await db.query.preQuoteNotifications.findFirst({ where: eq(preQuoteNotifications.id, `pre-quote:${row.id}:email`) });
      assert.equal(saved?.state, "review");
      assert.match((saved?.payload as any).contentError, /Falta contenido en español/);
      assert.equal((saved?.payload as any).html, "");
      assert.equal((saved?.payload as any).source.details.services[0].name, "English only");
      assert.ok(await db.query.quotes.findFirst({ where: eq(quotes.id, row.id) }));
    });
    await t.test("frozen English receipts require review without mutation or provider calls", async () => {
      const row = await quote();
      const payload = { to: row.contactEmail, language: "en", subject: "Frozen receipt",
        text: "Frozen English body", html: "<p>Frozen English body</p>" };
      const id = `pre-quote:${row.id}:email`;
      await db.insert(preQuoteNotifications).values({ id, quoteId: row.id, channel: "email", payload,
        state: "pending", expiresAt: new Date(Date.now() + 60_000) });
      let calls = 0;
      await processPreQuoteNotifications(async () => { calls++; return { id: "unexpected", state: "accepted" }; }, ready);
      const saved = await db.query.preQuoteNotifications.findFirst({ where: eq(preQuoteNotifications.id, id) });
      assert.equal(calls, 0);
      assert.equal(saved?.state, "review");
      assert.deepEqual(saved?.payload, payload);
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
