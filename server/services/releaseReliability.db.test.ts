import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool, db } from "../db";
import { durableDelivery, DeliveryNeedsReview, DefinitiveRejection, classifyProviderCall } from "./durableDelivery";
import { exclusiveWorker, invokeWorker, workerAuthorized } from "./workerExecution";
import { receiveWhatsapp, receiveWhatsappStatus } from "./whatsappCallbacks";
import { messages, conversations, crmOutbox, crmReleaseApprovals } from "@shared/schema";
import { eq } from "drizzle-orm";
import { storage } from "../storage";
import { buildCanonicalWebhookUrl, validateTwilioRequest } from "./whatsappService";
import Twilio from "twilio";
import { Client } from "pg";

test("durable identities survive overlaps, restarts and identity conflicts for both messaging providers", async () => {
  for (const provider of ["gmail", "twilio"]) {
    const key = randomUUID();
    let sends = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const first = durableDelivery(provider, key, { fixture: true }, async () => { sends++; await gate; return "synthetic-provider-id"; });
    // Await persisted sending state, not an arbitrary sleep.
    for (let n = 0; n < 100; n++) {
      const { rows } = await pool.query("SELECT state FROM delivery_operations WHERE key=$1", [key]);
      if (rows[0]?.state === "sending") break;
      await new Promise(r => setTimeout(r, 5));
    }
    await assert.rejects(durableDelivery(provider, key, { fixture: true }, async () => { sends++; return "duplicate"; }), DeliveryNeedsReview);
    release();
    assert.equal(await first, "synthetic-provider-id");
    assert.equal(await durableDelivery(provider, key, { fixture: true }, async () => { throw new Error("must not resend"); }), "synthetic-provider-id");
    await assert.rejects(durableDelivery(provider, key, { fixture: false }, async () => "bad"), /identity conflict/);
    assert.equal(sends, 1);
  }
});

test("rejections retry; unknown outcomes and expired claims park, never blindly resend", async () => {
  const rejected = randomUUID();
  await assert.rejects(durableDelivery("gmail", rejected, {}, async () => { throw new DefinitiveRejection("synthetic"); }));
  assert.equal(await durableDelivery("gmail", rejected, {}, async () => "accepted"), "accepted");
  const ambiguous = randomUUID();
  await assert.rejects(durableDelivery("twilio", ambiguous, {}, async () => { throw new Error("network timeout"); }));
  await assert.rejects(durableDelivery("twilio", ambiguous, {}, async () => "duplicate"), DeliveryNeedsReview);
  const crashed = randomUUID();
  await pool.query(`INSERT INTO delivery_operations(key,provider,payload_hash,state,lease_until)
    VALUES($1,'gmail',$2,'sending',now()-interval '1 second')`, [crashed, (await import("./durableDelivery")).fingerprint({})]);
  await assert.rejects(durableDelivery("gmail", crashed, {}, async () => "duplicate"), DeliveryNeedsReview);
  await assert.rejects(classifyProviderCall(async () => { throw { status: 429 }; }), DefinitiveRejection);
  await assert.rejects(classifyProviderCall(async () => { throw { status: 503 }; }), DeliveryNeedsReview);
});

test("provider accepted then local persistence fails: operation is parked for review", async () => {
  const key = randomUUID();
  await pool.query(`CREATE FUNCTION fixture_fail_accept() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.state='accepted' AND NEW.provider='fixture-failure' THEN RAISE EXCEPTION 'fixture'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER fixture_fail_accept BEFORE UPDATE ON delivery_operations FOR EACH ROW EXECUTE FUNCTION fixture_fail_accept()`);
  let sends = 0;
  await assert.rejects(durableDelivery("fixture-failure", key, {}, async () => { sends++; return "accepted-upstream"; }));
  await assert.rejects(durableDelivery("fixture-failure", key, {}, async () => { sends++; return "duplicate"; }), DeliveryNeedsReview);
  assert.equal(sends, 1);
  await pool.query("DROP TRIGGER fixture_fail_accept ON delivery_operations; DROP FUNCTION fixture_fail_accept()");
});

