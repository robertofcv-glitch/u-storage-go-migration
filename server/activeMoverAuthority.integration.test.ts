import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { companies, companyMemberships, moverProfiles, partnerCompanyMemberships, partnerParticipation, users, userRoles,
  partnerVehicles, activityLogs } from "@shared/schema";
import { activationParticipationReview, reconcileActivationParticipation, setMoverOperatingAccess, readMoverOperatingAccess, activationCapabilities } from "./services/moverOperatingAccess";
import { assertPartnerEligibility, configurePartnerParticipation } from "./services/partnerParticipation";
import { assertCompanyCommand, companyCommandContext } from "./companyCommandAuthority";
import { updateVehicle } from "./services/vehicleAvailability";

after(() => pool.end());

async function fixture() {
  const [staff, owner] = await db.insert(users).values([
    { email: `${randomUUID()}@example.test` }, { email: `${randomUUID()}@example.test` },
  ]).returning();
  await db.insert(userRoles).values([{ userId: staff.id, role: "super_admin" }, { userId: owner.id, role: "mover" }]);
  const [profile] = await db.insert(moverProfiles).values({ companyName: "Unfinished partner", userId: owner.id,
    partnerStatus: "pending", onboardingComplete: false }).returning();
  await db.insert(companies).values({ id: profile.id, moverProfileId: profile.id, classification: "partner",
    name: profile.companyName, ownerUserId: owner.id });
  const [member] = await db.insert(partnerCompanyMemberships).values({ companyId: profile.id, userId: owner.id,
    status: "active", role: "owner", acceptedAt: new Date() }).returning();
  await db.insert(companyMemberships).values({ id: member.id, companyId: profile.id, userId: owner.id,
    status: "active", role: "owner", acceptedAt: member.acceptedAt });
  const actor = { userId: staff.id, role: "super_admin" };
  const activate = async () => {
    const [live] = await db.select().from(moverProfiles).where(eq(moverProfiles.id, profile.id));
    return setMoverOperatingAccess(profile.id, actor, { action: "activate", bypassRequirements: true,
      expectedVersion: 0, expectedUpdatedAt: live.updatedAt.toISOString(), reason: "Reviewed synthetic activation" });
  };
  return { staff, owner, profile, member, actor, activate };
}

