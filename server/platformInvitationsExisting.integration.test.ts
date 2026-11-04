import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { pool, getAccountDatabase, closeAccountDatabase } from "./db";
import { users, userRoles, adminPermissions, platformRoles, platformRoleModules, supportMailboxes, platformInvitations, activityLogs } from "@shared/schema";
import { SUPPORT_MAILBOX, SUPPORT_SENDER_NAME } from "@shared/emailInbox";
import type { GmailProvider } from "./services/supportGmailProvider";
import { simpleParser } from "mailparser";

// Only disposable fixtures use injected Gmail. No workspace provider credentials
// or real network calls are used. General application writes stay read-only.
assert.equal(process.env.NODE_ENV, "test");
assert.ok(process.env.ISOLATED_TEST_MANIFEST);
process.env.MIGRATION_MODE = "false";
process.env.CLERK_ACCOUNT_MODE = "existing-platform";
process.env.FRESH_LAUNCH_MODE = "false";
process.env.APP_URL = "https://controlled.example.test";
pool.options.options = "-c default_transaction_read_only=on";
const { savePlatformInvitation, sendPlatformInvitation, invitationDelivery } = await import("./platformInvitations");
const { ensureSharedMailbox } = await import("./services/supportInboxRepository");
const { withPlatformInvitationPersistence, platformInvitationInboxWriter,
  platformInvitationOperationWriter } = await import("./services/platformInvitationPersistence");
const { durableDelivery } = await import("./services/durableDelivery");