test("CRM idempotent upsert recovers expired claims, unlike messaging sends", async () => {
  const key = randomUUID();
  const { fingerprint } = await import("./durableDelivery");
  await pool.query(`INSERT INTO delivery_operations(key,provider,payload_hash,state,lease_until)
    VALUES($1,'salesforce',$2,'sending',now()-interval '1 second')`, [key, fingerprint({ fixture: true })]);
  assert.equal(await durableDelivery("salesforce", key, { fixture: true }, async () => "stable-external-id", { safeUpsert: true }), "stable-external-id");
});

test("regenerated PDF attachment cannot send twice under the same request or offer identity", async () => {
  let sends = 0;
  const intent = `pdf:${randomUUID()}`;
  await durableDelivery("gmail", intent, { attachment: "synthetic-pdf-v1" }, async () => {
    sends++; return "synthetic-gmail-pdf";
  });
  await assert.rejects(durableDelivery("gmail", intent, { attachment: "synthetic-pdf-v2" }, async () => {
    sends++; return "must-not-send";
  }), /identity conflict/);
  assert.equal(sends, 1);
});

test("atomic WhatsApp duplicate and concurrent inbound processing preserves message and unread counts", async () => {
  const inbound = { messageSid: randomUUID(), from: "fixture-" + randomUUID(), to: "fixture", body: "Synthetic",
    numMedia: 0, mediaUrls: [], mediaContentTypes: [] };
  await Promise.all(Array.from({ length: 8 }, () => receiveWhatsapp(inbound)));
  await Promise.all(Array.from({ length: 5 }, () => receiveWhatsapp({ ...inbound, messageSid: randomUUID() })));
  const convs = await db.select().from(conversations).where(eq(conversations.contactPhone, inbound.from));
  assert.equal(convs.length, 1);
  assert.equal(convs[0].unreadCount, 6);
  const rows = await db.select().from(messages).where(eq(messages.conversationId, convs[0].id));
  assert.equal(rows.length, 6);
  await assert.rejects(receiveWhatsapp({ ...inbound, messageSid: "" }));
});

test("status receipts survive early, repeated and out-of-order callbacks", async () => {
  const [conv] = await db.insert(conversations).values({ contactPhone: "fixture-" + randomUUID() }).returning();
  const sid = randomUUID();
  await receiveWhatsappStatus({ messageSid: sid, messageStatus: "read" });
  const msg = await storage.createMessage({ conversationId: conv.id, direction: "outbound", status: "queued", twilioMessageSid: sid });
  await Promise.all(["sent", "failed", "delivered", "read", "queued"].map(messageStatus =>
    receiveWhatsappStatus({ messageSid: sid, messageStatus, errorCode: "synthetic" })));
  const [after] = await db.select().from(messages).where(eq(messages.id, msg.id));
  assert.equal(after.status, "read");
  assert.ok(after.deliveredAt && after.readAt);
  assert.equal(after.errorCode, null);
  await assert.rejects(receiveWhatsappStatus({ messageSid: sid, messageStatus: "unknown" }));
});

test("proxy callback URL and signatures remain enforced", () => {
  const url = buildCanonicalWebhookUrl({ protocol: "http", get: h => h === "x-forwarded-proto" ? "https" : h === "host" ? "fixture.invalid" : undefined,
    originalUrl: "/api/webhooks/whatsapp/inbound?fixture=true" });
  assert.equal(url, "https://fixture.invalid/api/webhooks/whatsapp/inbound?fixture=true");
  const params = { MessageSid: "fixture", Body: "Synthetic" };
  const signature = Twilio.getExpectedTwilioSignature("synthetic-token", url, params);
  assert.equal(validateTwilioRequest("synthetic-token", signature, url, params), true);
  assert.equal(validateTwilioRequest("synthetic-token", signature, url.replace("https:", "http:"), params), false);
  assert.equal(validateTwilioRequest("synthetic-token", "invalid", url, params), false);
});