test("activation atomically initializes both methods without inventing evidence and preserves later restrictions", async () => {
  // Exercise retained production status history, without weakening audit guards.
  await db.execute(sql`ALTER TABLE mover_lifecycle_events RENAME TO active_authority_lifecycle_unprepared`);
  const f = await fixture();
  await f.activate();
  const [profile] = await db.select().from(moverProfiles).where(eq(moverProfiles.id, f.profile.id));
  assert.equal(profile.onboardingComplete, false);
  assert.equal(profile.operatingToolsOverride, true);
  for (const method of ["directAllocation", "bidding"] as const)
    await db.transaction(tx => assertPartnerEligibility(profile.id, method, tx));
  const [settings] = await db.select().from(partnerParticipation).where(eq(partnerParticipation.moverProfileId, profile.id));
  assert.equal(settings.version, 1);
  await configurePartnerParticipation(profile.id, f.staff.id, { enabled: true, directAllocation: false, bidding: true,
    isInternal: false, version: 1 });
  await f.activate(); // Must not reset an explicit restriction or create another version.
  const [active] = await db.select().from(moverProfiles).where(eq(moverProfiles.id, profile.id));
  await setMoverOperatingAccess(profile.id, f.actor, { action: "deactivate", bypassRequirements: true, expectedVersion: 0,
    expectedUpdatedAt: active.updatedAt.toISOString(), reason: "Synthetic deactivation preserves settings" });
  await f.activate();
  await assert.rejects(db.transaction(tx => assertPartnerEligibility(profile.id, "directAllocation", tx)), /not reviewed/);
  await db.transaction(tx => assertPartnerEligibility(profile.id, "bidding", tx));
  assert.equal((await activationParticipationReview(profile.id)).code, "EXPLICIT_SETTINGS_PRESERVED");

  const failure = await fixture();
  await db.execute(sql`CREATE FUNCTION fixture_fail_participation() RETURNS trigger LANGUAGE plpgsql AS
    $$ BEGIN RAISE EXCEPTION 'fixture participation unavailable'; END $$`);
  await db.execute(sql`CREATE TRIGGER fixture_fail_participation BEFORE INSERT ON partner_participation
    FOR EACH ROW EXECUTE FUNCTION fixture_fail_participation()`);
  try {
    await assert.rejects(failure.activate(), (error: any) => /fixture participation unavailable/.test(error.cause?.message || error.message));
  } finally { await db.execute(sql`DROP TRIGGER fixture_fail_participation ON partner_participation`); }
  assert.equal((await db.select().from(moverProfiles).where(eq(moverProfiles.id, failure.profile.id)))[0].partnerStatus, "pending");
  assert.equal((await db.select().from(activityLogs).where(eq(activityLogs.companyId, failure.profile.id))).length, 0);

  const auditFailure = await fixture();
  await db.execute(sql`CREATE FUNCTION fixture_fail_complete_activation() RETURNS trigger LANGUAGE plpgsql AS
    $$ BEGIN RAISE EXCEPTION 'fixture activation audit unavailable'; END $$`);
  await db.execute(sql`CREATE TRIGGER fixture_fail_complete_activation BEFORE INSERT ON activity_logs
    FOR EACH ROW WHEN (NEW.action = 'company.activation_changed') EXECUTE FUNCTION fixture_fail_complete_activation()`);
  try {
    await assert.rejects(auditFailure.activate(), (error: any) =>
      /fixture activation audit unavailable/.test(error.cause?.message || error.message));
  } finally { await db.execute(sql`DROP TRIGGER fixture_fail_complete_activation ON activity_logs`); }
  assert.equal((await db.select().from(partnerParticipation).where(eq(partnerParticipation.moverProfileId, auditFailure.profile.id))).length, 0);
  assert.equal((await db.select().from(moverProfiles).where(eq(moverProfiles.id, auditFailure.profile.id)))[0].operatingToolsOverride, false);
});

test("legacy missing settings require exact reviewed reconciliation; retries preserve explicit restrictions", async () => {
  const f = await fixture();
  await db.update(moverProfiles).set({ partnerStatus: "active", operatingToolsOverride: true }).where(eq(moverProfiles.id, f.profile.id));
  const review = await activationParticipationReview(f.profile.id);
  assert.equal(review.code, "REVIEW_REQUIRED");
  assert.equal((await db.select().from(partnerParticipation).where(eq(partnerParticipation.moverProfileId, f.profile.id))).length, 0);
  const input = { confirmed: true, fingerprint: review.fingerprint, reason: "Reviewed missing legacy initialization" };
  await assert.rejects(reconcileActivationParticipation(f.profile.id, { userId: f.owner.id }, input), /authority/);
  await assert.rejects(reconcileActivationParticipation(f.profile.id, f.actor, { ...input, fingerprint: "0".repeat(64) }), /Review again/);
  assert.equal((await reconcileActivationParticipation(f.profile.id, f.actor, input)).replayed, false);
  await configurePartnerParticipation(f.profile.id, f.staff.id, { enabled: false, directAllocation: false, bidding: false,
    isInternal: false, version: 1 });
  assert.equal((await reconcileActivationParticipation(f.profile.id, f.actor, input)).replayed, true);
  assert.equal((await activationParticipationReview(f.profile.id)).settings?.enabled, false);
});

