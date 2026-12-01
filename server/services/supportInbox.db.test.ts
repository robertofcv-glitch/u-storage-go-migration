import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import { Pool } from "pg";
import { simpleParser } from "mailparser";
import { pool } from "../db";
import { SUPPORT_MAILBOX, SUPPORT_SENDER_NAME } from "@shared/emailInbox";
import type { GmailProvider, ProviderMessage } from "./supportGmailProvider";

// Only this disposable runner process allows fixture dispatch. External network
// remains denied by test-preload, and every provider operation below is injected.
assert.equal(process.env.NODE_ENV, "test");
assert.ok(process.env.ISOLATED_TEST_MANIFEST);
process.env.MIGRATION_MODE = "false";
const { sendAutomatedSupportEmail, sendStaffEmail, replyRecipients } = await import("./supportInboxSend");
const { syncSupportInbox, intakeQuery, intakeAllowed } = await import("./supportInboxSync");
const { mailboxStatus, createSwitchPreview, applySwitch, pauseMailbox, activateMailbox, OLD_GMAIL_CONNECTION } = await import("./supportMailboxControl");
const { activeMailbox, mailboxTransaction, mailboxRead, ensureSharedMailbox, staffIdentity, ticketTransaction, ticketForMailbox } = await import("./supportInboxRepository");
const { InboxError, verifyBoundProvider } = await import("./supportGmailProvider");
const { buildMime, parseProviderRaw, validateAttachments } = await import("./supportInboxMime");
const { registerSupportInboxRouter } = await import("../supportInboxRouter");
const { fingerprint } = await import("./durableDelivery");
const { sharedStoreBinding, inspectSupportStore } = await import("./supportInboxStore");

test("Replit storage requires explicit prelaunch or shared-production mode; production never accepts a development store", () => {
  assert.equal(sharedStoreBinding({ NODE_ENV: "production", SUPPORT_INBOX_STORE_MODE: "replit-production-only" }), "production-local");
  assert.equal(sharedStoreBinding({ NODE_ENV: "development", SUPPORT_INBOX_STORE_MODE: "replit-production-only",
    SUPPORT_INBOX_DATABASE_URL: "must-be-ignored" }), "production-only-paused");
  assert.equal(sharedStoreBinding({ NODE_ENV: "production" }), "missing");
  assert.equal(sharedStoreBinding({ NODE_ENV: "development", SUPPORT_INBOX_DATABASE_URL: "fixture-only" }), "missing");
  assert.equal(sharedStoreBinding({
    NODE_ENV: "production", SUPPORT_INBOX_STORE_MODE: "external", SUPPORT_INBOX_DATABASE_URL: "fixture-only",
  }), "missing");
  assert.equal(sharedStoreBinding({
    NODE_ENV: "development", SUPPORT_INBOX_STORE_MODE: "replit-production",
  }), "missing");
  assert.equal(sharedStoreBinding({
    NODE_ENV: "development", SUPPORT_INBOX_STORE_MODE: "replit-production", SUPPORT_INBOX_DATABASE_URL: "fixture-only",
  }), "production-remote");
  assert.equal(sharedStoreBinding({
    NODE_ENV: "production", SUPPORT_INBOX_STORE_MODE: "replit-production", SUPPORT_INBOX_DATABASE_URL: "stale-fixture-only",
  }), "production-local");
  assert.equal(sharedStoreBinding({
    NODE_ENV: "development", SUPPORT_INBOX_STORE_MODE: "replit-development", SUPPORT_INBOX_DATABASE_URL: "ignored-fixture-only",
  }), "development-local");
  assert.equal(sharedStoreBinding({
    NODE_ENV: "production", SUPPORT_INBOX_STORE_MODE: "replit-development", SUPPORT_INBOX_DATABASE_URL: "ignored-fixture-only",
  }), "missing");
});