test("worker authentication, migration guards, cross-instance exclusion and missed-run recovery", async () => {
  assert.equal(workerAuthorized(undefined, "x".repeat(32)), false);
  assert.equal(workerAuthorized("Bearer " + "x".repeat(32), "x".repeat(32)), true);
  assert.equal(workerAuthorized("Bearer " + "y".repeat(32), "x".repeat(32)), false);
  assert.equal((await invokeWorker(undefined)).status, 401);
  const previous = process.env.WORKER_INVOCATION_TOKEN;
  try {
    process.env.WORKER_INVOCATION_TOKEN = "synthetic-worker-token-not-a-secret".repeat(2);
    assert.equal((await invokeWorker(`Bearer ${process.env.WORKER_INVOCATION_TOKEN}`)).status, 423);
  } finally {
    if (previous === undefined) delete process.env.WORKER_INVOCATION_TOKEN;
    else process.env.WORKER_INVOCATION_TOKEN = previous;
  }
  let entered!: () => void, release!: () => void;
  const ready = new Promise<void>(r => { entered = r; });
  const gate = new Promise<void>(r => { release = r; });
  const first = exclusiveWorker("fixture-worker", async () => { entered(); await gate; return 1; });
  await ready;
  assert.equal((await exclusiveWorker("fixture-worker", async () => { throw new Error("overlap"); })).state, "overlap");
  release();
  assert.equal((await first).state, "completed");
  await assert.rejects(exclusiveWorker("fixture-worker", async () => { throw new Error("fixture crash"); }));
  // Simulate a previous terminated process's persisted run. Session locks are
  // tested separately below using real PostgreSQL backend disconnection.
  await pool.query("INSERT INTO worker_runs(id,name,state) VALUES($1,'fixture-worker','running')", [randomUUID()]);
  assert.equal((await exclusiveWorker("fixture-worker", async () => 2)).state, "completed");
  const { rows } = await pool.query("SELECT state FROM worker_runs WHERE name='fixture-worker'");
  assert.ok(rows.some(r => r.state === "failed"));
  assert.ok(rows.some(r => r.state === "interrupted"));
});

test("PostgreSQL worker claims release after backend crash", async () => {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await client.connect();
  const disconnected = new Promise<void>(resolve => client.once("error", () => resolve()));
  const { rows: [row] } = await client.query("SELECT pg_backend_pid() AS pid,pg_try_advisory_lock(hashtextextended('worker:crash-fixture',0)) AS locked");
  assert.equal(row.locked, true);
  await pool.query("SELECT pg_terminate_backend($1)", [row.pid]);
  await disconnected;
  await client.end();
  assert.equal((await exclusiveWorker("crash-fixture", async () => "recovered")).state, "completed");
});

test("CRM release is payload-bound, default-deny and credential-independent", async () => {
  const [quote] = await db.insert((await import("@shared/schema")).quotes).values({
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio", serviceMode: "general_point_to_point",
  }).returning();
  const [entry] = await db.insert(crmOutbox).values({ quoteId: quote.id, partner: "u-storage", payload: { synthetic: true }, status: "dry_run" }).returning();
  assert.ok(!(await storage.getDeliverableCrmOutboxEntries(100, true)).some(r => r.id === entry.id));
  await db.insert(crmReleaseApprovals).values({ outboxId: entry.id, approvedBy: "fixture-owner", evidenceReference: "synthetic-reconciliation",
    approvedPayload: { synthetic: true } });
  assert.ok((await storage.getDeliverableCrmOutboxEntries(100, true)).some(r => r.id === entry.id));
  await db.update(crmOutbox).set({ payload: { synthetic: "changed" } }).where(eq(crmOutbox.id, entry.id));
  assert.ok(!(await storage.getDeliverableCrmOutboxEntries(100, true)).some(r => r.id === entry.id));
});

