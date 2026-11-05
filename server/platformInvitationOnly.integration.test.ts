import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { getAccountDatabase, pool, closeAccountDatabase } from "./db";
import { users, userRoles, adminPermissions, platformRoles, platformRoleModules, platformInvitations } from "@shared/schema";
import { SUPPORT_MAILBOX } from "@shared/emailInbox";
import type { GmailProvider } from "./services/supportGmailProvider";
import { simpleParser } from "mailparser";

assert.ok(process.env.ISOLATED_TEST_MANIFEST);
process.env.MIGRATION_MODE = "true";
process.env.NODE_ENV = "production";
process.env.CLERK_ACCOUNT_MODE = "existing-platform";
process.env.FRESH_LAUNCH_MODE = "false";
process.env.APP_URL = "https://controlled.example.test";
process.env.ADMIN_INVITATION_EMAIL_ENABLED = "true";
process.env.ADMIN_INVITATION_GMAIL_CONNECTION_ID = "controlled-invitation-gmail";
pool.options.options = "-c default_transaction_read_only=on";
const { savePlatformInvitation, sendPlatformInvitation, invitationDelivery } = await import("./platformInvitations");
const { invitationOnlyReadiness, sendInvitationOnlyEmail, verifyInvitationSender } = await import("./services/platformInvitationEmail");
const { sendAutomatedSupportEmail } = await import("./services/supportInboxSend");
const { assertOutboundAllowed } = await import("./migrationSafety");

