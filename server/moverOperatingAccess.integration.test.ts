import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { registerOperationsPartnersRouter } from "./operationsPartnersRouter";
import { requireCompanyPermission } from "./companyAuthorization";
import { companies, moverProfiles, users, userRoles, partnerCompanyMemberships, companyMemberships, activityLogs } from "@shared/schema";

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
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-fixture-user") || operator.id;
    req.session = { activePlatformRole: "operations", activePartnerCompanyId: req.header("x-fixture-company") || profile.id,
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
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await pool.end();
  }
});