test("CRM worker claims a row before the provider call; revocation or deletion cannot unclaim or resend it", async () => {
  const { createCrmOutboxProcessor } = await import("./salesforceService");
  const schema = await import("@shared/schema");
  const newEntry = async () => {
    const [quote] = await db.insert(schema.quotes).values({
      fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio", serviceMode: "general_point_to_point",
    }).returning();
    const [entry] = await db.insert(crmOutbox).values({ quoteId: quote.id, partner: "u-storage", payload: { race: quote.id }, status: "dry_run" }).returning();
    await db.insert(crmReleaseApprovals).values({ outboxId: entry.id, approvedBy: "fixture-owner", evidenceReference: "synthetic-race",
      approvedPayload: { race: quote.id } });
    return entry;
  };
  // Only this test's rows are deliverable.
  await db.update(crmReleaseApprovals).set({ revoked: true });
  const entry = await newEntry();
  let release!: () => void, entered!: () => void;
  const reached = new Promise<void>(resolve => { entered = resolve; });
  let deliveries = 0;
  const worker = createCrmOutboxProcessor({
    repository: storage, blocked: () => false,
    credentials: async () => ({ instanceUrl: "https://synthetic.invalid", accessToken: "synthetic" }) as any,
    deliver: async () => {
      deliveries++; entered();
      await new Promise<void>(resolve => { release = resolve; });
      return { success: true, retryable: false, externalId: "synthetic-lead" };
    },
    update: async () => { throw new Error("unexpected update"); },
  });
  const running = worker();
  await reached;
  // Paused mid-delivery: the claim is already durable and survives revocation,
  // which is exactly the attempted dry_run state quote deletion blocks.
  await db.update(crmReleaseApprovals).set({ revoked: true }).where(eq(crmReleaseApprovals.outboxId, entry.id));
  const [inFlight] = await db.select().from(crmOutbox).where(eq(crmOutbox.id, entry.id));
  assert.equal(inFlight.status, "dry_run");
  assert.equal(inFlight.attempts, 1);
  release();
  assert.equal((await running).sent, 1);
  const [settled] = await db.select().from(crmOutbox).where(eq(crmOutbox.id, entry.id));
  assert.equal(settled.status, "sent");
  // Selected, then deleted (or revoked) before the claim: never delivered.
  const gone = await newEntry();
  const [selected] = await storage.getDeliverableCrmOutboxEntries(1, true);
  assert.equal(selected.id, gone.id);
  await db.delete(crmOutbox).where(eq(crmOutbox.id, gone.id));
  assert.equal(await storage.claimCrmOutboxEntry(selected), null);
  const revoked = await newEntry();
  const [selectedAgain] = await storage.getDeliverableCrmOutboxEntries(1, true);
  assert.equal(selectedAgain.id, revoked.id);
  await db.update(crmReleaseApprovals).set({ revoked: true }).where(eq(crmReleaseApprovals.outboxId, revoked.id));
  assert.equal(await storage.claimCrmOutboxEntry(selectedAgain), null);
  assert.equal(deliveries, 1);
});

test("membership partial indexes enforce every intended identity while permitting null identities", async () => {
  const schema = await import("@shared/schema");
  const [user] = await db.insert(schema.users).values({ email: `${randomUUID()}@example.test` }).returning();
  const [company] = await db.insert(schema.companies).values({ name: "Synthetic", classification: "client" }).returning();
  const [partner] = await db.insert(schema.moverProfiles).values({ userId: user.id, companyName: "Synthetic" }).returning();
  for (const [table, companyId] of [[schema.companyMemberships, company.id], [schema.partnerCompanyMemberships, partner.id]] as const) {
    await db.insert(table).values([{ companyId }, { companyId }]);
    await db.insert(table).values({ companyId, userId: user.id });
    await assert.rejects(db.insert(table).values({ companyId, userId: user.id }));
    await db.insert(table).values({ companyId, invitedEmail: "unique@example.test" });
    await assert.rejects(db.insert(table).values({ companyId, invitedEmail: "unique@example.test" }));
    await db.insert(table).values({ companyId, invitationTokenHash: "synthetic-token-hash" });
    await assert.rejects(db.insert(table).values({ companyId, invitationTokenHash: "synthetic-token-hash" }));
  }
  await assert.rejects(pool.query("INSERT INTO quotes(from_address,to_address,home_size) VALUES('Synthetic','Synthetic','studio')"));
});