test("approved production invitation delivery works while every general outbound guard stays enabled", async t => {
  const db = getAccountDatabase();
  const [owner] = await db.insert(users).values({ email: "invitation-owner@u-storage.com.mx", isActive: true }).returning();
  await db.insert(userRoles).values(["client", "admin", "super_admin"].map(role => ({ userId: owner.id, role })));
  await db.insert(adminPermissions).values({ userId: owner.id, isSuperAdmin: true });
  const [superRole] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "super_admin"));
  await db.insert(platformRoleModules).values({ roleId: superRole.id, moduleKey: "*" }).onConflictDoNothing();
  const [selected] = await db.insert(platformRoles).values({ slug: "invitation_only_quotes", name: "Quotes" }).returning();
  await db.insert(platformRoleModules).values({ roleId: selected.id, moduleKey: "module:quotes" });
  let sends = 0;
  let sentMime = "";
  let mode: "ok" | "timeout" = "ok";
  const provider: GmailProvider = {
    connections: async () => [{ id: "controlled-invitation-gmail", name: "synthetic" }],
    profile: async () => ({ emailAddress: SUPPORT_MAILBOX, historyId: "fixture" }),
    list: async () => { throw new Error("No inbox intake allowed"); },
    history: async () => { throw new Error("No inbox intake allowed"); },
    get: async () => { throw new Error("No inbox reads allowed"); },
    send: async raw => {
      sends++; sentMime = Buffer.from(raw, "base64url").toString("utf8");
      const parsed = await simpleParser(Buffer.from(raw, "base64url"));
      assert.equal(parsed.subject, "U-Storage Go · Invitación de administrador");
      assert.doesNotMatch(String(parsed.html) + parsed.text, /Administrator invitation|Preapproved role|Sign in with|Review invitation|Expires in|If unexpected/);
      assert.match(String(parsed.html), /alt="U-Storage Go"/);
      if (mode === "timeout") throw new Error("Synthetic uncertain network outcome");
      return { id: `synthetic-gmail-${sends}`, threadId: `synthetic-thread-${sends}` };
    },
  };
  mock.method(invitationDelivery, "ready", async () => (await invitationOnlyReadiness(provider)).ready);
  const actualSend = invitationDelivery.send;
  mock.method(invitationDelivery, "send", (row: any, token: string) => actualSend(row, token, provider));
  const actor = { id: owner.id, activeRole: "super_admin" };
  let draft = await savePlatformInvitation(actor, {
    fullName: "Controlled invitation", email: "controlled-invitee@u-storage.com.mx", roleSlug: selected.slug,
  });
  try {
    await t.test("sender metadata reads overlap, settle safely and are never cached", async () => {
      const started: string[] = [];
      let releaseConnections!: (value: Array<{ id: string; name: string }>) => void;
      let releaseProfile!: (value: { emailAddress: string; historyId: string }) => void;
      const concurrent = {
        ...provider,
        connections: () => { started.push("connections"); return new Promise<Array<{ id: string; name: string }>>(resolve => { releaseConnections = resolve; }); },
        profile: () => { started.push("profile"); return new Promise<{ emailAddress: string; historyId: string }>(resolve => { releaseProfile = resolve; }); },
      };
      const pending = verifyInvitationSender(concurrent);
      try {
        assert.deepEqual(started, ["connections", "profile"], "neither independent lookup waits for the other");
      } finally {
        releaseConnections([{ id: "controlled-invitation-gmail", name: "synthetic" }]);
        releaseProfile({ emailAddress: SUPPORT_MAILBOX, historyId: "fixture" });
        await pending;
      }
      const repeated: string[] = [];
      const fresh = { ...provider,
        connections: async () => { repeated.push("connections"); return provider.connections(); },
        profile: async () => { repeated.push("profile"); return provider.profile(); },
      };
      await verifyInvitationSender(fresh);
      await verifyInvitationSender(fresh);
      assert.deepEqual(repeated, ["connections", "profile", "connections", "profile"]);
      const connectionError = new Error("Synthetic connection failure");
      await assert.rejects(verifyInvitationSender({ ...provider,
        connections: async () => { throw connectionError; },
        profile: async () => { throw new Error("Synthetic profile failure"); },
      }), error => error === connectionError, "both rejected reads are consumed; binding error keeps precedence");
      await assert.rejects(verifyInvitationSender({ ...provider,
        connections: async () => [{ id: "changed-binding", name: "synthetic" }],
        profile: async () => { throw new Error("Synthetic profile failure"); },
      }), { code: "CONNECTION_CHANGED" });
      assert.equal(sends, 0);
    });
    await t.test("missing setup, wrong bindings, wrong sender and disabled feature fail closed", async () => {
      assert.equal((await invitationOnlyReadiness(provider)).ready, true);
      const wrong = { ...provider, profile: async () => ({ emailAddress: "other@example.test", historyId: "fixture" }) };
      assert.equal((await invitationOnlyReadiness(wrong)).reason, "WRONG_MAILBOX");
      const changed = { ...provider, connections: async () => [{ id: "changed-binding", name: "synthetic" }] };
      assert.equal((await invitationOnlyReadiness(changed)).reason, "CONNECTION_CHANGED");
      process.env.ADMIN_INVITATION_EMAIL_ENABLED = "false";
      assert.equal((await invitationOnlyReadiness(provider)).ready, false);
      process.env.ADMIN_INVITATION_EMAIL_ENABLED = "true";
      await db.$client.query("ALTER TABLE support_email_messages RENAME TO fixture_hidden_messages");
      try { assert.equal((await invitationOnlyReadiness(provider)).reason, "INVITATION_SETUP_REQUIRED"); }
      finally { await db.$client.query("ALTER TABLE fixture_hidden_messages RENAME TO support_email_messages"); }
      assert.equal(sends, 0);
    });
    await t.test("drafts and fabricated/stale token claims cannot send", async () => {
      await assert.rejects(sendInvitationOnlyEmail(draft.id, draft.version, "forged", provider), /approved queued/);
      assert.equal(sends, 0);
      await assert.rejects(sendPlatformInvitation({ id: owner.id, activeRole: "restricted" }, draft.id, draft.version));
    });
    await t.test("the real durable invitation path sends and saves evidence through the narrow writer", async () => {
      draft = await sendPlatformInvitation(actor, draft.id, draft.version);
      assert.equal(draft.deliveryStatus, "provider_accepted");
      assert.equal(sends, 1);
      assert.match(sentMime, /controlled-invitee@u-storage.com.mx/);
      assert.match(sentMime, /hola-go@u-storagelogistics.com/);
      const evidence = await pool.query("SELECT state,template_key,source_environment FROM support_email_messages");
      assert.deepEqual(evidence.rows, [{ state: "accepted", template_key: "platform-admin-invitation", source_environment: "production" }]);
      assert.equal((await pool.query("SELECT state FROM delivery_operations")).rows[0].state, "accepted");
      assert.equal((await pool.query("SELECT count(*)::int AS count FROM support_mailboxes WHERE read_enabled OR send_enabled")).rows[0].count, 0);
      assert.equal((await pool.query("SELECT count(*)::int AS count FROM users WHERE email='controlled-invitee@u-storage.com.mx'")).rows[0].count, 0);
      await assert.rejects(sendPlatformInvitation(actor, draft.id, draft.version), /EXPLICIT_RESEND_REQUIRED/);
      assert.equal(sends, 1);
    });
    await t.test("general email, other providers, database writes and old queues remain paused", async () => {
      for (const service of ["Email", "CRM", "Payments", "WhatsApp"]) assert.throws(() => assertOutboundAllowed(service), /disabled/);
      await assert.rejects(pool.query("UPDATE users SET full_name=full_name"), { code: "25006" });
      await assert.rejects(sendAutomatedSupportEmail("someone@example.test", "Not an invitation", "<p>Blocked</p>",
        undefined, "unrelated-automation", { policy: "transactional" }, provider));
      assert.equal(sends, 1);
    });
    await t.test("ambiguous delivery is retained for review and never automatically resent", async () => {
      mode = "timeout";
      let uncertain = await savePlatformInvitation(actor, {
        fullName: "Controlled uncertain", email: "controlled-uncertain@u-storage.com.mx", roleSlug: selected.slug,
      });
      uncertain = await sendPlatformInvitation(actor, uncertain.id, uncertain.version);
      assert.equal(uncertain.deliveryStatus, "uncertain");
      assert.equal(sends, 2);
      await assert.rejects(sendPlatformInvitation(actor, uncertain.id, uncertain.version, true), /DELIVERY_REVIEW_REQUIRED/);
      assert.equal(sends, 2);
      assert.equal((await pool.query("SELECT count(*)::int AS count FROM delivery_operations WHERE state='review'")).rows[0].count, 1);
      assert.equal((await db.select().from(platformInvitations).where(eq(platformInvitations.id, uncertain.id)))[0].deliveryStatus, "uncertain");
    });
    await t.test("binding changes at the final dispatch boundary still prevent every provider send", async () => {
      const before = sends;
      let checks = 0;
      const changingProvider = { ...provider, connections: async () => [
        { id: ++checks === 1 ? "controlled-invitation-gmail" : "changed-binding", name: "synthetic" },
      ] };
      mock.method(invitationDelivery, "send", (row: any, token: string) => actualSend(row, token, changingProvider));
      const guarded = await savePlatformInvitation(actor, {
        fullName: "Guarded invitation", email: "guarded-invitee@u-storage.com.mx", roleSlug: selected.slug,
      });
      const result = await sendPlatformInvitation(actor, guarded.id, guarded.version);
      assert.equal(checks, 2, "metadata is fetched again immediately before irreversible dispatch");
      assert.notEqual(result.deliveryStatus, "provider_accepted");
      assert.equal(sends, before, "no write is attempted after binding changes");
    });
  } finally {
    mock.restoreAll();
    await closeAccountDatabase();
    await pool.end();
  }
});
