import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool, db, closeAccountDatabase } from "./db";
import { contests, contestSnapshots } from "@shared/contestSchema";
import { DEFAULT_CONTESTS, type Participant } from "@shared/contest";
import { SUPPORT_MAILBOX, SUPPORT_SENDER_NAME } from "@shared/emailInbox";
import { calculateContest } from "./services/contestCalculation";
import { contestEmailReadiness, previewContestEmail, sendContestPreview, sendContestTest } from "./services/contestEmail";
import { sendAutomatedSupportEmail } from "./services/supportInboxSend";
import type { GmailProvider } from "./services/supportGmailProvider";
import { quoteAuditContext } from "./quoteAuditContext";
import { simpleParser } from "mailparser";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";
import { withCurrentPlatformPolicyLease } from "./platformAccessPolicy";
import { safeErrorMetadata } from "./privateLogging";

test("production-only contest uses the approved invitation binding from readiness through accepted test and team evidence", async () => {
  assertIsolatedTestTarget(process.env);
  const keys = ["NODE_ENV", "CLERK_ACCOUNT_MODE", "SUPPORT_INBOX_STORE_MODE", "MIGRATION_MODE",
    "ADMIN_INVITATION_EMAIL_ENABLED", "ADMIN_INVITATION_GMAIL_CONNECTION_ID", "APP_URL"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const sent: Array<{ to: string[]; cc: string[]; bcc: string[]; subject: string }> = [];
  const provider: GmailProvider = {
    connections: async () => [{ id: "fixture-approved-binding", name: "Fixture Gmail" }],
    profile: async () => ({ emailAddress: SUPPORT_MAILBOX, historyId: "fixture" }),
    send: async raw => {
      const parsed = await simpleParser(Buffer.from(raw, "base64url"));
      const addresses = (value: typeof parsed.to) => [value].flatMap(item =>
        item ? (Array.isArray(item) ? item : [item]).flatMap(entry => entry.value.map(person => person.address!)) : []);
      sent.push({ to: addresses(parsed.to), cc: addresses(parsed.cc), bcc: addresses(parsed.bcc), subject: parsed.subject! });
      return { id: `fixture-${sent.length}`, threadId: `thread-${sent.length}` };
    },
    list: async () => { throw Error("No mailbox intake"); },
    history: async () => { throw Error("No mailbox intake"); },
    get: async () => { throw Error("No mailbox intake"); },
  };
  try {
    const participants: Participant[] = ["owner", "branch"].map(id => ({
      id, userId: id, contestId: "branches", email: `${id}@staff.test`, name: id,
      teamKey: id, teamName: id, kind: id === "owner" ? "admin" : "competitor", matchStatus: "matched",
    }));
    for (const person of participants) {
      await pool.query("INSERT INTO users(id,email,full_name) VALUES($1,$2,$3)", [person.id, person.email, person.name]);
      await pool.query("INSERT INTO user_roles(user_id,role) VALUES($1,$2)", [person.id, person.id === "owner" ? "super_admin" : "commercial"]);
    }
    await db.insert(contests).values(DEFAULT_CONTESTS);
    const data = calculateContest({ contests: DEFAULT_CONTESTS, participants, leads: [], overrides: [],
      asOf: "2026-12-03T19:40:00Z", capturedAt: "2026-12-03T19:40:00Z" });
    const snapshotId = randomUUID();
    await db.insert(contestSnapshots).values({ id: snapshotId, label: "Synthetic production shape",
      cutAt: new Date(data.asOf), actorId: "owner", data });
    // Match the relevant published shape: invitation content row only, with
    // sub-millisecond cutoff; no runtime approval or support-store marker.
    await pool.query("DELETE FROM support_store_identity");
    await pool.query(`INSERT INTO support_mailboxes(id,address,sender_name,connection_id,environment,cutoff,approved_by,approval_digest)
      VALUES('email:shared',$1,$2,'canonical-content-only','shared','2026-10-27T21:07:35.736824Z','fixture','fixture')`,
    [SUPPORT_MAILBOX, SUPPORT_SENDER_NAME]);
    await pool.query(`INSERT INTO support_tickets(id,mailbox_id,subject,participants)
      VALUES('fixture-invitation','email:shared','Fixture invitation','["branch@staff.test"]')`);
    await pool.query(`INSERT INTO support_email_messages(id,mailbox_id,generation,ticket_id,rfc_message_id,
      origin,direction,from_address,to_addresses,subject,body,state,template_key,dispatch_environment)
      VALUES('fixture-invitation','email:shared',1,'fixture-invitation','<fixture@staff.test>',
        'system','outbound',$1,'["branch@staff.test"]','Fixture invitation','Fixture','accepted','platform-admin-invitation','production')`,
    [SUPPORT_MAILBOX]);
    Object.assign(process.env, { NODE_ENV: "production", CLERK_ACCOUNT_MODE: "existing-platform",
      SUPPORT_INBOX_STORE_MODE: "replit-production-only", MIGRATION_MODE: "false",
      ADMIN_INVITATION_EMAIL_ENABLED: "true", ADMIN_INVITATION_GMAIL_CONNECTION_ID: "fixture-approved-binding",
      APP_URL: "https://application.example.test" });
    let syntheticError: unknown;
    const transport = { readiness: () => contestEmailReadiness(provider),
      send: async (...args: Parameters<typeof sendAutomatedSupportEmail>) => {
        try { return await sendAutomatedSupportEmail(args[0], args[1], args[2], args[3], args[4], args[5], provider); }
        catch (error) { syntheticError = error; throw error; }
      } };
    await quoteAuditContext.run({ actorId: "owner", platformRole: "super_admin",
      platformRequirements: new Set(["module:quotes", "section:sales:overview"]) }, async () => {
      assert.equal((await transport.readiness()).ready, true);
      assert.equal((await pool.query("SELECT 1 FROM support_mailboxes WHERE id='email:production'")).rowCount, 0);
      const preview = await previewContestEmail("owner", snapshotId, "branches", "all", ["copy@staff.test"],
        {}, "owner@staff.test", transport);
      const result = await sendContestTest("owner", preview.previewToken, "branch", undefined, randomUUID(), "owner@staff.test", transport);
      assert.equal(result.results[0].status, "accepted", JSON.stringify({ results: result.results, error: safeErrorMetadata(syntheticError) }));
      assert.equal(result.testApproved, true);
      assert.deepEqual(sent.map(row => [row.to, row.cc, row.bcc]), [[["owner@staff.test"], [], []]]);
      await sendContestTest("owner", preview.previewToken, "branch", undefined, randomUUID(), "owner@staff.test", transport);
      assert.equal(sent.length, 1);
      const team = await sendContestPreview("owner", preview.previewToken, preview.contentRevision, true, transport);
      assert.equal(team.results[0].status, "accepted");
      assert.deepEqual(sent[1].to, ["branch@staff.test"]);
      assert.deepEqual(sent[1].cc, ["copy@staff.test"]);
      const runtime = (await pool.query("SELECT read_enabled,send_enabled,generation FROM support_mailboxes WHERE id='email:production'")).rows[0];
      assert.deepEqual(runtime, { read_enabled: false, send_enabled: true, generation: 2 });
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM delivery_operations WHERE state='accepted'")).rows[0].n, 2);
    });
    let authorizedCommands = 0;
    await quoteAuditContext.run({ actorId: "branch", platformRole: "commercial",
      platformRequirements: new Set(["module:quotes"]) }, () =>
      withCurrentPlatformPolicyLease(async () => { authorizedCommands++; }));
    assert.equal(authorizedCommands, 1, "single permissions are also encoded as a real PostgreSQL array");
    await assert.rejects(quoteAuditContext.run({ actorId: "branch", platformRole: "commercial",
      platformRequirements: new Set(["module:quotes", "module:role_management"]) }, () =>
      withCurrentPlatformPolicyLease(async () => { authorizedCommands++; })),
    (error: any) => (error.code ?? error.cause?.code) === "42501");
    assert.equal(authorizedCommands, 1, "array repair must not bypass missing permissions");
    await pool.query("UPDATE user_roles SET is_active=false WHERE user_id='branch'");
    await assert.rejects(quoteAuditContext.run({ actorId: "branch", platformRole: "commercial",
      platformRequirements: new Set(["module:quotes"]) }, () =>
      withCurrentPlatformPolicyLease(async () => { authorizedCommands++; })),
    (error: any) => (error.code ?? error.cause?.code) === "42501");
    assert.equal(authorizedCommands, 1, "revoked roles remain blocked immediately before dispatch");
    assert.equal(sent.length, 2);
  } finally {
    await closeAccountDatabase();
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
  }
});