test("resource transaction rechecks deactivation, role, identity and request company after middleware", async () => {
  const f = await fixture();
  await f.activate();
  const [vehicle] = await db.insert(partnerVehicles).values({ moverProfileId: f.profile.id, name: "Local truck" }).returning();
  const actor = { userId: f.owner.id, membershipId: f.member.id, companyId: f.profile.id, permission: "fleet:manage" as const };
  const save = () => companyCommandContext.run(actor, () => updateVehicle(vehicle.id, f.profile.id, { name: "Changed" }));
  await save();
  await db.update(moverProfiles).set({ partnerStatus: "inactive" }).where(eq(moverProfiles.id, f.profile.id));
  await assert.rejects(save(), /Active authorized/);
  await db.update(moverProfiles).set({ partnerStatus: "active" }).where(eq(moverProfiles.id, f.profile.id));
  await db.update(users).set({ isActive: false }).where(eq(users.id, f.owner.id));
  await assert.rejects(save(), /Active authorized/);
  await db.update(users).set({ isActive: true }).where(eq(users.id, f.owner.id));
  await db.update(userRoles).set({ isActive: false }).where(eq(userRoles.userId, f.owner.id));
  await assert.rejects(save(), /Active authorized/);
  await db.update(userRoles).set({ isActive: true }).where(eq(userRoles.userId, f.owner.id));
  for (const role of ["operative", "viewer", "accountant"]) {
    await db.update(partnerCompanyMemberships).set({ role }).where(eq(partnerCompanyMemberships.id, f.member.id));
    await assert.rejects(save(), /Active authorized/);
  }
  await db.update(partnerCompanyMemberships).set({ role: "owner" }).where(eq(partnerCompanyMemberships.id, f.member.id));
  await assert.rejects(db.transaction(tx => assertCompanyCommand(tx, randomUUID(), actor)), /Active authorized/);
  await db.update(partnerCompanyMemberships).set({ status: "suspended" }).where(eq(partnerCompanyMemberships.id, f.member.id));
  await assert.rejects(save(), /Active authorized/);
  assert.equal((await db.select().from(partnerVehicles).where(eq(partnerVehicles.id, vehicle.id)))[0].name, "Changed");
});

test("deactivation that commits while a stale resource editor waits prevents its write", async () => {
  const f = await fixture();
  await f.activate();
  const [vehicle] = await db.insert(partnerVehicles).values({ moverProfileId: f.profile.id, name: "Before race" }).returning();
  let unlock!: () => void;
  let locked!: () => void;
  const ready = new Promise<void>(resolve => { locked = resolve; });
  const release = new Promise<void>(resolve => { unlock = resolve; });
  const deactivation = db.transaction(async tx => {
    await tx.update(moverProfiles).set({ partnerStatus: "inactive" }).where(eq(moverProfiles.id, f.profile.id));
    locked();
    await release;
  });
  await ready;
  const write = companyCommandContext.run({ userId: f.owner.id, membershipId: f.member.id, companyId: f.profile.id,
    permission: "fleet:manage" }, () => updateVehicle(vehicle.id, f.profile.id, { name: "Stale change" }));
  const rejected = assert.rejects(write, /Active authorized/);
  unlock();
  await Promise.all([deactivation, rejected]);
  assert.equal((await db.select().from(partnerVehicles).where(eq(partnerVehicles.id, vehicle.id)))[0].name, "Before race");
});

test("missing participation schema explicitly prevents partial activation", async () => {
  const f = await fixture();
  const active = await fixture();
  await active.activate();
  await db.execute(sql`ALTER TABLE partner_participation RENAME TO unavailable_activation_participation`);
  try {
    await assert.rejects(f.activate(), (error: any) => error.status === 503);
    assert.equal((await db.select().from(moverProfiles).where(eq(moverProfiles.id, f.profile.id)))[0].partnerStatus, "pending");
    const state = await readMoverOperatingAccess(active.profile.id);
    const capabilities = await activationCapabilities(active.profile.id, active.actor, state.available, state.participationAvailable);
    assert.equal(capabilities.canActivate, false);
    assert.equal(capabilities.canDeactivate, true, "revocation never needs participation initialization storage");
    await setMoverOperatingAccess(active.profile.id, active.actor, { action: "deactivate", bypassRequirements: true,
      expectedVersion: 0, expectedUpdatedAt: state.updatedAt!.toISOString(), reason: "Synthetic outage revocation" });
    assert.equal((await db.select().from(moverProfiles).where(eq(moverProfiles.id, active.profile.id)))[0].partnerStatus, "inactive");
  } finally { await db.execute(sql`ALTER TABLE unavailable_activation_participation RENAME TO partner_participation`); }
});
