import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { clerkClient } from "@clerk/express";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { users, userRoles, authIdentities, initialAdminClaims, moverProfiles, freshLaunchState } from "@shared/schema";
import { setupAuth, isAuthenticated } from "./clerkAuth";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { existingAccountSchemaReady } from "./accountReadiness";
import { requireAdmin } from "./authMiddleware";
import { getCompanyMemberships, requireCompanyPermission } from "./companyAuthorization";
import { installPrivateConsole, logEvent } from "./privateLogging";
import { staffSignupReady } from "./staffSignup";

test("existing platform: reviewed operator binding, no import marker, collision isolation and revocation", async () => {
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_preference_session_secret";
  const [operator] = await db.insert(users).values({
    email: INITIAL_ADMIN_EMAIL, fullName: "Existing operator",
  }).returning();
  const [historical] = await db.insert(users).values({email: "collision@example.test"}).returning();
  await db.insert(userRoles).values([
    {userId: operator.id, role: "client"},
    {userId: historical.id, role: "admin"},
  ]);
  process.env.CLERK_INITIAL_ADMIN_BIND_USER_ID = operator.id;
  const before = await db.select().from(users).where(eq(users.id, operator.id));
  // A populated database deliberately has no fresh-import marker.
  await db.execute(sql`DROP TABLE fresh_launch_state`);
  assert.equal(await existingAccountSchemaReady(), true);
  let revoked = false;
  let googleOnly = false, googleVerified = true, googleEmailMatches = true, googleLinked = true;
  const identities: Record<string, {email: string; verified: boolean}> = {
    root: {email: INITIAL_ADMIN_EMAIL, verified: true},
    client: {email: "new-client@example.test", verified: true},
    collision: {email: "collision@example.test", verified: true},
    rootreplacement: {email: INITIAL_ADMIN_EMAIL, verified: true},
    unverified: {email: INITIAL_ADMIN_EMAIL, verified: false},
    lookalike: {email: "moof+root@u-storagelogistics.com", verified: true},
  };
  mock.method(clerkClient.sessions, "getSession", async (sid: string) =>
    ({status: revoked ? "revoked" : "active", userId: sid}));
  mock.method(clerkClient.users, "getUser", async (id: string) => {
    const entry = identities[id];
    return {id, passwordEnabled: !googleOnly,
      unsafeMetadata: id === "client" ? { accountFirstName: "Ana María", accountLastName: "De la Cruz García" } : {},
      primaryEmailAddressId: "primary", emailAddresses: [{
      id: "primary", emailAddress: entry.email,
      verification: {status: entry.verified ? "verified" : "unverified"},
    }], externalAccounts: googleLinked ? [{
      provider: "google", emailAddress: googleEmailMatches ? entry.email : "different@example.test",
      verification: {status: googleVerified ? "verified" : "unverified"},
    }] : []};
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const id = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() =>
      ({tokenType: "session_token", userId: id || null, sessionId: id || null}),
    {[Symbol.for("@clerk/express.auth")]: true});
    next();
  });
  await setupAuth(app);
  app.get("/api/root", isAuthenticated, requireAdmin, (_req, res) => res.json({ok: true}));
  app.get("/api/partner-operational", isAuthenticated, requireCompanyPermission("fleet:manage"), (_req, res) => res.json({ok: true}));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const request = (id: string, path = "/api/impersonate/current") =>
    fetch(`http://127.0.0.1:${address.port}${path}`, {headers: {cookie: `fixture_provider=${id}`}});
  try {
    assert.equal((await request("unverified")).status, 403);
    assert.equal((await db.select().from(authIdentities)).length, 0);
    const results = await Promise.all(Array.from({length: 5}, () => request("root")));
    assert.ok(results.every(r => r.status === 200));
    const current = await results[0].json();
    assert.equal(current.user.id, operator.id);
    assert.deepEqual(current.user.roles.map((r: any) => r.role).sort(), ["admin", "client", "mover", "super_admin"]);
    assert.deepEqual(current.user.effectivePermissions, ["*"]);
    assert.equal(current.user.password, undefined);
    assert.equal((await request("root", "/api/root")).status, 200);
    // Reproduce an existing Google-only staff account with no exemption.
    googleOnly = true;
    assert.equal((await request("root", "/api/root")).status, 200);
    assert.equal((await (await request("root", "/api/auth/staff-signup-status")).json()).ready, true);
    assert.equal((await request("root", "/api/partner-operational")).status, 403,
      "Google credentials do not bypass pending partner approval or incomplete onboarding");
    assert.equal(await staffSignupReady(operator.id), true, "mutation-time provider reads use the same Google policy");
    assert.equal(await staffSignupReady(operator.id, {
      id: "unrelated-subject", passwordEnabled: true, primaryEmailAddressId: "p",
      emailAddresses: [{ id: "p", emailAddress: INITIAL_ADMIN_EMAIL, verification: { status: "verified" } }],
    }), false, "a provider credential cannot be applied to a different local identity");
    googleVerified = false;
    const unverifiedGoogle = await request("root", "/api/root");
    assert.equal(unverifiedGoogle.status, 200, "verified Clerk identity does not need a separate OAuth-link check");
    assert.equal(await staffSignupReady(operator.id), true);
    googleVerified = true;
    googleEmailMatches = false;
    assert.equal((await request("root", "/api/root")).status, 200);
    googleEmailMatches = true;
    googleLinked = false;
    assert.equal((await request("root", "/api/root")).status, 200, "authenticated, verified staff need no additional password");
    assert.equal((await (await request("root", "/api/auth/staff-signup-status")).json()).ready, true);
    googleLinked = true;
    assert.equal((await request("client", "/api/root")).status, 403, "Google sign-in does not grant staff roles");
    googleOnly = false;
    assert.deepEqual(await db.select().from(users).where(eq(users.id, operator.id)), before);
    assert.equal((await db.select().from(initialAdminClaims)).length, 1);
    const companies = await getCompanyMemberships(operator.id);
    assert.equal(companies.length, 1);
    assert.equal(companies[0].company.partnerStatus, "pending");
    assert.equal(companies[0].company.onboardingComplete, false);
    assert.equal(companies[0].membership.role, "owner");
    assert.equal((await db.select().from(moverProfiles)).length, 1);
    const conflict = await request("collision");
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).code, "ACCOUNT_LINK_REVIEW_REQUIRED");
    assert.equal((await db.select().from(authIdentities).where(eq(authIdentities.userId, historical.id))).length, 0);
    assert.equal((await request("rootreplacement")).status, 409);
    assert.equal((await request("client", "/api/root")).status, 403);
    const client = await (await request("client")).json();
    assert.equal(client.user.firstName, "Ana María");
    assert.equal(client.user.lastName, "De la Cruz García");
    assert.equal(client.user.fullName, "Ana María De la Cruz García");
    assert.deepEqual(client.user.roles.map((r: any) => r.role), ["client"]);
    assert.equal((await request("lookalike", "/api/root")).status, 403);
    await db.update(userRoles).set({isActive: false}).where(and(eq(userRoles.userId, operator.id), eq(userRoles.role, "super_admin")));
    await request("root");
    assert.equal((await db.select().from(userRoles).where(and(eq(userRoles.userId, operator.id), eq(userRoles.role, "super_admin"))))[0].isActive, false);
    await db.update(users).set({isActive: false}).where(eq(users.id, client.user.id));
    assert.equal((await request("client")).status, 401);
    revoked = true;
    assert.equal((await request("root")).status, 401);
    assert.equal((await db.select().from(initialAdminClaims)).length, 1);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    mock.restoreAll();
    // Preserve the rest of this test fixture for readiness negative coverage.
    await db.execute(sql`CREATE TABLE fresh_launch_state (key text PRIMARY KEY, manifest_digest text NOT NULL, initialized_at timestamp NOT NULL DEFAULT now())`);
  }
});

