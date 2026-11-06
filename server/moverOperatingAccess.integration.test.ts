import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFile } from "node:fs/promises";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { registerOperationsPartnersRouter } from "./operationsPartnersRouter";
import { requireCompanyPermission } from "./companyAuthorization";
import { companies, moverProfiles, users, userRoles, partnerCompanyMemberships, companyMemberships, activityLogs, platformRoles, platformRoleModules, adminPermissions } from "@shared/schema";
import { setMoverOperatingAccess } from "./services/moverOperatingAccess";
import { moverReadiness, requireMoverAuthority } from "./services/moverLifecycle";
import { requireSameOrigin } from "./sameOrigin";
import { grantFixtureRolePermissions } from "./testSupport/currentRoleFixtures";

test("Partner lifecycle activation bypasses business prerequisites, not memberships or safety, and is reversible and audited", async () => {
  // Production's older schema has status/activity history, but not this table.
  await db.execute(sql`ALTER TABLE mover_lifecycle_events RENAME TO activation_unprepared_events`);
  const [operator, manager, viewer, foreignUser] = await db.insert(users).values([
    { email: "activation-operator@example.test" }, { email: "activation-manager@example.test" },
    { email: "activation-viewer@example.test" }, { email: "activation-foreign@example.test" },
  ]).returning();
  await db.insert(userRoles).values([
    { userId: operator.id, role: "operations", isActive: true },
    ...[manager, viewer, foreignUser].map(user => ({ userId: user.id, role: "mover", isActive: true })),
  ]);
  await grantFixtureRolePermissions("operations", ["action:companies:manage"]);
  const [profile, other] = await db.insert(moverProfiles).values([
    { userId: manager.id, companyName: "Activation target", partnerStatus: "pending", onboardingComplete: false },
    { userId: foreignUser.id, companyName: "Other company", partnerStatus: "active", onboardingComplete: true },
  ]).returning();
  for (const target of [profile, other]) {
    await db.insert(companies).values({ id: target.id, moverProfileId: target.id, name: target.companyName,
      classification: "partner", ownerUserId: target.userId });
  }
  for (const [user, companyId, role] of [[manager, profile.id, "admin"], [viewer, profile.id, "viewer"], [foreignUser, other.id, "admin"]] as const) {
    const [membership] = await db.insert(partnerCompanyMemberships).values({ userId: user.id, companyId, role, status: "active" }).returning();
    await db.insert(companyMemberships).values({ id: membership.id, userId: user.id, companyId, role, status: "active" });
  }
  const app = express();
  app.use(express.json());
  app.use(requireSameOrigin);
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-fixture-user") || operator.id;
    req.session = { ...(req.header("x-fixture-role") === "unset" ? {} : { activePlatformRole: req.header("x-fixture-role") || "operations" }),
      activePartnerCompanyId: req.header("x-fixture-company") || profile.id,
      ...(req.header("x-fixture-impersonation") ? { impersonatedUser: manager.id, originalAdminUser: operator.id } : {}) };
    next();
  });
  app.use("/api", registerOperationsPartnersRouter());
  app.post("/api/partner/activation-test", requireCompanyPermission("fleet:manage"), (_req, res) => res.json({ authorized: true }));
  app.use((error: any, _req: any, res: any, _next: any) => res.status(500).json({ message: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const url = `/api/admin/operations/partners/${profile.id}/lifecycle`;
  const request = async (path: string, method = "GET", body?: object, user = operator.id, headers: Record<string, string> = {}) => {
    const response = await fetch(base + path, { method, headers: { "content-type": "application/json", "x-fixture-user": user, ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  };
  const tools = (user = manager.id, companyId = profile.id) => request("/api/partner/activation-test", "POST",
    { expectedCompanyId: companyId }, user, { "x-fixture-company": companyId });
  const command = (state: any, action = "activate") => ({
    action, bypassRequirements: true, expectedUpdatedAt: state.activation.updatedAt,
    expectedVersion: state.history.version, reason: "Reviewed administrative partner activation",
  });
  try {
    assert.equal((await tools()).status, 403);
    const initial = await request(url);
    assert.equal(initial.status, 200);
    assert.equal(initial.body.activation.available, true);
    assert.equal(initial.body.activation.enabled, false);
    assert.equal(initial.body.capabilities.canActivate, true);
    assert.equal(initial.body.history.available, false, "legacy activation remains audited without optional lifecycle storage");
    assert.equal((await request(url, "POST", command(initial.body), manager.id)).status, 403,
      "company administrators cannot grant their own platform override");
    assert.equal((await request(url, "POST", { ...command(initial.body), action: "unknown" })).status, 400);
    assert.equal((await request(url, "POST", command(initial.body), operator.id,
      { "x-fixture-impersonation": "true" })).status, 403);
    const enabled = await request(url, "POST", command(initial.body));
    assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
    assert.equal(enabled.body.activation.enabled, true);
    assert.equal(enabled.body.lifecycle, "active");
    assert.equal((await tools()).status, 200, "pending approval and incomplete setup no longer block authorized fleet management");
    assert.equal((await tools(viewer.id)).status, 403, "read-only membership remains read-only");
    assert.equal((await tools(foreignUser.id)).status, 403, "other-company membership grants no target-company access");
    const [stored] = await db.select().from(moverProfiles).where(eq(moverProfiles.id, profile.id));
    assert.equal(stored.onboardingComplete, false, "does not fabricate completed onboarding");
    assert.equal(stored.partnerStatus, "active", "activation uses the existing partner lifecycle state");
    assert.equal(stored.operatingToolsOverride, true, "the bypass remains explicit, not fabricated document approval");
    assert.equal((await request(url, "POST", command(initial.body, "deactivate"))).status, 409,
      "stale toggles cannot overwrite a later decision");
    const latest = await request(url);
    const disabled = await request(url, "POST", command(latest.body, "deactivate"));
    assert.equal(disabled.status, 200);
    assert.equal(disabled.body.activation.enabled, false);
    assert.equal(disabled.body.lifecycle, "deactivated");
    assert.equal((await tools()).status, 403, "deactivation removes operational access");
    const events = await db.select().from(activityLogs).where(eq(activityLogs.action, "company.activation_changed"));
    assert.equal(events.length, 2);
    assert.ok(events.every(event => event.userId === operator.id && event.entityId === profile.id));
    await db.execute(sql`ALTER TABLE activation_unprepared_events RENAME TO mover_lifecycle_events`);
    await db.execute(sql.raw(await readFile("migrations/0069_mover_lifecycle.sql", "utf8")));
    const guardedRead = await request(url);
    assert.equal(guardedRead.body.history.commandsAvailable, true);
    await db.execute(sql`ALTER TABLE mover_lifecycle_events DISABLE TRIGGER mover_lifecycle_retain`);
    const unguarded = await request(url);
    assert.equal(unguarded.body.activation.available, false);
    assert.equal(unguarded.body.capabilities.canActivate, false);
    const blockedSetup = await request(url, "POST", command(unguarded.body));
    assert.equal(blockedSetup.status, 503);
    assert.equal(blockedSetup.body.code, "ACTIVATION_SETUP_REQUIRED");
    await db.execute(sql`ALTER TABLE mover_lifecycle_events ENABLE TRIGGER mover_lifecycle_retain`);
    const guardedActivation = await request(url, "POST", command(guardedRead.body));
    assert.equal(guardedActivation.status, 200, JSON.stringify(guardedActivation.body));
    assert.equal(guardedActivation.body.version, 1, "installed guards use the existing versioned lifecycle path");
    assert.equal((await tools()).status, 200);
    const guardedDeactivate = await request(url, "POST", command((await request(url)).body, "deactivate"));
    assert.equal(guardedDeactivate.status, 200, JSON.stringify(guardedDeactivate.body));
    assert.equal(guardedDeactivate.body.version, 2);
    assert.equal((await tools()).status, 403);
    const [untouched] = await db.select().from(moverProfiles).where(eq(moverProfiles.id, other.id));
    assert.equal(untouched.operatingToolsOverride, false);

    // Reproduce Active + field-valid but never explicitly completed, on a
    // second unrelated company. No status/name special cases or profile resave.
    const otherUrl = `/api/admin/operations/partners/${other.id}/lifecycle`;
    await db.update(moverProfiles).set({ onboardingComplete: false }).where(eq(moverProfiles.id, other.id));
    const screenshot = await request(otherUrl, "GET", undefined, operator.id, { "x-fixture-role": "unset" });
    assert.equal(screenshot.body.activation.enabled, true);
    assert.equal(screenshot.body.activation.bypassed, false);
    assert.equal(screenshot.body.capabilities.canActivate, true);
    assert.equal((await tools(foreignUser.id, other.id)).status, 403);
    assert.equal((await moverReadiness(other.id)).dimensions.profileCompletion.state, "blocked");
    const confirmed = await request(otherUrl, "POST", command(screenshot.body), operator.id, { "x-fixture-role": "unset" });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    const reloaded = await request(otherUrl);
    assert.equal(reloaded.body.activation.bypassed, true);
    assert.equal((await tools(foreignUser.id, other.id)).status, 200);
    const ready = await moverReadiness(other.id);
    assert.equal(ready.dimensions.profileCompletion.state, "excepted");
    assert.equal(ready.evidence.profileComplete, false);
    assert.equal(ready.dimensions.technicalReadiness.state, "blocked");
    assert.equal(ready.dispatchable, false);
    assert.equal((await db.select().from(moverProfiles).where(eq(moverProfiles.id, other.id)))[0].onboardingComplete, false);

    const denied = await request(otherUrl, "POST", command(reloaded.body), operator.id, { "x-fixture-role": "unassigned" });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.code, "PLATFORM_ROLE_DENIED");
    assert.equal((await request(otherUrl, "GET", undefined, operator.id, { "x-fixture-role": "unassigned" })).status, 403);
    const impersonated = await request(otherUrl, "GET", undefined, operator.id, { "x-fixture-impersonation": "true" });
    assert.equal(impersonated.body.capabilities.canActivate, false);
    assert.equal(impersonated.body.capabilities.code, "ACTIVATION_IMPERSONATION_DENIED");

    // Capabilities are advisory. Revocation after a successful read must be
    // rechecked both by real middleware and by the transactional command.
    await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, operator.id), eq(userRoles.role, "operations")));
    assert.equal((await request(otherUrl, "POST", command(reloaded.body))).status, 403);
    await assert.rejects(setMoverOperatingAccess(other.id, { userId: operator.id }, command(reloaded.body)),
      (error: any) => error.status === 403 && error.code === "PLATFORM_ROLE_DENIED");
    await db.update(userRoles).set({ isActive: true }).where(eq(userRoles.userId, operator.id));

    // Explicit company management permits activation, not document waivers.
    // A retained legacy root flag without a role allocation permits neither.
    const [legacy, root, compatibilityRoot] = await db.insert(users).values([
      { email: "legacy-activation@example.test" }, { email: "root-activation@example.test" },
      { email: "compatibility-root-activation@example.test" },
    ]).returning();
    await db.insert(userRoles).values([
      { userId: legacy.id, role: "admin" }, { userId: legacy.id, role: "legacy_admin" }, { userId: root.id, role: "super_admin" },
      { userId: compatibilityRoot.id, role: "admin" },
    ]);
    await db.insert(adminPermissions).values({ userId: compatibilityRoot.id, isSuperAdmin: true });
    let [definition] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "legacy_admin"));
    if (!definition) [definition] = await db.insert(platformRoles).values({ slug: "legacy_admin", name: "Compatibility" }).returning();
    await db.insert(platformRoleModules).values([
      { roleId: definition.id, moduleKey: "module:companies" }, { roleId: definition.id, moduleKey: "module:role_management" },
    ]).onConflictDoNothing();
    await grantFixtureRolePermissions("legacy_admin", ["action:companies:manage"]);
    assert.equal((await request(url, "GET", undefined, compatibilityRoot.id, { "x-fixture-role": "unset" })).status, 403);
    assert.equal((await request(url, "POST", command(reloaded.body), compatibilityRoot.id, { "x-fixture-role": "unset" })).status, 403);
    for (const [user, role] of [[legacy, "legacy_admin"], [root, "super_admin"]] as const) {
      const headers = { "x-fixture-role": role };
      const state = await request(url, "GET", undefined, user.id, headers);
      assert.equal(state.status, 200, JSON.stringify({ role, body: state.body }));
      assert.equal(state.body.capabilities.canActivate, true);
      const saved = await request(url, "POST", command(state.body), user.id, headers);
      assert.equal(saved.status, 200, JSON.stringify(saved.body));
      assert.equal((await request(url, "GET", undefined, user.id, headers)).body.activation.bypassed, true);
    }
    await assert.rejects(db.transaction(tx => requireMoverAuthority(tx, { userId: legacy.id, role: "legacy_admin" }, true)), /superadmin/);
    const [custom] = await db.insert(platformRoles).values({ slug: "custom_activation", name: "Custom activation" }).returning();
    await db.insert(platformRoleModules).values({ roleId: custom.id, moduleKey: "module:companies" });
    await db.insert(userRoles).values({ userId: operator.id, role: custom.slug });
    const readonlyCustom = await request(url, "GET", undefined, operator.id, { "x-fixture-role": custom.slug });
    assert.equal(readonlyCustom.body.capabilities.canActivate, false);
    assert.equal((await request(url, "POST", command(readonlyCustom.body), operator.id, { "x-fixture-role": custom.slug })).status, 403);
    await grantFixtureRolePermissions(custom.slug, ["action:companies:manage"]);
    const customState = await request(url, "GET", undefined, operator.id, { "x-fixture-role": custom.slug });
    assert.equal(customState.body.capabilities.canActivate, true);
    assert.equal((await request(url, "POST", command(customState.body), operator.id, { "x-fixture-role": custom.slug })).status, 200);
    await db.update(platformRoles).set({ isActive: false }).where(eq(platformRoles.id, custom.id));
    assert.equal((await request(url, "POST", command(customState.body), operator.id, { "x-fixture-role": custom.slug })).status, 403);

    // A failed audit insert must roll back status, exception, version and history.
    const beforeFailure = await request(otherUrl);
    await db.execute(sql`CREATE FUNCTION fixture_fail_activation_audit() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'fixture audit unavailable'; END $$`);
    await db.execute(sql`CREATE TRIGGER fixture_fail_activation_audit BEFORE INSERT ON activity_logs
      FOR EACH ROW WHEN (NEW.action = 'company.activation_changed') EXECUTE FUNCTION fixture_fail_activation_audit()`);
    assert.equal((await request(otherUrl, "POST", command(beforeFailure.body, "deactivate"))).status, 500);
    await db.execute(sql`DROP TRIGGER fixture_fail_activation_audit ON activity_logs`);
    const afterFailure = await request(otherUrl);
    assert.deepEqual(afterFailure.body.activation, beforeFailure.body.activation);
    assert.equal(afterFailure.body.history.version, beforeFailure.body.history.version);
    assert.equal(afterFailure.body.history.legacyHistory.length, beforeFailure.body.history.legacyHistory.length);

    // Run the actual production guard, not a test-only bypass. Host spoofing
    // through forwarded headers must not authorize an off-site request.
    const oldEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const offsite = await request(otherUrl, "POST", command(afterFailure.body), operator.id,
        { origin: "https://unrelated.example.test", "x-forwarded-host": "unrelated.example.test" });
      assert.equal(offsite.status, 403);
      assert.equal(offsite.body.code, "CSRF_ORIGIN_REJECTED");
      assert.equal((await request(otherUrl, "POST", command(afterFailure.body), operator.id, { origin: base })).status, 200);
      assert.equal((await request(otherUrl, "POST", command(afterFailure.body), operator.id, { origin: "null" })).status, 403);
    } finally { process.env.NODE_ENV = oldEnv; }

    const activeForRace = await request(url);
    assert.equal((await request(url, "POST", command(activeForRace.body, "deactivate"))).status, 200);
    const raceState = await request(url);
    const competing = await Promise.all([request(url, "POST", command(raceState.body)), request(url, "POST", command(raceState.body))]);
    assert.deepEqual(competing.map(result => result.status).sort(), [200, 409]);
    assert.equal((await tools()).status, 200);
    await db.update(companies).set({ isActive: false }).where(eq(companies.id, profile.id));
    const restricted = await request(url);
    assert.equal(restricted.body.capabilities.canActivate, false);
    assert.equal(restricted.body.capabilities.code, "COMPANY_RELATIONSHIP_REQUIRED");
    const relationshipDenied = await request(url, "POST", command(restricted.body));
    assert.equal(relationshipDenied.status, 409);
    assert.equal(relationshipDenied.body.code, "COMPANY_RELATIONSHIP_REQUIRED");
    assert.equal((await tools()).status, 403);
    assert.equal((await request(url)).body.activation.bypassed, true, "relationship restriction never erases activation evidence");
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await pool.end();
  }
});