test("existing-platform sends only the approved invitation through a scoped writer while general writes remain blocked", async t => {
  const database = getAccountDatabase();
  const [owner] = await database.insert(users).values({ email: "controlled-owner@u-storage.com.mx", isActive: true }).returning();
  await database.insert(userRoles).values(["client", "admin", "super_admin"].map(role => ({ userId: owner.id, role })));
  await database.insert(adminPermissions).values({ userId: owner.id, isSuperAdmin: true });
  const [superRole] = await database.select().from(platformRoles).where(eq(platformRoles.slug, "super_admin"));
  await database.insert(platformRoleModules).values({ roleId: superRole.id, moduleKey: "*" }).onConflictDoNothing();
  const [selected] = await database.insert(platformRoles).values({ slug: "controlled_quotes", name: "Controlled quotes" }).returning();
  await database.insert(platformRoleModules).values({ roleId: selected.id, moduleKey: "module:quotes" });
  const recipient = "controlled-invitee@u-storage.com.mx", binding = "controlled-fake-gmail";
  const [mailbox] = await database.insert(supportMailboxes).values({
    id: "email:development", address: SUPPORT_MAILBOX, senderName: SUPPORT_SENDER_NAME,
    connectionId: binding, environment: "development", cutoff: new Date(Date.now() - 3600_000),
    sendEnabled: true, verifiedAt: new Date(), transactionalPolicy: "allow", activationRecipient: recipient,
    approvedBy: "synthetic-owner", approvalDigest: "synthetic-approval",
  }).returning();
  const setupClient = await database.$client.connect();
  try { await ensureSharedMailbox(setupClient, mailbox); } finally { setupClient.release(); }
  let sends = 0;
  const provider: GmailProvider = {
    async connections() { return [{ id: binding, name: "Injected fixture only" }]; },
    async profile() { return { emailAddress: SUPPORT_MAILBOX, historyId: "synthetic" }; },
    async list() { throw new Error("Unexpected provider list"); },
    async history() { throw new Error("Unexpected provider history"); },
    async get() { throw new Error("Unexpected provider get"); },
    async send(raw: string) {
      sends++;
      assert.match(Buffer.from(raw, "base64url").toString(), /controlled-invitee@u-storage.com.mx/);
      const parsed = await simpleParser(Buffer.from(raw, "base64url"));
      assert.equal(parsed.subject, "U-Storage Go · Invitación de administrador");
      assert.doesNotMatch(String(parsed.html) + parsed.text, /Administrator invitation|Preapproved role|Sign in with|Review invitation|Expires in|If unexpected/);
      assert.match(String(parsed.html), /alt="U-Storage Go"/);
      // Even inside dispatch, ordinary application SQL and unrelated durable
      // operations cannot borrow the account writer.
      await assert.rejects(pool.query("UPDATE users SET full_name=full_name"), { code: "25006" });
      await assert.rejects(durableDelivery("gmail", "unrelated-operation", {}, async () => "must-not-send"), { code: "25006" });
      assert.ok(platformInvitationInboxWriter());
      assert.equal(platformInvitationOperationWriter("unrelated-operation"), undefined);
      return { id: "synthetic-gmail-accepted", threadId: "synthetic-thread" };
    },
  };
  const actualSend = invitationDelivery.send;
  mock.method(invitationDelivery, "send", (row: any, token: string) => actualSend(row, token, provider));
  const actor = { id: owner.id, activeRole: "super_admin" };
  try {
    await t.test("historical queued invitation versions cannot borrow a new composition or send identity", async () => {
      const legacy = await savePlatformInvitation(actor, { fullName: "Legacy fixture", email: "legacy-fixture@u-storage.com.mx", roleSlug: selected.slug });
      await database.update(platformInvitations).set({ status: "pending", deliveryStatus: "queued", issuerId: owner.id,
        tokenHash: "historical-hash", expiresAt: new Date(Date.now() + 86400_000) }).where(eq(platformInvitations.id, legacy.id));
      const [before] = await database.select().from(platformInvitations).where(eq(platformInvitations.id, legacy.id));
      await database.insert(activityLogs).values({ userId: owner.id, actorRole: "admin", action: "admin.invitation.send_intent",
        entityType: "platform_invitation", entityId: legacy.id,
        details: { version: before.version, communicationVersion: 2, language: "es" } });
      await assert.rejects(invitationDelivery.send(before, "unused-historical-token", provider), /nueva invitación autorizada en español/);
      const [after] = await database.select().from(platformInvitations).where(eq(platformInvitations.id, legacy.id));
      assert.deepEqual(after, before);
      assert.equal(sends, 0);
    });
    await t.test("general transactions are read-only before dispatch", async () => {
      assert.equal((await pool.query("SHOW default_transaction_read_only")).rows[0].default_transaction_read_only, "on");
      await assert.rejects(pool.query("INSERT INTO delivery_operations(key,provider,payload_hash) VALUES('denied','gmail','hash')"), { code: "25006" });
    });
    let draft = await savePlatformInvitation(actor, { fullName: "Controlled invitee", email: recipient, roleSlug: selected.slug });
    await t.test("a saved draft cannot select the scoped writer", async () => {
      await assert.rejects(withPlatformInvitationPersistence(draft.id, draft.version, async () => "no"), /approved queued/);
      assert.equal(platformInvitationInboxWriter(), undefined);
    });
    await t.test("existing prelaunch/outbound mailbox safeguards still block sending", async () => {
      process.env.SUPPORT_INBOX_STORE_MODE = "replit-development";
      draft = await sendPlatformInvitation(actor, draft.id, draft.version);
      assert.equal(draft.deliveryStatus, "blocked"); assert.equal(sends, 0);
      delete process.env.SUPPORT_INBOX_STORE_MODE;
    });
    await t.test("real durable transport with injected provider records accepted evidence through the scoped writer", async () => {
      const sent = await sendPlatformInvitation(actor, draft.id, draft.version);
      assert.equal(sent.deliveryStatus, "provider_accepted");
      assert.equal(sends, 1);
      const operations = await pool.query("SELECT state FROM delivery_operations");
      assert.deepEqual(operations.rows.map(row => row.state), ["accepted"]);
      assert.equal((await pool.query("SELECT state FROM support_email_messages")).rows[0].state, "accepted");
      assert.equal(platformInvitationInboxWriter(), undefined);
      await assert.rejects(pool.query("UPDATE users SET full_name=full_name"), { code: "25006" });
      await assert.rejects(sendPlatformInvitation(actor, sent.id, sent.version), /EXPLICIT_RESEND_REQUIRED/);
      assert.equal(sends, 1);
    });
  } finally {
    mock.restoreAll();
    await closeAccountDatabase();
    await pool.end();
  }
});