test("existing account readiness fails closed without required schema or uniqueness", async () => {
  await db.execute(sql`ALTER TABLE auth_identities DROP CONSTRAINT auth_identities_user_id_unique`);
  assert.equal(await existingAccountSchemaReady(), false);
  await db.execute(sql`ALTER TABLE auth_identities ADD CONSTRAINT auth_identities_user_id_unique UNIQUE (user_id)`);
  await db.execute(sql`ALTER TABLE initial_admin_claims RENAME COLUMN subject TO missing_subject`);
  assert.equal(await existingAccountSchemaReady(), false);
  await db.execute(sql`ALTER TABLE initial_admin_claims RENAME COLUMN missing_subject TO subject`);
  assert.equal(await existingAccountSchemaReady(), true);
  assert.equal((await db.select().from(freshLaunchState)).length, 0);
});

test("identity diagnostics permit only safe authored stages", () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    logEvent("auth.identity_failed", {stage: "provider-user", error: new Error("private email and credential")}, "error");
    logEvent("auth.identity_failed", {stage: "private email and credential"}, "error");
  } finally { restore(); }
  assert.equal(JSON.parse(lines[0]).stage, "provider-user");
  assert.equal(JSON.parse(lines[1]).stage, undefined);
  assert.ok(lines.every(line => !line.includes("private email") && !line.includes("credential")));
});

test.after(async () => { await closeAccountDatabase(); await pool.end(); });
