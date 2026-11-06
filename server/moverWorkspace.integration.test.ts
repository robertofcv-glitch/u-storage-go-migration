import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { companies, moverProfiles, users, userRoles } from "@shared/schema";
import { registerOperationsPartnersRouter } from "./operationsPartnersRouter";
import { grantFixtureRolePermissions } from "./testSupport/currentRoleFixtures";

test("unified Mover profile keeps canonical ownership, validation and optional reads isolated", { timeout: 90000 }, async () => {
  await db.execute(sql.raw(await readFile("migrations/0069_mover_lifecycle.sql", "utf8")));
  const [operator, oldOwner, canonicalOwner, outsider, lifecycleAdmin] = await db.insert(users).values([
    { fullName: "Workspace operator", email: "workspace-operator@example.test" },
    { fullName: "Historical owner", email: "workspace-old@example.test" },
    { fullName: "Canonical owner", email: "workspace-owner@example.test" },
    { fullName: "Unrelated account", email: "workspace-outsider@example.test" },
    { fullName: "Lifecycle administrator", email: "workspace-lifecycle@example.test" },
  ]).returning();
  await db.insert(userRoles).values([
    { userId: operator.id, role: "operations", isActive: true },
    { userId: outsider.id, role: "mover", isActive: true },
    { userId: lifecycleAdmin.id, role: "super_admin", isActive: true },
  ]);
  await grantFixtureRolePermissions("operations", ["action:companies:manage"]);
  const [profile, other] = await db.insert(moverProfiles).values([
    { userId: oldOwner.id, companyName: "Workspace original", partnerStatus: "pending" },
    { userId: outsider.id, companyName: "Other company" },
  ]).returning();
  const [company] = await db.insert(companies).values({ name: profile.companyName,
    moverProfileId: profile.id, ownerUserId: canonicalOwner.id, classification: "partner" }).returning();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).clerkLocalUserId = req.header("x-outsider") ? outsider.id : req.header("x-lifecycle-admin") ? lifecycleAdmin.id : operator.id;
    (req as any).session = {};
    next();
  });
  app.use("/api", registerOperationsPartnersRouter());
  app.use((error: any, _req: any, res: any, _next: any) => res.status(500).json({ message: "Optional section failed" }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api/admin/operations/partners`;
  const request = (suffix: string, body?: unknown, outsiderRequest = false) => fetch(base + suffix, {
    method: body ? "PATCH" : "GET", headers: { "content-type": "application/json", ...(outsiderRequest ? { "x-outsider": "true" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  try {
    const first = await request(`/${profile.id}/profile`);
    assert.equal(first.status, 200);
    const data = await first.json();
    assert.deepEqual(data.owner, { id: canonicalOwner.id, fullName: canonicalOwner.fullName, email: canonicalOwner.email });
    assert.equal(data.companyId, company.id, "generalized and profile IDs need not match");
    assert.equal(JSON.stringify(data).includes(outsider.email!), false);
    assert.equal((await request(`/${profile.id}/profile`, undefined, true)).status, 403);
    assert.equal((await request(`/${profile.id}/profile`, { companyName: "blocked" }, true)).status, 403);
    const lifecycleRead = await request(`/${profile.id}/lifecycle`);
    assert.equal(lifecycleRead.status, 200);
    assert.equal((await lifecycleRead.json()).history.commandsAvailable, true);
    const transition = () => fetch(`${base}/${profile.id}/lifecycle`, { method: "POST",
      headers: { "content-type": "application/json", "x-lifecycle-admin": "true" },
      body: JSON.stringify({ action: "start_review", expectedVersion: 0, reason: "Begin scoped onboarding review" }) });
    assert.equal((await transition()).status, 200, "directory profile exposes the existing guarded lifecycle command");
    assert.equal((await (await request(`/${profile.id}`)).json()).partner.lifecycle, "under_review");
    assert.equal((await transition()).status, 409, "version conflicts retain the existing command protections");
    assert.equal((await request(`/${profile.id}/lifecycle`, undefined, true)).status, 403);
    for (const invalid of [
      { companyName: " " }, { companyName: "x".repeat(201) }, { ownerUserId: outsider.id },
      { userId: outsider.id }, { partnerStatus: "active" }, { verified: true }, { onboardingComplete: false },
      { operatingTimezone: "not-a-zone" }, { fleetSize: -1 }, { serviceAreas: ["CDMX", 1] }, { travelBufferMinutes: 1441 },
    ]) assert.equal((await request(`/${profile.id}/profile`, invalid)).status, 400);
    const saved = await request(`/${profile.id}/profile`, { companyName: " Workspace saved ", serviceAreas: ["CDMX"],
      businessEmail: "operations@example.test", fleetSize: 0, operatingTimezone: "America/Mexico_City",
      serviceCapabilities: ["packing"], travelBufferMinutes: 90 });
    assert.equal(saved.status, 200, await saved.clone().text());
    assert.equal((await (await request(`/${profile.id}/profile`)).json()).profile.companyName, "Workspace saved");
    const [canonical] = await db.select().from(companies).where(eq(companies.id, company.id));
    assert.equal(canonical.name, "Workspace saved");
    assert.equal(canonical.ownerUserId, canonicalOwner.id);
    assert.equal((await request(`/${profile.id}/profile`, { onboardingComplete: true }, true)).status, 403,
      "completion retains the Operations authorization boundary");
    const completed = await request(`/${profile.id}/profile`, { onboardingComplete: true });
    assert.equal(completed.status, 200, await completed.clone().text());
    const completion = (await completed.json()).profile;
    assert.equal(completion.onboardingComplete, true, "explicit completion works without changing business facts");
    assert.equal(completion.partnerStatus, "documents_review", "completion never approves the company");
    assert.equal((await request(`/${profile.id}/profile`, { companyName: " ", onboardingComplete: true })).status, 400,
      "completion cannot certify an invalid profile");
    const [unchanged] = await db.select().from(moverProfiles).where(eq(moverProfiles.id, other.id));
    assert.equal(unchanged.companyName, "Other company");
    assert.equal((await request(`/legacy/${profile.id}`)).status, 200);
    assert.equal((await (await request(`/legacy/${oldOwner.id}`)).json()).id, profile.id);
    await db.insert(moverProfiles).values({ userId: oldOwner.id, companyName: "Second historical company" });
    assert.equal((await request(`/legacy/${oldOwner.id}`)).status, 409, "never guess a multi-company owner's identity");
    await db.execute(sql`ALTER TABLE dispatch_assignments RENAME TO workspace_unprepared_assignments`);
    assert.equal((await request(`/${profile.id}/commitments`)).status, 500);
    const core = await request(`/${profile.id}`);
    assert.equal(core.status, 200, "missing optional jobs must not block the core company");
    assert.equal((await core.json()).partner.id, profile.id);
    assert.equal((await request(`/${profile.id}/profile`)).status, 200);
    await db.execute(sql`ALTER TABLE mover_profiles DROP COLUMN operating_timezone`);
    const withoutScheduling = await request(`/${profile.id}`);
    assert.equal(withoutScheduling.status, 200, "optional scheduling columns must not block the directory or shell");
    assert.equal((await withoutScheduling.json()).partner.operatingTimezone, null);
    const generalWithoutScheduling = await request(`/${profile.id}/profile`);
    assert.equal(generalWithoutScheduling.status, 200, "General opens without optional scheduling columns");
    const unavailableProfile = await generalWithoutScheduling.json();
    assert.ok(unavailableProfile.unavailableFields.includes("operatingTimezone"));
    assert.equal(unavailableProfile.profile.operatingTimezone, null);
    assert.equal((await request(`/${profile.id}/profile`, { description: "Still editable without scheduling" })).status, 200);
    assert.equal((await request(`/${profile.id}/profile`, { operatingTimezone: "America/Mexico_City" })).status, 409,
      "unsupported optional writes fail explicitly without blocking core profile edits");
    assert.equal((await (await request(`/${profile.id}/profile`)).json()).profile.description, "Still editable without scheduling");
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await pool.end();
  }
});
