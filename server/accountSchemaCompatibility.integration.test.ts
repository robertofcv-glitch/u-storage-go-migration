import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { clerkClient } from "@clerk/express";
import { sql } from "drizzle-orm";
import { pool, getAccountDatabase, closeAccountDatabase } from "./db";
import { users, userRoles, authIdentities, moverProfiles, companies } from "@shared/schema";
import { setupAuth } from "./clerkAuth";
import { inspectAccountSchema } from "./accountReadiness";
import { getCompanyMemberships } from "./companyAuthorization";
import { registerPartnerTeamRouter } from "./partnerTeamRouter";
import { installPrivateConsole, requestLogging } from "./privateLogging";

test("production-shaped missing personnel column cannot lock out accounts or confer team authority", { timeout: 90_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.MIGRATION_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_account_schema_compatibility";
  // All fixture writes use the existing narrow account pool. General reads
  // match the production read-only session policy; never use workspace data.
  pool.options.options = "-c default_transaction_read_only=on";
  const admin = getAccountDatabase();
  const entries: Record<string, { id: string; email: string }> = {};
  for (const [subject, role] of [["client", "client"], ["staff", "admin"], ["partner", "client"], ["owner", "mover"]]) {
    const email = `${subject}@example.test`;
    const [user] = await admin.insert(users).values({ email, fullName: `Synthetic ${subject}`, userType: role === "mover" ? "mover" : "client" }).returning();
    entries[subject] = { id: user.id, email };
    await admin.insert(userRoles).values({ userId: user.id, role });
    await admin.insert(authIdentities).values({ subject, userId: user.id, initialVerifiedEmail: email });
  }
  const [profile] = await admin.insert(moverProfiles).values({
    userId: entries.partner.id, companyName: "Synthetic membership company", partnerStatus: "active", onboardingComplete: true,
  }).returning();
  await admin.insert(companies).values({
    id: profile.id, name: profile.companyName, classification: "partner", moverProfileId: profile.id,
    ownerUserId: entries.partner.id, isActive: true,
  });
  await admin.execute(sql`INSERT INTO partner_company_memberships(company_id,user_id,role,status)
    VALUES (${profile.id},${entries.partner.id},'viewer','active')`);
  // Exactly the missing production column, with no schema repair at runtime.
  await admin.execute(sql`ALTER TABLE partner_company_memberships DROP COLUMN personnel_id`);
  assert.equal((await inspectAccountSchema()).ready, true);
  let revoked = false, verified = true, providerCalls = 0;
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => {
    providerCalls++;
    return { status: revoked ? "revoked" : "active", userId: subject };
  });
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, passwordEnabled: true, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: entries[subject].email, verification: { status: verified ? "verified" : "unverified" } }],
  }));
  const logs: string[] = [];
  const restore = installPrivateConsole(line => logs.push(line));
  const app = express();
  app.use(express.json(), requestLogging);
  app.use((req, _res, next) => {
    const subject = String(req.get("X-Fixture-Subject") || "");
    (req as any).auth = Object.assign(() => ({
      tokenType: "session_token", userId: entries[subject] ? subject : null, sessionId: subject,
    }), { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  let server: ReturnType<typeof app.listen> | undefined;
  try {
    await setupAuth(app);
    app.use("/api", registerPartnerTeamRouter());
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const get = (subject: string, path = "/api/impersonate/current") => fetch(`http://127.0.0.1:${address.port}${path}`, {
      headers: { "X-Fixture-Subject": subject },
    });
    for (const subject of Object.keys(entries)) {
      const response = await get(subject);
      assert.equal(response.status, 200, await response.clone().text());
      const body = await response.json();
      assert.equal(body.user.id, entries[subject].id, "Sign-in must retain the existing local ID");
      assert.equal(body.user.password, undefined);
      if (subject === "partner") assert.ok(body.user.roles.some((r: any) => r.role === "mover" && r.source === "membership"));
    }
    assert.equal((await getCompanyMemberships(entries.partner.id)).length, 1);
    const team = await get("partner", "/api/partner/company/team");
    assert.equal(team.status, 503);
    const teamBody = await team.json();
    assert.equal(teamBody.code, "PARTNER_TEAM_SCHEMA_UNAVAILABLE");
    assert.match(teamBody.supportReference, /^[a-f0-9-]{36}$/);
    assert.ok(logs.some(line => line.includes('"partner_company_memberships.personnel_id"')));
    assert.equal((await admin.execute(sql`SELECT column_name FROM information_schema.columns
      WHERE table_name='partner_company_memberships' AND column_name='personnel_id'`)).rows.length, 0);

    await admin.execute(sql`UPDATE partner_company_memberships SET status='suspended' WHERE user_id=${entries.partner.id}`);
    assert.deepEqual(await getCompanyMemberships(entries.partner.id), []);
    const suspended = await get("partner");
    assert.equal(suspended.status, 200);
    assert.ok(!(await suspended.json()).user.roles.some((r: any) => r.role === "mover"));
    revoked = true;
    assert.equal((await get("client")).status, 401);
    revoked = false; verified = false;
    assert.equal((await get("client")).status, 403);
    verified = true;

    // A genuine security-column gap must still fail closed before provider
    // verification, with exact authored identifiers and a useful route label.
    await admin.execute(sql`ALTER TABLE partner_company_memberships RENAME COLUMN role TO fixture_hidden_role`);
    const drifted = await get("client");
    assert.equal(drifted.status, 503);
    assert.equal((await drifted.json()).code, "IDENTITY_UNAVAILABLE_account-response");
    assert.ok(logs.some(line => line.includes('"stage":"account-response"') && line.includes('"code":"42703"')));
    assert.ok(logs.some(line => line.includes('"partner_company_memberships.role"')));
    const report = await inspectAccountSchema();
    assert.equal(report.ready, false);
    assert.deepEqual(report.missingColumns, [{ table: "partner_company_memberships", count: 1, columns: ["role"] }]);
    // A new app instance simulates process startup with that genuine gap.
    const blockedApp = express();
    blockedApp.use(requestLogging);
    blockedApp.use((req, _res, next) => {
      (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: "client", sessionId: "client" }),
        { [Symbol.for("@clerk/express.auth")]: true });
      next();
    });
    await setupAuth(blockedApp);
    const blockedServer = blockedApp.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => blockedServer.once("listening", resolve));
    try {
      const blockedAddress = blockedServer.address();
      assert.ok(blockedAddress && typeof blockedAddress !== "string");
      const before = providerCalls;
      const blocked = await fetch(`http://127.0.0.1:${blockedAddress.port}/api/impersonate/current`);
      assert.equal(blocked.status, 503);
      assert.equal((await blocked.json()).code, "ACCOUNT_SCHEMA_NOT_READY");
      assert.equal(providerCalls, before);
      assert.ok(logs.some(line => line.includes('"partner_company_memberships.role"')));
      assert.ok(logs.some(line => line.includes('"auth.access_blocked"') && line.includes('"/api/impersonate/current"')));
    } finally { await new Promise<void>(resolve => blockedServer.close(() => resolve())); }
    assert.equal(process.env.MIGRATION_MODE, "true");
    assert.equal((await pool.query("SHOW transaction_read_only")).rows[0].transaction_read_only, "on");
    for (const entry of Object.values(entries)) assert.ok(!logs.join("\n").includes(entry.email));
  } finally {
    mock.restoreAll();
    restore();
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await closeAccountDatabase();
    await pool.end();
  }
});