const newConnection = "fixture_new_dedicated_mailbox", customer = "customer@example.test", staffId = randomUUID();
test("production-only uses native local storage without marker bootstrap; preview is inert even with stale enabled rows", async () => {
  const priorMode = process.env.SUPPORT_INBOX_STORE_MODE, priorEnv = process.env.NODE_ENV;
  try {
    process.env.SUPPORT_INBOX_STORE_MODE = "replit-production-only";
    process.env.NODE_ENV = "development";
    assert.deepEqual(await inspectSupportStore(async () => { throw Error("Preview must not connect"); }),
      { ready: false, reason: "production_only_paused" });
    const status = await mailboxStatus(true);
    assert.equal(status.shared, false);
    assert.equal(status.storeReady, false);
    assert.equal(status.readReady, false);
    assert.equal(status.sendReady, false);
    assert.equal(status.reason, "production_only_paused");
    const provider = new FakeGmail();
    await assert.rejects(syncSupportInbox(provider), { code: "PRODUCTION_ONLY_PAUSED" });
    const { inboxPool } = await import("./supportInboxStore");
    await assert.rejects(inboxPool.query("SELECT id FROM support_tickets"), { code: "PRODUCTION_ONLY_PAUSED" });
    assert.equal(provider.queries.length, 0);
    assert.equal(provider.sends.length, 0);
    process.env.NODE_ENV = "production";
    await pool.query("DELETE FROM support_store_identity");
    assert.equal((await inspectSupportStore()).ready, true);
    assert.equal((await mailboxStatus()).reason, "owner_authorization_required");
    await pool.query("INSERT INTO support_store_identity(id) VALUES('wrong-store')");
    assert.equal((await inspectSupportStore()).reason, "shared_store_mismatch");
  } finally {
    await pool.query("DELETE FROM support_store_identity");
    await pool.query("INSERT INTO support_store_identity(id) VALUES('ustorage-go-support')");
    process.env.NODE_ENV = priorEnv;
    if (priorMode === undefined) delete process.env.SUPPORT_INBOX_STORE_MODE;
    else process.env.SUPPORT_INBOX_STORE_MODE = priorMode;
  }
});
test("production-only preview connections endpoint rejects before constructing a provider", async () => {
  const owner = randomUUID(), priorMode = process.env.SUPPORT_INBOX_STORE_MODE;
  await pool.query("INSERT INTO users(id,email,password,is_active) VALUES($1,$2,'fixture',true)",
    [owner, `${owner}@example.test`]);
  await pool.query("INSERT INTO user_roles(user_id,role,is_active) VALUES($1,'super_admin',true)", [owner]);
  let providerCalls = 0;
  const app = express();
  app.use((req, _res, next) => { (req as any).clerkLocalUserId = owner; next(); });
  app.use("/api", registerSupportInboxRouter(() => { providerCalls++; throw Error("Provider must not be constructed"); }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  try {
    process.env.SUPPORT_INBOX_STORE_MODE = "replit-production-only";
    const root = `http://127.0.0.1:${(server.address() as any).port}/api/admin/email-inbox`;
    const status = await fetch(`${root}/status`);
    assert.equal(status.status, 200);
    assert.equal((await status.json()).reason, "production_only_paused");
    const response = await fetch(`${root}/connections`);
    assert.equal(response.status, 423);
    assert.equal((await response.json()).code, "PRODUCTION_ONLY_PAUSED");
    assert.equal(providerCalls, 0);
  } finally {
    if (priorMode === undefined) delete process.env.SUPPORT_INBOX_STORE_MODE;
    else process.env.SUPPORT_INBOX_STORE_MODE = priorMode;
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
test("production-local support writer preserves the read-only business pool and reports marker/schema gaps", async () => {
  const priorEnv = process.env.NODE_ENV, priorMode = process.env.SUPPORT_INBOX_STORE_MODE;
  const priorOptions = pool.options.options;
  const admin = new Pool({ connectionString: process.env.DATABASE_URL, idleTimeoutMillis: 100 });
  try {
    process.env.NODE_ENV = "production";
    process.env.SUPPORT_INBOX_STORE_MODE = "replit-production";
    pool.options.options = "-c default_transaction_read_only=on";
    await admin.query("DELETE FROM support_store_identity");
    assert.deepEqual(await inspectSupportStore(), { ready: false, reason: "shared_store_mismatch" });
    const { inboxPool } = await import("./supportInboxStore");
    await admin.query("INSERT INTO support_store_identity(id) VALUES('ustorage-go-support')");
    assert.equal((await inspectSupportStore()).ready, true);
    // Support-local writes do not enter an ordinary business-pool write scope.
    await inboxPool.query("INSERT INTO support_staff(id,name,environment) VALUES('fixture-writer','Fixture','production')");
    const freshBusinessClient = await pool.connect();
    try {
      // Existing pooled connections predate the options change; SET here is
      // fixture-only and makes this assertion deterministic for that connection.
      await freshBusinessClient.query("SET default_transaction_read_only=on");
      await assert.rejects(freshBusinessClient.query("INSERT INTO support_staff(id,name,environment) VALUES('denied','Denied','production')"),
        { code: "25006" });
    } finally {
      await freshBusinessClient.query("SET default_transaction_read_only=off");
      freshBusinessClient.release();
    }
    await admin.query("ALTER TABLE support_staff RENAME COLUMN name TO fixture_hidden_name");
    try { assert.equal((await inspectSupportStore()).reason, "shared_store_schema_required"); }
    finally { await admin.query("ALTER TABLE support_staff RENAME COLUMN fixture_hidden_name TO name"); }
  } finally {
    await admin.query("INSERT INTO support_store_identity(id) VALUES('ustorage-go-support') ON CONFLICT DO NOTHING");
    await admin.end();
    pool.options.options = priorOptions;
    process.env.NODE_ENV = priorEnv;
    if (priorMode === undefined) delete process.env.SUPPORT_INBOX_STORE_MODE;
    else process.env.SUPPORT_INBOX_STORE_MODE = priorMode;
  }
});
test("readiness reports restricted support privileges or read-only connections without writes or provider calls", async () => {
  for (const readOnly of [false, true]) {
    let released = false;
    const statements: string[] = [];
    const client = {
      query: async (sql: string) => {
        statements.push(sql);
        if (sql.includes("has_table_privilege")) return { rows: [{ readable: true, writable: readOnly }] };
        if (sql === "SHOW transaction_read_only") return { rows: [{ transaction_read_only: "on" }] };
        return { rows: [] };
      },
      release: () => { released = true; },
    };
    const status = await inspectSupportStore(async () => client as any);
    assert.equal(status.ready, false);
    assert.equal(status.reason, "shared_store_permission_required");
    assert.equal(released, true);
    assert.ok(statements.every(sql => /^(SELECT|SHOW)\b/.test(sql)));
  }
});
class FakeGmail implements GmailProvider {
  primary = SUPPORT_MAILBOX;
  binding = newConnection;
  messages = new Map<string, ProviderMessage>();
  bodiesFetched: string[] = [];
  sends: Array<{ raw: string; threadId?: string }> = [];
  queries: string[] = [];
  historyArgs: unknown[] = [];
  historyPage: any = { historyId: "h2" };
  listPage: any = undefined;
  error?: InboxError;
  sendError?: Error;
  async connections() { return [{ id: this.binding, name: "Fixture Gmail" }]; }
  async profile() { return { emailAddress: this.primary, historyId: "h1" }; }
  async list(p: any) {
    this.queries.push(p.q);
    if (this.error) throw this.error;
    return this.listPage ?? { messages: [...this.messages.keys()].map(id => ({ id })) };
  }
  async history(p: any) { this.historyArgs.push(p); if (this.error) throw this.error; return this.historyPage; }
  async get(id: string, format: "metadata" | "raw") {
    if (this.error) throw this.error;
    const m = this.messages.get(id)!;
    if (format === "raw") this.bodiesFetched.push(id);
    return format === "raw" ? m : { ...m, raw: undefined };
  }
  async send(raw: string, threadId?: string) {
    this.sends.push({ raw, threadId });
    if (this.sendError) throw this.sendError;
    const id = `sent-${this.sends.length}`;
    const thread = threadId ?? `thread-${id}`;
    const parsed = await parseProviderRaw(raw);
    this.messages.set(id, { id, threadId: thread, internalDate: String(Date.now()), labelIds: ["SENT"], raw,
      payload: { headers: [{ name: "From", value: parsed.from }, { name: "To", value: parsed.to.join(",") }] } });
    return { id, threadId: thread };
  }
  add(id = randomUUID(), opts: { thread?: string; from?: string; to?: string; at?: number; labels?: string[]; html?: string; subject?: string; replyTo?: string } = {}) {
    const from = opts.from ?? customer, to = opts.to ?? SUPPORT_MAILBOX;
    const raw = Buffer.from(`From: Fixture Customer <${from}>\r\nTo: ${to}\r\nCc: cc@example.test\r\nSubject: ${opts.subject ?? "Support request"}\r\nMessage-ID: <${id}@example.test>\r\n${opts.replyTo ? `Reply-To: ${opts.replyTo}\r\n` : ""}MIME-Version: 1.0\r\nContent-Type: ${opts.html ? "text/html" : "text/plain"}; charset=utf-8\r\n\r\n${opts.html ?? "Fixture reply"}`).toString("base64url");
    this.messages.set(id, { id, threadId: opts.thread ?? `thread-${id}`, internalDate: String(opts.at ?? Date.now()),
      raw, labelIds: opts.labels ?? ["INBOX"], payload: { headers: [
        { name: "From", value: from }, { name: "To", value: to },
      ] } });
    return id;
  }
}
beforeEach(async () => {
  await pool.query(`TRUNCATE support_email_messages,support_private_notes,support_tickets,support_mailboxes,
    support_switch_previews,support_inbox_audit,support_sync_exclusions,support_staff,delivery_operations CASCADE`);
  await pool.query(`INSERT INTO support_mailboxes(id,address,sender_name,connection_id,environment,cutoff,
    read_enabled,send_enabled,verified_at,transactional_policy,activation_recipient,approved_by,approval_digest)
    VALUES('email:development',$1,$2,$3,'development',now()-interval '1 hour',true,true,now(),'allow',$4,'fixture-owner','fixture-digest')`,
    [SUPPORT_MAILBOX, SUPPORT_SENDER_NAME, newConnection, customer]);
  await mailboxTransaction(async (client, mailbox) => ensureSharedMailbox(client, mailbox!));
});
async function withExistingProductionSender(work: (provider: FakeGmail) => Promise<void>) {
  const keys = ["NODE_ENV", "SUPPORT_INBOX_STORE_MODE", "ADMIN_INVITATION_EMAIL_ENABLED",
    "ADMIN_INVITATION_GMAIL_CONNECTION_ID", "APP_URL"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  Object.assign(process.env, { NODE_ENV: "production", SUPPORT_INBOX_STORE_MODE: "replit-production-only",
    ADMIN_INVITATION_EMAIL_ENABLED: "true", ADMIN_INVITATION_GMAIL_CONNECTION_ID: newConnection,
    APP_URL: "https://example.test" });
  try { await work(new FakeGmail()); }
  finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}
test("explicit outgoing email reuses the verified invitation sender without approving intake or rewriting historical scope", async () => {
  await withExistingProductionSender(async provider => {
    const before = (await pool.query("SELECT * FROM support_mailboxes WHERE id='email:shared'")).rows[0];
    const status = await mailboxStatus(true, provider);
    assert.equal(status.sendReady, true);
    assert.equal(status.readReady, false);
    assert.equal(status.generalReleaseApproved, false);
    assert.equal(status.transactionalPolicy, "allow");
    assert.equal(status.reason, "outgoing_sender_ready");
    assert.equal(await activeMailbox(), null, "readiness must not create a runtime approval");
    const first = await sendAutomatedSupportEmail(customer, "Prueba", "<p>Prueba</p>", undefined,
      "new-explicit-platform-send", { policy: "transactional" }, provider);
    assert.equal(first.state, "accepted");
    const current = (await activeMailbox())!;
    assert.equal(current.connectionId, newConnection);
    assert.equal(current.sendEnabled, true);
    assert.equal(current.readEnabled, false);
    assert.equal(current.roundTripEvidence, null);
    const after = (await pool.query("SELECT * FROM support_mailboxes WHERE id='email:shared'")).rows[0];
    assert.deepEqual(after, before, "existing content, cutoff and label must not change");
    await sendAutomatedSupportEmail(customer, "Prueba", "<p>Prueba</p>", undefined,
      "new-explicit-platform-send", { policy: "transactional" }, provider);
    assert.equal(provider.sends.length, 1, "same explicit intent must not resend");
    await assert.rejects(syncSupportInbox(provider));
    assert.equal(provider.queries.length, 0);
    assert.equal(provider.bodiesFetched.length, 0);
  });
});
test("reusing the platform sender preserves binding checks, migration pause and explicit runtime policies", async () => {
  await withExistingProductionSender(async provider => {
    provider.primary = "unapproved@example.test";
    assert.equal((await mailboxStatus(true, provider)).sendReady, false);
    await assert.rejects(sendAutomatedSupportEmail(customer, "Prueba", "Prueba", undefined,
      "wrong-platform-account", { policy: "transactional" }, provider), { code: "WRONG_MAILBOX" });
    assert.equal(await activeMailbox(), null);
    provider.primary = SUPPORT_MAILBOX;
    provider.binding = OLD_GMAIL_CONNECTION;
    assert.equal((await mailboxStatus(true, provider)).reason, "connection_changed");
    await assert.rejects(sendAutomatedSupportEmail(customer, "Prueba", "Prueba", undefined,
      "wrong-platform-binding", { policy: "transactional" }, provider), { code: "CONNECTION_CHANGED" });
    provider.binding = newConnection;
    process.env.MIGRATION_MODE = "true";
    try {
      assert.equal((await mailboxStatus(true, provider)).sendReady, false);
      await assert.rejects(sendAutomatedSupportEmail(customer, "Prueba", "Prueba", undefined,
        "paused-platform-sender", { policy: "transactional" }, provider), /paused/);
      assert.equal(await activeMailbox(), null);
    } finally { process.env.MIGRATION_MODE = "false"; }
    await pool.query(`INSERT INTO support_mailboxes(
      id,address,sender_name,connection_id,environment,cutoff,approved_by,approval_digest,verified_at)
      SELECT 'email:production',address,sender_name,$1,'production',cutoff,'owner','explicit-pause',now()
      FROM support_mailboxes WHERE id='email:shared'`, [newConnection]);
    assert.equal((await mailboxStatus(true, provider)).sendReady, false);
    await assert.rejects(sendAutomatedSupportEmail(customer, "Prueba", "Prueba", undefined,
      "explicit-pause-retained", { policy: "transactional" }, provider), { code: "OUTBOUND_PAUSED" });
    assert.equal(provider.sends.length, 0);
  });
});
test("human sends reuse the approved platform sender but new approval cannot replay retained send intents", async () => {
  await withExistingProductionSender(async provider => {
    await sendStaffEmail({ to: [customer], subject: "Atención", body: "Mensaje explícito", attachments: [] },
      "new-human-platform-send", "production:fixture-owner", undefined, provider);
    assert.equal(provider.sends.length, 1);
    assert.equal((await activeMailbox())!.readEnabled, false);
    await pool.query("UPDATE support_email_messages SET state='pending' WHERE dispatch_environment='production'");
    await pool.query("DELETE FROM support_mailboxes WHERE id='email:production'");
    await assert.rejects(sendStaffEmail({ to: [customer], subject: "Atención", body: "Mensaje explícito", attachments: [] },
      "new-human-platform-send", "production:fixture-owner", undefined, provider), { code: "OLD_INTENT_DENIED" });
    assert.equal(provider.sends.length, 1);
    assert.equal(await activeMailbox(), null, "failed reuse rolls back mailbox initialization");
  });
});
test("out-of-scope staff requests cannot initialize a sender or construct a provider", async () => {
  await withExistingProductionSender(async () => {
    const { rows: [ticket] } = await pool.query(`INSERT INTO support_tickets(mailbox_id,subject,participants)
      VALUES('email:shared','Private','["customer@example.test"]') RETURNING id`);
    await assert.rejects(sendStaffEmail(
      { to: [customer], cc: [], body: "Must not send", parentId: randomUUID(), mode: "reply", attachments: [] },
      "unauthorized-platform-send", "production:fixture-owner", ticket.id,
      () => { throw Error("Provider must remain lazy"); },
      () => { throw new InboxError("NOT_FOUND", "Conversation not found", 404); }), { code: "NOT_FOUND" });
    assert.equal(await activeMailbox(), null);
  });
});
test("business delivery-storage restrictions remain a separate blocker and never trigger a provider send", async () => {
  await withExistingProductionSender(async provider => {
    const options = pool.options.options;
    const setBusinessReadOnly = async (enabled: boolean) => {
      const clients = await Promise.all(Array.from({ length: Math.max(pool.totalCount, 1) }, () => pool.connect()));
      try {
        for (const client of clients)
          await client.query(`SET default_transaction_read_only=${enabled ? "on" : "off"}`);
      } finally { for (const client of clients) client.release(); }
    };
    try {
      pool.options.options = "-c default_transaction_read_only=on";
      await setBusinessReadOnly(true);
      await assert.rejects(sendAutomatedSupportEmail(customer, "Prueba", "Prueba", undefined,
        "restricted-delivery-storage", { policy: "transactional" }, provider),
      { code: "EMAIL_DELIVERY_STORAGE_RESTRICTED" });
      assert.equal(provider.sends.length, 0);
      assert.equal((await mailboxStatus(true, provider)).storeReady, true);
      assert.equal((await pool.query("SHOW default_transaction_read_only")).rows[0].default_transaction_read_only, "on");
    } finally {
      pool.options.options = options;
      await setBusinessReadOnly(false);
    }
  });
});
test("accepted Gmail send followed by permission failure stays uncertain, not a pre-dispatch restriction", async () => {
  await withExistingProductionSender(async provider => {
    await pool.query(`CREATE FUNCTION fixture_late_permission() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.state='accepted' THEN RAISE EXCEPTION 'private fixture' USING ERRCODE='42501'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER fixture_late_permission BEFORE UPDATE ON delivery_operations FOR EACH ROW EXECUTE FUNCTION fixture_late_permission()`);
    try {
      await assert.rejects(sendAutomatedSupportEmail(customer, "Prueba tardía", "Prueba tardía", undefined,
        "late-delivery-storage", { policy: "transactional" }, provider), (error: any) => {
        assert.notEqual(error.code, "EMAIL_DELIVERY_STORAGE_RESTRICTED");
        assert.equal(error.code, "42501");
        return true;
      });
      assert.equal(provider.sends.length, 1, "provider accepted before persistence failed");
      assert.equal((await pool.query("SELECT state FROM delivery_operations WHERE provider='gmail'")).rows[0].state, "review");
      await assert.rejects(sendAutomatedSupportEmail(customer, "Prueba tardía", "Prueba tardía", undefined,
        "late-delivery-storage", { policy: "transactional" }, provider));
      assert.equal(provider.sends.length, 1, "uncertainty must not redispatch");
    } finally {
      await pool.query("DROP TRIGGER fixture_late_permission ON delivery_operations; DROP FUNCTION fixture_late_permission()");
    }
  });
});
test("mailbox authorization failure is pre-dispatch but a Gmail send rejection is definitive", async () => {
  const { isBeforeProviderDispatch, DefinitiveRejection } = await import("./durableDelivery");
  await withExistingProductionSender(async provider => {
    provider.profile = async () => { throw new InboxError("PROVIDER_PERMISSION", "private authorization", 403); };
    await assert.rejects(sendAutomatedSupportEmail(customer, "Autorización", "Autorización", undefined,
      "test-profile-permission", { policy: "transactional" }, provider), error => {
      assert.equal(isBeforeProviderDispatch(error), true);
      return true;
    });
    assert.equal(provider.sends.length, 0);
  });
  await withExistingProductionSender(async provider => {
    provider.sendError = new InboxError("PROVIDER_PERMISSION", "private rejection", 403);
    await assert.rejects(sendAutomatedSupportEmail(customer, "Rechazo", "Rechazo", undefined,
      "test-provider-rejected", { policy: "transactional" }, provider), error => {
      assert.ok(error instanceof DefinitiveRejection);
      assert.equal(isBeforeProviderDispatch(error), false);
      return true;
    });
    assert.equal(provider.sends.length, 1);
  });
});
async function importedTicket(p: FakeGmail) {
  await syncSupportInbox(p);
  return (await pool.query("SELECT * FROM support_tickets ORDER BY updated_at LIMIT 1")).rows[0];
}
async function recipientPreview(ticketId: string, mode: "reply" | "replyAll" = "reply") {
  return mailboxTransaction(async (c, m) => replyRecipients(c, m!, ticketId, mode));
}
test("prelaunch mode blocks intake, automated sends and activation despite stale enabled mailbox rows", async () => {
  const prior = process.env.SUPPORT_INBOX_STORE_MODE;
  process.env.SUPPORT_INBOX_STORE_MODE = "replit-development";
  try {
    const p = new FakeGmail(); p.add("prelaunch-must-not-import");
    const status = await mailboxStatus(true);
    assert.equal(status.readReady, false);
    assert.equal(status.sendReady, false);
    assert.equal(status.reason, "prelaunch_paused");
    await assert.rejects(syncSupportInbox(p), { code: "PRELAUNCH_PAUSED" });
    await assert.rejects(sendAutomatedSupportEmail(customer, "Prelaunch", "<p>Must not send</p>",
      undefined, "prelaunch_blocked_intent", { policy: "transactional" }, p), { code: "PRELAUNCH_PAUSED" });
    await assert.rejects(activateMailbox({ generation: 1, readEnabled: true, sendEnabled: true }, staffId, p),
      { code: "PRELAUNCH_PAUSED" });
    assert.equal(p.sends.length, 0);
    assert.equal(p.queries.length, 0);
    assert.equal(p.bodiesFetched.length, 0);
    assert.equal((await pool.query("SELECT count(*)::int n FROM support_email_messages")).rows[0].n, 0);
  } finally {
    if (prior === undefined) delete process.env.SUPPORT_INBOX_STORE_MODE;
    else process.env.SUPPORT_INBOX_STORE_MODE = prior;
  }
});
test("approved identity is fenced by primary account and singleton connection, without old fallback", async () => {
  const p = new FakeGmail(), mailbox = (await activeMailbox())!;
  p.binding = OLD_GMAIL_CONNECTION;
  await assert.rejects(verifyBoundProvider(mailbox, p), { code: "CONNECTION_CHANGED" });
  p.binding = newConnection; p.primary = "employee@example.test";
  await assert.rejects(syncSupportInbox(p), { code: "WRONG_MAILBOX" });
  assert.equal(p.bodiesFetched.length, 0);
  assert.equal((await mailboxStatus()).identityVerified, false);
  assert.equal((await mailboxStatus()).sendReady, false);
});
test("mailbox intake checks exact cutoff, primary recipients, label and read state without fetching unrelated bodies", async () => {
  const p = new FakeGmail();
  p.add("fresh"); p.add("old", { at: Date.now() - 2 * 3600_000 });
  p.add("other", { to: "personal@example.test" }); p.add("spam", { labels: ["SPAM"] }); p.add("draft", { labels: ["DRAFT"] });
  await importedTicket(p);
  assert.deepEqual(p.bodiesFetched, ["fresh"]);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM support_email_messages")).rows[0].n, 1);
  assert.match(p.queries[0], /after:\d+/);
  const m = (await activeMailbox())!;
  assert.equal(intakeAllowed(p.messages.get("old")!, m), false);
  await pool.query("UPDATE support_mailboxes SET label_id='Label_support',history_id=NULL,bootstrap_history_id=NULL");
  p.add("nolabel"); p.add("label", { labels: ["Label_support"] });
  await syncSupportInbox(p);
  assert.ok(p.bodiesFetched.includes("label"));
  assert.ok(!p.bodiesFetched.includes("nolabel"));
});
test("same address and subject do not merge different provider threads; duplicate customer refresh does not reopen", async () => {
  const p = new FakeGmail(); p.add("one"); p.add("two");
  await syncSupportInbox(p);
  assert.equal((await pool.query("SELECT count(*)::int n FROM support_tickets")).rows[0].n, 2);
  await pool.query("UPDATE support_tickets SET status='resolved'");
  p.historyPage = { historyId: "h3", history: [{ messagesAdded: [{ message: { id: "one" } }] }] };
  await syncSupportInbox(p);
  assert.equal((await pool.query("SELECT count(*)::int n FROM support_tickets WHERE status='resolved'")).rows[0].n, 2);
  p.add("three", { thread: "thread-one" });
  p.historyPage = { historyId: "h4", history: [{ messagesAdded: [{ message: { id: "three" } }] }] };
  await syncSupportInbox(p);
  assert.equal((await pool.query("SELECT status FROM support_tickets WHERE provider_thread_id='thread-one'")).rows[0].status, "open");
});
test("automated send, customer reply and human reply share provider identity; native Gmail sends deduplicate", async () => {
  const p = new FakeGmail();
  const system = await sendAutomatedSupportEmail(customer, "Preserved subject", "<b>Fixture notice</b>", undefined, "fixture-automated", { policy: "transactional" }, p);
  assert.equal(system.origin, "system"); assert.equal(system.state, "accepted");
  p.add("customer-reply", { thread: "thread-sent-1", subject: "Preserved subject" });
  await syncSupportInbox(p);
  const preview = await recipientPreview(system.ticketId);
  const input = { body: "Fixture staff answer", mode: "reply", to: preview.to, cc: preview.cc, parentId: preview.parentId, attachments: [] };
  const human = await sendStaffEmail(input, "fixture-human-intent", staffId, system.ticketId, p);
  assert.equal(human.origin, "human"); assert.equal(p.sends[1].threadId, "thread-sent-1");
  const parsed = await simpleParser(Buffer.from(p.sends[1].raw, "base64url"));
  assert.equal(parsed.from?.value[0].address, SUPPORT_MAILBOX);
  assert.equal(parsed.from?.value[0].name, SUPPORT_SENDER_NAME);
  assert.equal(parsed.replyTo?.value[0].address, SUPPORT_MAILBOX);
  assert.equal(parsed.subject, "Preserved subject");
  assert.equal(parsed.inReplyTo, "<customer-reply@example.test>");
  assert.ok(parsed.references?.includes("<customer-reply@example.test>"));
  const repeat = await sendStaffEmail(input, "fixture-human-intent", staffId, system.ticketId, p);
  assert.equal(repeat.id, human.id); assert.equal(p.sends.length, 2);
  p.add("outside", { thread: "thread-sent-1", from: SUPPORT_MAILBOX, to: customer, labels: ["SENT"] });
  p.historyPage = { historyId: "h4", history: [{ messagesAdded: ["sent-1", "sent-2", "outside"].map(id => ({ message: { id } })) }] };
  await syncSupportInbox(p); await syncSupportInbox(p);
  const rows = (await pool.query("SELECT origin FROM support_email_messages WHERE ticket_id=$1", [system.ticketId])).rows;
  assert.deepEqual(rows.map(x => x.origin).sort(), ["customer", "human", "mailbox", "system"]);
  // A recorded round-trip unlocks the owner evidence action, not recipient
  // delivery claims or automatic/general sending approval.
  const status = await mailboxStatus();
  assert.equal(status.roundTripVerified, true);
  assert.equal(status.generalReleaseApproved, false);
  assert.equal(status.controlledRecipient, customer);
});
test("outgoing services live: verified mailbox reports email ready and a new email to the test recipient sends through the injected provider", async () => {
  const { emailService, notificationsService } = await import("./serviceReadiness");
  const { migrationModeEnabled } = await import("../migrationSafety");
  assert.equal(migrationModeEnabled(), false);
  const status = await mailboxStatus();
  const email = emailService(status, "present");
  assert.equal(email.state, "ready");
  assert.equal(email.reason, "email_controlled_recipient");
  // Notifications stay behind the separate general release while test-only.
  assert.equal(notificationsService(email, status).state, "needs_setup");
  const p = new FakeGmail();
  const input = { body: "Owner self-test", to: [customer], subject: "Prueba de envío", attachments: [] };
  const sent = await sendStaffEmail(input, "fixture-owner-self-test", staffId, undefined, p);
  assert.equal(sent.state, "accepted");
  assert.equal(p.sends.length, 1);
  const parsed = await simpleParser(Buffer.from(p.sends[0].raw, "base64url"));
  assert.equal(parsed.from?.value[0].address, SUPPORT_MAILBOX);
  assert.equal((parsed.to as any)?.value[0].address, customer);
  // Duplicate protection still holds with outgoing services live.
  const repeat = await sendStaffEmail(input, "fixture-owner-self-test", staffId, undefined, p);
  assert.equal(repeat.id, sent.id); assert.equal(p.sends.length, 1);
  // Turning sending off is reported plainly as turned off, not as a failure.
  await pool.query("UPDATE support_mailboxes SET send_enabled=false");
  const off = emailService(await mailboxStatus(), "present");
  assert.equal(off.state, "turned_off");
  assert.equal(off.reason, "sending_approval_required");
});

test("internal quote tests enforce the historical source cutoff without linking customer activity", async () => {
  const p = new FakeGmail(), id = randomUUID();
  await pool.query(`INSERT INTO quotes(id,from_address,to_address,home_size,service_mode,created_at)
    VALUES($1,'Fixture origin','Fixture destination','studio','general_point_to_point',now()-interval '2 hours')`, [id]);
  await assert.rejects(sendAutomatedSupportEmail(customer, "[PRUEBA] Historical source", "<p>Fixture</p>", undefined,
    `quote-test-cutoff-${id}`, { policy: "transactional", templateKey: "quote_pdf_test", sourceQuoteId: id }, p),
    { code: "HISTORICAL_SOURCE_DENIED" });
  assert.equal(p.sends.length, 0);
  assert.equal((await pool.query("SELECT count(*)::int n FROM support_tickets WHERE quote_id=$1", [id])).rows[0].n, 0);
  assert.equal((await pool.query("SELECT count(*)::int n FROM support_email_messages WHERE template_key='quote_pdf_test'")).rows[0].n, 0);
});

test("recipient preview uses customer Reply-To, excludes self and checks changes; private notes never enter raw MIME", async () => {
  const p = new FakeGmail(); p.add("replyto", { replyTo: customer });
  const ticket = await importedTicket(p);
  const all = await recipientPreview(ticket.id, "replyAll");
  assert.deepEqual(all.to, [customer]); assert.deepEqual(all.cc, ["cc@example.test"]);
  await pool.query("UPDATE support_mailboxes SET activation_recipient=NULL");
  await pool.query("INSERT INTO support_private_notes(ticket_id,actor_id,body) VALUES($1,$2,'SECRET INTERNAL NOTE')", [ticket.id, staffId]);
  await assert.rejects(sendStaffEmail({ body: "Safe", mode: "replyAll", to: ["attacker@example.test"], cc: all.cc,
    parentId: all.parentId }, "fixture-bad-recipients", staffId, ticket.id, p), { code: "RECIPIENT_PREVIEW_CHANGED" });
  await sendStaffEmail({ body: "Safe", mode: "replyAll", to: all.to, cc: all.cc, parentId: all.parentId },
    "fixture-safe-reply", staffId, ticket.id, p);
  assert.ok(!Buffer.from(p.sends[0].raw, "base64url").toString().includes("SECRET INTERNAL NOTE"));
  assert.equal((await pool.query("SELECT human_takeover FROM support_tickets WHERE id=$1", [ticket.id])).rows[0].human_takeover, true);
});
test("persisted handoff blocks conversational automation including stored intents; transactional policy is separate", async () => {
  const p = new FakeGmail(); p.add("takeover");
  const ticket = await importedTicket(p);
  await pool.query("UPDATE support_tickets SET human_takeover=true WHERE id=$1", [ticket.id]);
  await assert.rejects(sendAutomatedSupportEmail(customer, "Conversation", "Hello", undefined, "fixture-conversational",
    { policy: "conversational", ticketId: ticket.id }, p), { code: "HUMAN_TAKEOVER" });
  assert.equal(p.sends.length, 0);
  assert.equal((await pool.query("SELECT state FROM support_email_messages WHERE origin='system'")).rows[0].state, "cancelled");
  await sendAutomatedSupportEmail(customer, "Receipt", "Mandatory", undefined, "fixture-mandatory", { policy: "transactional" }, p);
  assert.equal(p.sends.length, 1);
  await pool.query("UPDATE support_mailboxes SET transactional_policy='pause'");
  await assert.rejects(sendAutomatedSupportEmail(customer, "Another receipt", "Mandatory", undefined, "fixture-paused",
    { policy: "transactional" }, p), { code: "TRANSACTIONAL_POLICY_PAUSED" });
  assert.equal(p.sends.length, 1);
});
test("ambiguous send is review; same stable legacy identity cannot send again; exact SENT evidence recovers", async () => {
  const p = new FakeGmail(); p.sendError = new Error("fixture socket outcome unknown");
  await assert.rejects(sendAutomatedSupportEmail(customer, "Unknown", "Fixture", undefined, undefined, { policy: "transactional" }, p));
  const { rows: [message] } = await pool.query("SELECT * FROM support_email_messages WHERE origin='system'");
  assert.equal(message.state, "review");
  p.sendError = undefined;
  await assert.rejects(sendAutomatedSupportEmail(customer, "Unknown", "Fixture", undefined, undefined, { policy: "transactional" }, p), { code: "SEND_REVIEW_REQUIRED" });
  assert.equal(p.sends.length, 1);
  // Provider fixtures represent real provider evidence, not a guessed delivery.
  const parsed = await parseProviderRaw(p.sends[0].raw);
  p.messages.set("recovered", { id: "recovered", threadId: "recovered-thread", internalDate: String(Date.now()),
    raw: p.sends[0].raw, labelIds: ["SENT"], payload: { headers: [{ name: "From", value: SUPPORT_MAILBOX }, { name: "To", value: customer }] } });
  await syncSupportInbox(p);
  assert.equal((await pool.query("SELECT state FROM support_email_messages WHERE id=$1", [message.id])).rows[0].state, "accepted");
  assert.equal(parsed.rfcMessageId, message.rfc_message_id);
  assert.equal((await pool.query("SELECT state FROM delivery_operations WHERE key=$1", [message.intent_key])).rows[0].state, "accepted");
});
test("uncertain human replies cannot be duplicated with a fresh intent or changed context", async () => {
  const p = new FakeGmail(); p.add("human-uncertainty");
  const ticket = await importedTicket(p);
  const preview = await recipientPreview(ticket.id);
  const input = { body: "Con gusto revisamos tu solicitud.", mode: "reply", to: preview.to, cc: preview.cc, parentId: preview.parentId, attachments: [] };
  p.sendError = new Error("fixture ambiguous acceptance");
  await assert.rejects(sendStaffEmail(input, "human_uncertain_intent", staffId, ticket.id, p));
  assert.equal(p.sends.length, 1);
  const held = (await pool.query("SELECT * FROM support_email_messages WHERE origin='human'")).rows[0];
  assert.equal(held.state, "review");
  await assert.rejects(sendStaffEmail(input, "human_fresh_context_intent", staffId, ticket.id, p), { code: "SEND_REVIEW_REQUIRED" });
  await assert.rejects(sendStaffEmail(input, "human_uncertain_intent", staffId, ticket.id, p), { code: "SEND_REVIEW_REQUIRED" });
  assert.equal(p.sends.length, 1);
  assert.equal((await pool.query("SELECT count(*) FROM support_email_messages WHERE origin='human'")).rows[0].count, "1");
});
test("accepted provider/local timeline write failure parks review and cannot replay", async () => {
  const p = new FakeGmail();
  await pool.query(`CREATE FUNCTION fixture_timeline_failure() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.state='accepted' THEN RAISE EXCEPTION 'fixture'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER fixture_timeline_failure BEFORE UPDATE ON support_email_messages FOR EACH ROW EXECUTE FUNCTION fixture_timeline_failure()`);
  try {
    await assert.rejects(sendAutomatedSupportEmail(customer, "Local fail", "Fixture", undefined, "fixture-local-fail", { policy: "transactional" }, p));
    await assert.rejects(sendAutomatedSupportEmail(customer, "Local fail", "Fixture", undefined, "fixture-local-fail", { policy: "transactional" }, p));
    assert.equal(p.sends.length, 1);
    assert.equal((await pool.query("SELECT state FROM support_email_messages")).rows[0].state, "review");
  } finally {
    await pool.query("DROP TRIGGER fixture_timeline_failure ON support_email_messages; DROP FUNCTION fixture_timeline_failure()");
  }
  await syncSupportInbox(p);
  assert.equal((await pool.query("SELECT state FROM support_email_messages")).rows[0].state, "accepted");
});
test("expired cursor resets to scoped cutoff, paginated bootstrap survives restart and rate limits back off", async () => {
  const p = new FakeGmail(); p.add("page1"); p.add("page2");
  p.listPage = { messages: [{ id: "page1" }], nextPageToken: "next-page" };
  assert.equal((await syncSupportInbox(p)).state, "more");
  assert.equal((await activeMailbox())!.pageToken, "next-page");
  assert.equal((await activeMailbox())!.bootstrapHistoryId, "h1");
  p.listPage = { messages: [{ id: "page2" }] };
  await syncSupportInbox(p);
  assert.equal((await activeMailbox())!.historyId, "h1");
  p.error = new InboxError("CURSOR_EXPIRED", "fixture", 404);
  assert.equal((await syncSupportInbox(p)).state, "scoped_resync_required");
  assert.equal((await activeMailbox())!.historyId, null);
  p.error = new InboxError("RATE_LIMITED", "fixture", 429);
  await assert.rejects(syncSupportInbox(p));
  assert.ok((await activeMailbox())!.retryAt);
  assert.equal((await syncSupportInbox(p)).state, "backoff");
  assert.ok(intakeQuery((await activeMailbox())!).includes(SUPPORT_MAILBOX));
});
test("read intake remains paused independently of send readiness", async () => {
  const p = new FakeGmail(); p.add("paused");
  await pool.query("UPDATE support_mailboxes SET read_enabled=false");
  await assert.rejects(syncSupportInbox(p), { code: "INTAKE_PAUSED" });
  assert.equal(p.bodiesFetched.length, 0);
  assert.equal((await mailboxStatus()).sendReady, true);
});
test("saved identity cannot report readiness when canonical mailbox identity or scope differs", async () => {
  await pool.query("UPDATE support_mailboxes SET address='wrong@example.test' WHERE id='email:shared'");
  const status = await mailboxStatus();
  assert.equal(status.storeReady, true);
  assert.equal(status.readReady, false);
  assert.equal(status.sendReady, false);
  assert.equal(status.reason, "shared_scope_conflict");
});
test("automated staff CC preserves controlled-recipient protection and durable exact-content deduplication", async () => {
  const p = new FakeGmail(), cc = ["manager@example.test", customer];
  await assert.rejects(sendAutomatedSupportEmail(customer, "Staff status", "<p>Reviewed status</p>", undefined,
    "fixture-staff-cc", { policy: "conversational", cc }, p), { code: "CONTROLLED_TEST_ONLY" });
  assert.equal(p.sends.length, 0);
  await pool.query("UPDATE support_mailboxes SET activation_recipient=NULL");
  await sendAutomatedSupportEmail(customer, "Staff status", "<p>Reviewed status</p>", undefined,
    "fixture-staff-cc", { policy: "conversational", cc }, p);
  await sendAutomatedSupportEmail(customer, "Staff status", "<p>Reviewed status</p>", undefined,
    "fixture-staff-cc", { policy: "conversational", cc }, p);
  assert.equal(p.sends.length, 1);
  const parsed = await simpleParser(Buffer.from(p.sends[0].raw, "base64url"));
  assert.match(JSON.stringify(parsed.cc), /manager@example\.test/);
  assert.doesNotMatch(JSON.stringify(parsed.cc), /customer@example\.test/);
});
test("controlled recipient, new-account switch, operation fencing, generation and rollback never replay old mail", async () => {
  const p = new FakeGmail();
  await pool.query("INSERT INTO delivery_operations(key,provider,payload_hash,state) VALUES($1,'gmail','fixture','pending')", [`gmail:${fingerprint("fixture-old")}`]);
  await assert.rejects(sendAutomatedSupportEmail(customer, "Old", "Fixture", undefined, "fixture-old", { policy: "transactional" }, p), { code: "OLD_INTENT_DENIED" });
  await assert.rejects(sendAutomatedSupportEmail("other@example.test", "Wrong test", "Fixture", undefined, "fixture-recipient", { policy: "transactional" }, p), { code: "CONTROLLED_TEST_ONLY" });
  const base = { connectionId: newConnection, cutoff: (await activeMailbox())!.cutoff.toISOString(),
    affectedBindings: [{ app: "fixture-app", environment: "development" }], sharingEvidence: "Fixture evidence of app-only binding review",
    bindingIsolationVerified: true };
  await assert.rejects(createSwitchPreview({ ...base, connectionId: OLD_GMAIL_CONNECTION }, staffId), { code: "OLD_CONNECTION_DENIED" });
  await assert.rejects(createSwitchPreview({ ...base, cutoff: new Date(Date.now() - 60_000).toISOString() }, staffId), { code: "FRESH_CUTOFF_REQUIRED" });
  const preview = await createSwitchPreview(base, staffId);
  assert.ok(preview.oldOperations.some(x => x.state === "pending"));
  await pauseMailbox(staffId);
  await assert.rejects(applySwitch({ previewId: preview.id, digest: preview.digest, impactApproved: true }, randomUUID(), p), { code: "PREVIEW_EXPIRED" });
  await applySwitch({ previewId: preview.id, digest: preview.digest, impactApproved: true }, staffId, p);
  const status = await mailboxStatus(true);
  assert.equal(status.generation, 2); assert.equal(status.readEnabled, false); assert.equal(status.sendEnabled, false);
  assert.equal((await pool.query("SELECT state FROM delivery_operations")).rows[0].state, "pending");
  assert.equal(p.sends.length, 0); assert.equal(p.bodiesFetched.length, 0);
  await assert.rejects(activateMailbox({ generation: 1, readEnabled: true, sendEnabled: true,
    transactionalPolicy: "allow", controlledRecipient: customer, approvalConfirmed: true }, staffId, p), { code: "STALE_APPROVAL" });
});
test("HTML is inert plaintext, MIME uses primary identity, headers and attachment limits reject unsafe input", async () => {
  const p = new FakeGmail(); p.add("html", { html: `<script>alert(1)</script><style>secret</style><p>Hello</p><img src="https://tracker.invalid/pixel">` });
  await importedTicket(p);
  const { rows: [message] } = await pool.query("SELECT * FROM support_email_messages");
  assert.equal(message.body, "Hello");
  assert.throws(() => validateAttachments([{ filename: "../bad", mimeType: "application/pdf", data: "eA==" }]));
  assert.throws(() => validateAttachments([{ filename: "bad.pdf", mimeType: "application/pdf", data: "eA==" }]));
  assert.throws(() => validateAttachments([{ filename: "big.txt", mimeType: "text/plain", data: Buffer.alloc(5 * 1024 * 1024 + 1, 65).toString("base64") }]));
  await assert.rejects(buildMime({ to: [customer + "\r\nBcc: stolen@example.test"], cc: [], subject: "Safe", body: "Safe",
    messageId: "<fixture@example.test>", references: [], attachments: [] }));
  await assert.rejects(buildMime({ to: [customer], cc: [], subject: "Injected\r\nFrom: wrong", body: "Safe",
    messageId: "<fixture@example.test>", references: [], attachments: [] }));
});
test("mailbox lock prevents overlapping send/sync/switch and releases after failure", async () => {
  const p = new FakeGmail();
  let entered!: () => void, release!: () => void;
  const ready = new Promise<void>(r => { entered = r; }), gate = new Promise<void>(r => { release = r; });
  const locked = mailboxTransaction(async () => { entered(); await gate; });
  await ready;
  const reads = await Promise.all(Array.from({ length: 4 }, () => mailboxRead(async (_c, m) => m.id)));
  assert.deepEqual(reads, Array(4).fill("email:shared"));
  await assert.rejects(syncSupportInbox(p), { code: "MAILBOX_BUSY" });
  await assert.rejects(pauseMailbox(staffId), { code: "MAILBOX_BUSY" });
  await assert.rejects(sendAutomatedSupportEmail(customer, "Overlap", "Fixture", undefined, "fixture-overlap", { policy: "transactional" }, p), { code: "MAILBOX_BUSY" });
  release(); await locked;
  await pauseMailbox(staffId);
  assert.equal(p.sends.length, 0);
});
test("all content, attachment, reply, assignment and notes routes deny customers, missing identity and restricted admins", async () => {
  const ordinary = randomUUID(), restricted = randomUUID(), comms = randomUUID();
  for (const [uid, role] of [[ordinary, "client"], [restricted, "accounting"], [comms, "customer_service"]]) {
    await pool.query("INSERT INTO users(id,email,password,is_active,full_name) VALUES($1,$2,'fixture',true,'Fixture')", [uid, `${uid}@example.test`]);
    await pool.query("INSERT INTO user_roles(user_id,role,is_active) VALUES($1,$2,true)", [uid, role]);
  }
  await pool.query(`INSERT INTO platform_role_modules(role_id,module_key)
    SELECT id,'action:communications:manage' FROM platform_roles WHERE slug='customer_service'
    ON CONFLICT DO NOTHING`);
  const p = new FakeGmail(); p.add("permission"); const ticket = await importedTicket(p);
  const app = express();
  // This is an isolated test server, not a route or bypass installed in the app.
  app.use(express.json());
  app.use((req, _res, next) => { (req as any).clerkLocalUserId = req.get("x-fixture-user"); next(); });
  app.use("/api", registerSupportInboxRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(r => server.once("listening", r));
  const root = `http://127.0.0.1:${(server.address() as any).port}/api/admin/email-inbox`;
  try {
    for (const user of [null, ordinary, restricted]) {
      for (const [method, path, body] of [
        ["GET", "/tickets", null], ["GET", `/tickets/${ticket.id}`, null],
        ["GET", `/messages/${randomUUID()}/attachments/${randomUUID()}`, null],
        ["POST", `/tickets/${ticket.id}/notes`, { body: "Private" }],
        ["PATCH", `/tickets/${ticket.id}`, { status: "resolved" }],
        ["POST", `/tickets/${ticket.id}/reply`, {}],
      ] as const) {
        const response = await fetch(root + path, { method, headers: { ...(user ? { "x-fixture-user": user } : {}),
          "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
        assert.equal(response.status, user ? 403 : 401, `${method} ${path} must deny ${user}`);
        assert.ok(!(await response.text()).includes("Fixture reply"));
      }
    }
    const authorized = await fetch(root + `/tickets/${ticket.id}`, { headers: { "x-fixture-user": comms } });
    assert.equal(authorized.status, 200);
    assert.equal((await authorized.json()).messages[0].body, "Fixture reply");
    const note = await fetch(root + `/tickets/${ticket.id}/notes`, { method: "POST", headers: { "x-fixture-user": comms,
      "Content-Type": "application/json" }, body: JSON.stringify({ body: "Fixture private note" }) });
    assert.equal(note.status, 201);
    const status = await fetch(root + "/status", { headers: { "x-fixture-user": comms } });
    assert.equal((await status.json()).ownerCanConfigure, false);
    const switchDenied = await fetch(root + "/switch-preview", { method: "POST", headers: { "x-fixture-user": comms, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(switchDenied.status, 403);
  } finally {
    server.closeAllConnections(); await new Promise<void>(r => server.close(() => r()));
  }
});
test("customer and many-quote service scopes fence search, paging, reads, attachments and every mutation", async () => {
  const { resolveInboxScope, ticketInInboxScope, scopedTicketDto } = await import("./supportInboxScope");
  const owner = randomUUID(), a = randomUUID(), b = randomUUID(), q1 = randomUUID(), q2 = randomUUID(), q3 = randomUUID(), service = randomUUID();
  for (const uid of [owner, a, b]) {
    await pool.query("INSERT INTO users(id,email,is_active,full_name) VALUES($1,$2,true,'Same display name')", [uid, `${uid}@example.test`]);
  }
  await pool.query("INSERT INTO user_roles(user_id,role,is_active) VALUES($1,'super_admin',true)", [owner]);
  for (const [qid, uid] of [[q1, a], [q2, a], [q3, b]]) {
    await pool.query(`INSERT INTO quotes(id,user_id,from_address,to_address,home_size,is_partial,service_mode) VALUES($1,$2,'From','To','small',false,'general_move')`, [qid, uid]);
  }
  await pool.query("INSERT INTO services(id,name,description) VALUES($1,'Fixture service','Fixture')", [service]);
  for (const qid of [q1, q1, q2, q3]) await pool.query("INSERT INTO quote_services(quote_id,service_id) VALUES($1,$2)", [qid, service]);
  const scope = await resolveInboxScope({ customerId: a, serviceId: service }, ["*"]);
  assert.deepEqual(scope.quoteIds!.sort(), [q1, q2].sort(), "deduplicate explicit many-to-many links, exclude another customer");
  await assert.rejects(resolveInboxScope({ customerId: a, quoteId: q3 }, ["*"]), { code: "INBOX_SCOPE_DENIED" });
  for (const context of [{ customerId: a }, { quoteId: q1 }, { serviceId: service }])
    await assert.rejects(resolveInboxScope(context, ["module:communications_inbox"]), { code: "INBOX_SCOPE_DENIED" });
  await assert.rejects(resolveInboxScope({ quoteId: q1, serviceId: service }, ["*"]), { code: "INVALID_SCOPE" });
  const tickets: any[] = [];
  for (let i = 0; i < 28; i++) {
    tickets.push((await pool.query(`INSERT INTO support_tickets(mailbox_id,subject,participants,quote_id,contact_id,link_environment)
      VALUES('email:shared',$1,'["same@example.test"]',$2,$3,'development') RETURNING *`,
      [`Scoped fixture ${i}`, i === 27 ? q2 : q1, a])).rows[0]);
  }
  const p = new FakeGmail(); p.add("outside-scope"); await syncSupportInbox(p);
  const outside = (await pool.query("SELECT * FROM support_tickets WHERE provider_thread_id='thread-outside-scope'")).rows[0];
  await pool.query("UPDATE support_tickets SET quote_id=$2,contact_id=$3,link_environment='development',subject='Secret other customer' WHERE id=$1", [outside.id, q3, b]);
  const message = (await pool.query("SELECT * FROM support_email_messages WHERE ticket_id=$1", [outside.id])).rows[0];
  const attachmentId = randomUUID();
  await pool.query("UPDATE support_email_messages SET attachments=$2 WHERE id=$1", [message.id, JSON.stringify([{ id: attachmentId, filename: "private.txt", downloadable: true, data: "cHJpdmF0ZQ==" }])]);
  assert.equal(ticketInInboxScope({ ...tickets[0], contact_id: b }, scope), false);
  assert.equal(ticketInInboxScope({ ...tickets[0], link_environment: "production" }, scope), false);
  const masked = await scopedTicketDto(tickets[0], ["module:communications_inbox"]);
  assert.equal(masked.contactId, null); assert.equal(masked.quoteId, null); assert.equal(masked.customer, null);
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { (req as any).clerkLocalUserId = owner; next(); });
  app.use("/api", registerSupportInboxRouter(() => { throw Error("Scoped tests must not contact Gmail"); }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const root = `http://127.0.0.1:${(server.address() as any).port}/api/admin/email-inbox`;
  const params = new URLSearchParams({ customerId: a, serviceId: service });
  const call = (path: string, method = "GET", body?: object) => fetch(`${root}${path}${path.includes("?") ? "&" : "?"}${params}`, {
    method, headers: { "Content-Type": "application/json", "Idempotency-Key": "fixture_scoped_reply" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  try {
    const first = await call("/tickets");
    assert.equal(first.status, 200);
    const page = await first.json();
    assert.equal(page.tickets.length, 25); assert.equal(page.hasMore, true);
    const second = await (await call("/tickets?offset=25")).json();
    assert.equal(second.tickets.length, 3); assert.equal(second.hasMore, false);
    assert.equal(new Set([...page.tickets, ...second.tickets].map(t => t.id)).size, 28);
    assert.equal((await (await call("/tickets?q=Secret")).json()).tickets.length, 0);
    for (const [path, method, body] of [
      [`/tickets/${outside.id}`, "GET", undefined],
      [`/tickets/${outside.id}/recipients`, "GET", undefined],
      [`/tickets/${outside.id}/link-candidates?type=customer&q=Same`, "GET", undefined],
      [`/messages/${message.id}/attachments/${attachmentId}`, "GET", undefined],
      [`/tickets/${outside.id}`, "PATCH", { status: "resolved" }],
      [`/tickets/${outside.id}`, "PATCH", { assignedTo: null }],
      [`/tickets/${outside.id}/notes`, "POST", { body: "Must not escape scope" }],
      [`/tickets/${outside.id}/reply`, "POST", {}],
    ] as const) {
      const response = await call(path, method, body);
      assert.equal(response.status, 404, `${method} ${path}`);
      assert.ok(!(await response.text()).includes("Fixture reply"));
    }
    assert.equal((await call("/tickets", "POST", {})).status, 403);
    const selected = tickets[0].id;
    const candidates = await (await call(`/tickets/${selected}/link-candidates?type=customer&q=Same`)).json();
    assert.deepEqual(candidates.candidates.map((record: any) => record.id), [a]);
    const quoteCandidates = await (await call(`/tickets/${selected}/link-candidates?type=quote&q=small`)).json();
    assert.equal(quoteCandidates.candidates.length, 0);
    assert.equal((await call(`/tickets/${selected}`, "PATCH", { contactId: b })).status, 409);
    assert.equal((await call(`/tickets/${selected}`, "PATCH", { quoteId: null })).status, 404, "cannot move a scoped conversation out of context");
    assert.equal((await call(`/tickets/${selected}`, "PATCH", { status: "resolved" })).status, 200);
    assert.equal((await call(`/tickets/${selected}/notes`, "POST", { body: "Solo equipo" })).status, 201);
    const detail = await (await call(`/tickets/${selected}`)).json();
    assert.equal(detail.notes[0].body, "Solo equipo");
    assert.equal(detail.messages.length, 0);
    assert.equal(detail.ticket.customer.id, a);
    assert.equal(detail.ticket.quote.id, q1);
    assert.equal((await pool.query("SELECT status FROM support_tickets WHERE id=$1", [outside.id])).rows[0].status, "open");
    assert.equal((await pool.query("SELECT count(*) FROM support_private_notes WHERE ticket_id=$1", [outside.id])).rows[0].count, "0");
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
test("quote customer context includes other quotes and lead profiles, constrains recipients and links new intents customer-wide", async () => {
  const { resolveInboxScope, ticketInInboxScope, inboxCustomerRecipients, assertInboxCustomerRecipients } = await import("./supportInboxScope");
  const a = randomUUID(), b = randomUUID(), q1 = randomUUID(), q2 = randomUUID(), missing = randomUUID();
  await pool.query("INSERT INTO users(id,email,full_name,is_active) VALUES($1,$2,'Unclaimed lead',true),($3,'foreign@example.test','Other customer',true)", [a, customer, b]);
  for (const qid of [q1, q2, missing]) await pool.query(`INSERT INTO quotes(id,lead_customer_id,from_address,to_address,home_size,is_partial,service_mode)
    VALUES($1,$2,'From','To','studio',false,'general_move')`, [qid, qid === missing ? null : a]);
  const permissions = ["module:quotes", "module:communications_inbox", "action:communications_inbox:manage"];
  const scope = await resolveInboxScope({ customerContextQuoteId: q1, customerId: a }, permissions);
  assert.equal(scope.customerId, a);
  assert.equal(scope.quoteIds, null, "quote is context, not a current-quote message filter");
  assert.deepEqual(scope.customerQuoteIds.sort(), [q1, q2].sort());
  await assert.rejects(resolveInboxScope({ customerContextQuoteId: q1, customerId: b }, permissions), { code: "INBOX_SCOPE_DENIED" });
  await assert.rejects(resolveInboxScope({ customerContextQuoteId: missing }, permissions), { code: "CUSTOMER_UNRESOLVED" });
  await assert.rejects(resolveInboxScope({ customerContextQuoteId: q1 }, ["module:communications_inbox"]), { code: "INBOX_SCOPE_DENIED" });
  assert.deepEqual(await inboxCustomerRecipients(scope), [customer]);
  await assert.rejects(assertInboxCustomerRecipients(scope, [customer], ["foreign@example.test"]), { code: "CUSTOMER_RECIPIENT_DENIED" });
  await assert.rejects(assertInboxCustomerRecipients(scope, ["foreign@example.test"], []), { code: "CUSTOMER_RECIPIENT_DENIED" });
  const p = new FakeGmail();
  const payload = { to: [customer], subject: "Customer-wide care", body: "Reviewed customer context.", attachments: [] };
  const intent = "fixture-customer-new-email";
  const authorize = (ticket: any) => {
    if (!ticketInInboxScope(ticket, scope)) throw new InboxError("NOT_FOUND", "Out of scope", 404);
  };
  const sendScope = { customerId: a, authorizeRecipients: (to: string[], cc: string[]) => assertInboxCustomerRecipients(scope, to, cc) };
  const first = await sendStaffEmail(payload, intent, staffIdentity(staffId), undefined, p, authorize, sendScope);
  assert.equal(first.state, "accepted");
  const ticket = (await pool.query("SELECT * FROM support_tickets WHERE id=$1", [first.ticketId])).rows[0];
  assert.equal(ticket.contact_id, a);
  assert.equal(ticket.quote_id, null, "context quote never automatically attributes a customer-wide send");
  assert.equal(ticketInInboxScope(ticket, scope), true);
  assert.equal((await sendStaffEmail(payload, intent, staffIdentity(staffId), undefined, p, authorize, sendScope)).id, first.id);
  assert.equal(p.sends.length, 1);
  await assert.rejects(sendStaffEmail({ ...payload, to: ["foreign@example.test"] }, "fixture-foreign-customer-email",
    staffIdentity(staffId), undefined, p, authorize, sendScope), { code: "CUSTOMER_RECIPIENT_DENIED" });
  const owner = randomUUID();
  await pool.query("INSERT INTO users(id,email,is_active) VALUES($1,$2,true)", [owner, `${owner}@example.test`]);
  await pool.query("INSERT INTO user_roles(user_id,role,is_active) VALUES($1,'super_admin',true)", [owner]);
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.clerkLocalUserId = owner; next(); });
  app.use("/api", registerSupportInboxRouter(() => p));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const root = `http://127.0.0.1:${(server.address() as any).port}/api/admin/email-inbox`;
  const query = new URLSearchParams({ customerContextQuoteId: q1, customerId: a });
  const call = (path: string, body?: any) => fetch(`${root}${path}${path.includes("?") ? "&" : "?"}${query}`, {
    method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", "Idempotency-Key": "fixture-customer-route-new" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  try {
    const preview = await call("/customer-recipients");
    assert.equal(preview.status, 200);
    assert.deepEqual((await preview.json()).to, [customer]);
    const sent = await call("/tickets", payload);
    assert.equal(sent.status, 201, await sent.clone().text());
    const message = await sent.json();
    assert.equal((await (await call("/tickets", payload)).json()).id, message.id);
    assert.equal(p.sends.length, 2, "HTTP retries preserve the same provider intent");
    const linked = (await pool.query("SELECT contact_id,quote_id FROM support_tickets WHERE id=$1", [message.ticketId])).rows[0];
    assert.equal(linked.contact_id, a); assert.equal(linked.quote_id, null);
    p.add("fixture-customer-cc", { thread: ticket.provider_thread_id });
    await syncSupportInbox(p);
    assert.equal((await call(`/tickets/${ticket.id}/recipients?mode=replyAll`)).status, 403, "other recipients never escape via scoped reply-all previews");
    const replyPreview = await call(`/tickets/${ticket.id}/recipients`);
    assert.equal(replyPreview.status, 200);
    assert.deepEqual((await replyPreview.json()).to, [customer]);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
  await pool.query("UPDATE users SET email='changed@example.test' WHERE id=$1", [a]);
  assert.equal(ticketInInboxScope(ticket, scope), true, "contact changes retain explicitly linked history");
  assert.deepEqual(await inboxCustomerRecipients(scope), ["changed@example.test"]);
  await assert.rejects(assertInboxCustomerRecipients(scope, [customer], []), { code: "CUSTOMER_RECIPIENT_DENIED" });
  assert.equal((await sendStaffEmail(payload, intent, staffIdentity(staffId), undefined, p, authorize, sendScope)).id, first.id,
    "accepted send remains original evidence after contact changes, never a new dispatch");
  assert.equal(p.sends.length, 2);
  await pool.query("UPDATE quotes SET user_id=$2 WHERE id=$1", [q1, b]);
  await assert.rejects(resolveInboxScope({ customerContextQuoteId: q1, customerId: a }, permissions), { code: "INBOX_SCOPE_DENIED" });
});
test("migration is idempotent and support approvals/content are excluded from restored fresh-launch data", async () => {
  await pool.query(await readFile("migrations/0015_shared_email_inbox.sql", "utf8"));
  await pool.query(await readFile("migrations/0015_shared_email_inbox.sql", "utf8"));
  await pool.query(await readFile("migrations/0016_shared_inbox_environments.sql", "utf8"));
  await pool.query(await readFile("migrations/0016_shared_inbox_environments.sql", "utf8"));
  const { classifyTable } = await import("../../scripts/fresh-launch-policy.mjs");
  for (const table of ["support_mailboxes", "support_tickets", "support_email_messages", "support_private_notes",
    "support_switch_previews", "support_inbox_audit", "support_sync_exclusions", "support_staff", "support_store_identity"])
    assert.equal(classifyTable("public", table), "exclude");
});
test("shared ticket state and takeover survive viewing from production without borrowing development send approval", async () => {
  const p = new FakeGmail(); p.add("shared");
  const ticket = await importedTicket(p);
  const developmentStaff = staffIdentity(staffId);
  await ticketTransaction(async client => {
    await client.query("UPDATE support_tickets SET status='resolved',assigned_to=$2,human_takeover=true WHERE id=$1", [ticket.id, developmentStaff]);
    await client.query("INSERT INTO support_private_notes(ticket_id,actor_id,body) VALUES($1,$2,'Shared private context')", [ticket.id, developmentStaff]);
  });
  const original = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    const detail = await mailboxRead(async (client, mailbox) => ({
      ticket: await ticketForMailbox(client, mailbox, ticket.id, false),
      notes: (await client.query("SELECT body,actor_id FROM support_private_notes WHERE ticket_id=$1", [ticket.id])).rows,
    }));
    assert.equal(detail.ticket.status, "resolved");
    assert.equal(detail.ticket.assigned_to, developmentStaff);
    assert.equal(detail.ticket.human_takeover, true);
    assert.equal(detail.notes[0].body, "Shared private context");
    assert.notEqual(staffIdentity(staffId), developmentStaff, "equal business UUIDs are not equal staff identities");
    assert.equal((await mailboxStatus()).sendReady, false);
    await assert.rejects(sendAutomatedSupportEmail(customer, "No borrowed approval", "Fixture", undefined, "fixture-no-borrow", { policy: "transactional" }, p),
      { code: "MAILBOX_NOT_CONFIGURED" });
    await pool.query(`INSERT INTO support_mailboxes(id,address,sender_name,connection_id,environment,cutoff,
      read_enabled,send_enabled,verified_at,transactional_policy,activation_recipient,approved_by,approval_digest)
      SELECT 'email:production',address,sender_name,connection_id,'production',cutoff,true,true,verified_at,
        transactional_policy,activation_recipient,approved_by,approval_digest FROM support_mailboxes WHERE id='email:development'`);
    await assert.rejects(sendAutomatedSupportEmail(customer, "Persisted across environments", "Fixture", undefined, "fixture-prod-takeover",
      { policy: "conversational", ticketId: ticket.id }, p), { code: "HUMAN_TAKEOVER" });
    await syncSupportInbox(p);
    assert.equal((await pool.query("SELECT count(*)::int n FROM support_email_messages WHERE provider_id='shared'")).rows[0].n, 1);
    assert.equal(p.bodiesFetched.filter(id => id === "shared").length, 1, "second environment deduplicates before body fetch");
    const approved = (await activeMailbox())!;
    await pool.query("UPDATE support_mailboxes SET cutoff=cutoff-interval '1 day' WHERE id='email:production'");
    await assert.rejects(syncSupportInbox(p), { code: "SHARED_SCOPE_CONFLICT" });
    assert.equal(approved.environment, "production");
    assert.equal(p.sends.length, 0);
  } finally { process.env.NODE_ENV = original; }
});
test("environment is trusted only on approved SENT messages; parent identity and mixed-thread ambiguity survive out-of-order sync", async () => {
  const p = new FakeGmail();
  p.add("spoof");
  const forged = p.messages.get("spoof")!;
  forged.raw = Buffer.from(Buffer.from(forged.raw!, "base64url").toString().replace("MIME-Version:", "X-UStorage-Environment: production\r\nMIME-Version:")).toString("base64url");
  await importedTicket(p);
  assert.equal((await pool.query("SELECT source_environment FROM support_email_messages WHERE provider_id='spoof'")).rows[0].source_environment, "unclassified");
  // Customer arrives before an app-tagged parent, then another environment joins.
  const thread = "mixed-authoritative-thread";
  p.add("child-first", { thread });
  const child = p.messages.get("child-first")!;
  child.raw = Buffer.from(Buffer.from(child.raw!, "base64url").toString().replace("MIME-Version:", "In-Reply-To: <source-prod@example.test>\r\nMIME-Version:")).toString("base64url");
  const addSent = async (id: string, environment: string) => {
    const raw = await buildMime({ to: [customer], cc: [], subject: "Mixed", body: "Fixture",
      messageId: `<${id}@example.test>`, references: [], attachments: [], environment });
    p.messages.set(id, { id, threadId: thread, internalDate: String(Date.now()), raw, labelIds: ["SENT"],
      payload: { headers: [{ name: "From", value: SUPPORT_MAILBOX }, { name: "To", value: customer }] } });
  };
  await addSent("source-prod", "production");
  p.add("no-parent", { thread });
  p.historyPage = { historyId: "h3", history: [{ messagesAdded: ["child-first", "source-prod", "no-parent"].map(id => ({ message: { id } })) }] };
  await syncSupportInbox(p);
  assert.deepEqual((await pool.query("SELECT source_environment FROM support_email_messages WHERE provider_id IN ('child-first','no-parent')")).rows.map(r => r.source_environment), ["production", "production"]);
  await addSent("source-dev", "development");
  p.historyPage = { historyId: "h4", history: [{ messagesAdded: [{ message: { id: "source-dev" } }] }] };
  await syncSupportInbox(p);
  const rows = (await pool.query("SELECT provider_id,source_environment FROM support_email_messages WHERE provider_id IN ('child-first','no-parent','source-dev')")).rows;
  assert.equal(rows.find(r => r.provider_id === "child-first").source_environment, "production");
  assert.equal(rows.find(r => r.provider_id === "no-parent").source_environment, "unclassified");
  assert.equal(rows.find(r => r.provider_id === "source-dev").source_environment, "development");
  assert.equal((await pool.query("SELECT count(*)::int n FROM support_tickets WHERE provider_thread_id=$1", [thread])).rows[0].n, 1);
});
test("new generations preserve accepted evidence and never promote prior ambiguous operations", async () => {
  const p = new FakeGmail();
  const accepted = await sendAutomatedSupportEmail(customer, "Stable generation", "Fixture", undefined, "fixture-generations-accepted",
    { policy: "transactional" }, p);
  p.sendError = new Error("fixture ambiguous");
  await assert.rejects(sendAutomatedSupportEmail(customer, "Unknown generation", "Fixture", undefined, "fixture-generations-review",
    { policy: "transactional" }, p));
  await pool.query("UPDATE support_mailboxes SET generation=generation+1 WHERE id='email:development'");
  p.sendError = undefined;
  const same = await sendAutomatedSupportEmail(customer, "Stable generation", "Fixture", undefined, "fixture-generations-accepted",
    { policy: "transactional" }, p);
  assert.equal(same.id, accepted.id);
  await assert.rejects(sendAutomatedSupportEmail(customer, "Unknown generation", "Fixture", undefined, "fixture-generations-review",
    { policy: "transactional" }, p), { code: "OLD_INTENT_DENIED" });
  assert.equal(p.sends.length, 2);
  assert.equal((await pool.query("SELECT count(*)::int n FROM support_email_messages")).rows[0].n, 2);
});
