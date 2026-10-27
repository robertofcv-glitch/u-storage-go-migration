import test, { mock } from "node:test";
import { clerkClient } from "@clerk/express";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { users, userRoles, platformRoles, platformRoleModules, platformInvitations, sessions, activityLogs, authIdentities } from "@shared/schema";
import { PLATFORM_ROLE_PERMISSIONS, PLATFORM_CAPABILITIES, platformRoleLabel } from "@shared/platformAdmin";
import { getPlatformAdminAccess, activateCallerPlatformRole, requirePlatformPermission } from "./authMiddleware";
import { assignPlatformAdminRole } from "./adminAccess";
import { assignableRoles } from "./staffAccess";
import { savePlatformInvitation, acceptPlatformInvitation } from "./platformInvitations";
import { platformInvitationPolicyFingerprint } from "./platformInvitationPolicy";
import { applyOperationsConsolidation, previewOperationsConsolidation } from "./operationsRoleConsolidation";
import { isRetiredPlatformRole, OPERATIONS_RETIRED_ACTION } from "./platformRoleRetirement";
import { adminSidebarLinks } from "../client/src/lib/adminSidebar";
import { canSeeAdminLink } from "@shared/adminPageAccess";

test("Operations consolidation: reviewed policy, exact identity, atomic mapping and fail-closed sessions", async t => {
  // Stable synthetic SDK configuration is necessary for cached-client mocking.
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  const actor = randomUUID(), target = randomUUID(), overlap = randomUUID(), inactive = randomUUID(), revoked = randomUUID();
  const sourceId = randomUUID();
  const sourceSlug = `ops_duplicate_${sourceId.replaceAll("-", "")}`;
  const who = { id: actor, activeRole: "super_admin" };
  const [canonical] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "operations"));
  await db.delete(platformRoleModules).where(eq(platformRoleModules.roleId, canonical.id));
  await db.insert(platformRoleModules).values(PLATFORM_ROLE_PERMISSIONS.operations.map(moduleKey => ({ roleId: canonical.id, moduleKey })));
  await db.insert(platformRoles).values({ id: sourceId, slug: sourceSlug, name: "Operaciones", isSystem: true });
  await db.insert(platformRoleModules).values(PLATFORM_ROLE_PERMISSIONS.operations.map(moduleKey => ({ roleId: sourceId, moduleKey })));
  await db.insert(users).values([actor, target, overlap, inactive, revoked].map(id => ({ id, email: `${id}@example.test` })));
  await db.insert(userRoles).values([{ userId: actor, role: "admin" }, { userId: actor, role: "super_admin" },
    ...[target, overlap, inactive, revoked].flatMap(userId => [
      { userId, role: "admin" }, { userId, role: "client" }, { userId, role: "mover", isActive: false }]),
    { userId: target, role: sourceSlug }, { userId: target, role: sourceSlug },
    { userId: overlap, role: sourceSlug }, { userId: overlap, role: "operations" },
    { userId: inactive, role: sourceSlug, isActive: false },
    { userId: revoked, role: sourceSlug }, { userId: revoked, role: "operations", isActive: false }]);
  const source = (await db.select().from(platformRoles).where(eq(platformRoles.id, sourceId)))[0];
  const sourceModules = await db.select().from(platformRoleModules).where(eq(platformRoleModules.roleId, sourceId));
  const invitationId = randomUUID();
  await db.insert(platformInvitations).values([
    { id: invitationId, fullName: "Synthetic Invite", email: "synthetic@u-storage.com.mx", roleSlug: sourceSlug,
      issuerId: actor, roleFingerprint: platformInvitationPolicyFingerprint(source, sourceModules),
      status: "pending", tokenHash: "synthetic-hash", expiresAt: new Date(Date.now() + 86400_000) },
    { fullName: "Historical Invite", email: "history@example.test", roleSlug: sourceSlug,
      roleFingerprint: "historical-policy", status: "accepted" },
  ]);
  await db.insert(sessions).values({ sid: "synthetic-selection", expire: new Date(Date.now() + 86400_000),
    sess: { activePlatformRole: sourceSlug, privateEvidence: "MUST_NOT_APPEAR_IN_PREVIEW" } });
  const approve = async (digest: string, extra = {}) => applyOperationsConsolidation(who,
    { sourceId, digest, confirmDuplicateIdentity: true, ...extra });
  let approvedDigest = "";
  await t.test("preview discovers actual slug and accounts without contacts, tokens or session contents", async () => {
    const before = await db.select().from(userRoles);
    const plan = await previewOperationsConsolidation(sourceId);
    assert.equal(plan.candidates.find(row => row.id === sourceId)?.slug, sourceSlug);
    assert.equal(plan.accounts.length, 4);
    assert.equal(plan.invitations.length, 2);
    assert.equal(plan.selections.length, 1);
    assert.deepEqual(plan.review, []);
    assert.match(plan.held.join(), /inactive canonical/);
    assert.deepEqual(await db.select().from(userRoles), before);
    const text = JSON.stringify(plan);
    for (const secret of ["synthetic@u-storage", "synthetic-hash", "MUST_NOT_APPEAR", "synthetic-selection"])
      assert.equal(text.includes(secret), false);
    await assert.rejects(approve(plan.digest), /review required/);
    // Separate manual review resolves a contradictory fixture; the merge never reactivates it.
    await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, revoked), eq(userRoles.role, sourceSlug)));
  });
  await t.test("inactive, divergent, custom and changed invitation policies are held explicitly", async () => {
    await db.update(platformRoles).set({ isActive: false }).where(eq(platformRoles.id, sourceId));
    let plan = await previewOperationsConsolidation(sourceId);
    assert.match(plan.held.join(), /Inactive source/);
    await assert.rejects(approve(plan.digest, { approvePolicyDifferences: true }), /review required/);
    await db.update(platformRoles).set({ isActive: true, isSystem: false }).where(eq(platformRoles.id, sourceId));
    await db.insert(platformRoleModules).values({ roleId: sourceId, moduleKey: "module:pricing" });
    plan = await previewOperationsConsolidation(sourceId);
    assert.match(plan.review.join(), /custom definition/);
    assert.deepEqual(plan.differences.sourceToCanonical.removed, ["module:pricing"]);
    assert.match(plan.held.join(), /stored approved policy/);
    await assert.rejects(approve(plan.digest), /review required/);
    await db.delete(platformRoleModules).where(and(eq(platformRoleModules.roleId, sourceId), eq(platformRoleModules.moduleKey, "module:pricing")));
    await db.update(platformRoles).set({ isSystem: true }).where(eq(platformRoles.id, sourceId));
    // IDs in the original module set are unchanged, restoring the exact policy fingerprint.
    await db.update(platformInvitations).set({ deliveryStatus: "uncertain" }).where(eq(platformInvitations.id, invitationId));
    plan = await previewOperationsConsolidation(sourceId);
    assert.match(plan.held.join(), /delivery must be resolved/);
    await db.update(platformInvitations).set({ deliveryStatus: "provider_accepted" }).where(eq(platformInvitations.id, invitationId));
    await db.delete(platformRoleModules).where(and(eq(platformRoleModules.roleId, canonical.id), eq(platformRoleModules.moduleKey, PLATFORM_CAPABILITIES.SERVICE_OPERATIONS_EXECUTE)));
    plan = await previewOperationsConsolidation(sourceId);
    assert.match(plan.review.join(), /Canonical policy differs/);
    await assert.rejects(approve(plan.digest), /review required/);
    await db.insert(platformRoleModules).values({ roleId: canonical.id, moduleKey: PLATFORM_CAPABILITIES.SERVICE_OPERATIONS_EXECUTE });
  });
  await t.test("unauthorized, impersonated, unconfirmed and stale approvals cannot write", async () => {
    const plan = await previewOperationsConsolidation(sourceId);
    assert.deepEqual(plan.held, []);
    assert.deepEqual(plan.review, []);
    const before = await db.select().from(userRoles);
    await assert.rejects(applyOperationsConsolidation({ id: target }, { sourceId, digest: plan.digest, confirmDuplicateIdentity: true }), /SUPERADMIN_REQUIRED/);
    await assert.rejects(applyOperationsConsolidation({ ...who, impersonating: true }, { sourceId, digest: plan.digest, confirmDuplicateIdentity: true }), /SUPERADMIN_REQUIRED/);
    await assert.rejects(applyOperationsConsolidation(who, { sourceId, digest: plan.digest, confirmDuplicateIdentity: false }), /review required/);
    await db.update(platformInvitations).set({ version: 2 }).where(eq(platformInvitations.id, invitationId));
    await assert.rejects(approve(plan.digest), /fresh dry run/);
    assert.deepEqual(await db.select().from(userRoles), before);
  });
  await t.test("audit failure rolls back assignment, invitation and retirement changes together", async () => {
    const plan = await previewOperationsConsolidation(sourceId);
    const before = await db.select().from(userRoles);
    await db.execute(sql.raw(`CREATE FUNCTION reject_operations_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action = 'platform_role.operations_consolidated' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER reject_operations_audit BEFORE INSERT ON activity_logs FOR EACH ROW EXECUTE FUNCTION reject_operations_audit();`));
    try { await assert.rejects(approve(plan.digest), (error: any) => error.cause?.message === "synthetic audit failure"); }
    finally { await db.execute(sql.raw("DROP TRIGGER reject_operations_audit ON activity_logs; DROP FUNCTION reject_operations_audit()")); }
    assert.deepEqual(await db.select().from(userRoles), before);
    assert.equal((await db.select().from(platformInvitations).where(eq(platformInvitations.id, invitationId)))[0].roleSlug, sourceSlug);
    assert.equal(await isRetiredPlatformRole(db, sourceId), false);
  });
  const unrelated = (await db.select().from(userRoles)).filter(r => ![sourceSlug, "operations"].includes(r.role));
  const policies = await db.select().from(platformRoleModules);
  await t.test("approved merge is atomic, retains original grant provenance and never unions policies", async () => {
    const plan = await previewOperationsConsolidation(sourceId);
    approvedDigest = plan.digest;
    await approve(approvedDigest);
    const rows = await db.select().from(userRoles);
    assert.deepEqual(rows.filter(r => ![sourceSlug, "operations"].includes(r.role)), unrelated);
    for (const id of [target, overlap]) assert.equal(rows.filter(r => r.userId === id && r.role === "operations" && r.isActive).length, 1);
    for (const id of [inactive, revoked]) assert.equal(rows.filter(r => r.userId === id && r.role === "operations" && r.isActive).length, 0);
    assert.equal(rows.filter(r => r.role === sourceSlug && r.isActive).length, 0);
    assert.deepEqual(await db.select().from(platformRoleModules), policies);
    const invite = (await db.select().from(platformInvitations).where(eq(platformInvitations.id, invitationId)))[0];
    assert.equal(invite.roleSlug, "operations");
    assert.equal(invite.tokenHash, "synthetic-hash");
    assert.equal(invite.version, 3);
    const definition = (await db.select().from(platformRoles).where(eq(platformRoles.id, canonical.id)))[0];
    assert.equal(invite.roleFingerprint, platformInvitationPolicyFingerprint(definition, policies.filter(m => m.roleId === canonical.id)));
    assert.equal((await db.select().from(platformInvitations).where(eq(platformInvitations.status, "accepted")))[0].roleSlug, sourceSlug);
    const audit = (await db.select().from(activityLogs).where(eq(activityLogs.action, OPERATIONS_RETIRED_ACTION)))[0];
    assert.equal((audit.details as any).approvedDigest, approvedDigest);
    assert.equal((audit.details as any).before.accounts.length, 4);
    assert.equal((await db.select().from(sessions))[0].sess && ((await db.select().from(sessions))[0].sess as any).activePlatformRole, sourceSlug);
  });
  await t.test("stale session denies every module with no fallback; explicit canonical reselection recovers", async () => {
    const stale = await getPlatformAdminAccess(target, sourceSlug);
    assert.equal(stale.activePlatformRole, null);
    assert.deepEqual(stale.effectivePermissions, []);
    assert.equal(stale.availablePlatformRoles.length, 1);
    const req: any = { clerkLocalUserId: target, session: { activePlatformRole: sourceSlug } };
    const res: any = { status: (status: number) => { assert.equal(status, 403); return res; }, json: () => {} };
    await requirePlatformPermission("module:quotes")(req, res, () => assert.fail("stale selection authorized"));
    assert.equal((await activateCallerPlatformRole(req, sourceSlug)).ok, false);
    assert.equal((await activateCallerPlatformRole(req, "operations")).ok, true);
    const access = await getPlatformAdminAccess(target, req.session.activePlatformRole);
    assert.deepEqual(new Set(access.effectivePermissions), new Set(PLATFORM_ROLE_PERMISSIONS.operations));
    for (const permission of ["module:pricing", "module:payments", "module:settings", "module:database", "module:role_management",
      PLATFORM_CAPABILITIES.SERVICE_CX_CLOSE]) assert.equal(access.effectivePermissions.includes(permission), false);
    for (const permission of [PLATFORM_CAPABILITIES.SERVICE_OPERATIONS_EXECUTE, PLATFORM_CAPABILITIES.SERVICE_OPERATIONS_PREPARE])
      assert.equal(access.effectivePermissions.includes(permission), true);
    for (const link of adminSidebarLinks) if (["module:pricing", "module:payments", "module:database", "module:settings"].includes(link.permission!))
      assert.equal(canSeeAdminLink(link, access.effectivePermissions), false);
    assert.deepEqual((await getPlatformAdminAccess(actor)).effectivePermissions, ["*"]);
    assert.equal(canSeeAdminLink({ href: "/future", permission: "module:future" } as any, ["*"]), true);
  });
  await t.test("retired role cannot create new grants; one localized canonical option remains", async () => {
    const roles = await assignableRoles();
    assert.equal(roles.some((r: any) => r.id === sourceId), false);
    const options = roles.filter((r: any) => r.slug === "operations");
    assert.equal(options.length, 1);
    assert.equal(platformRoleLabel(options[0], "es-MX"), "Operaciones");
    assert.equal(platformRoleLabel(options[0], "en"), "Operations");
    assert.equal(platformRoleLabel({ slug: "unrelated", name: "Operaciones" }, "en"), "Operaciones");
    await assert.rejects(assignPlatformAdminRole({ actorId: actor, targetUserId: target, newRole: sourceSlug }), /active platform role/);
    await assert.rejects(savePlatformInvitation(who, { fullName: "Synthetic Invite", email: "new@u-storage.com.mx", roleSlug: sourceSlug }), /ROLE_NOT_ASSIGNABLE/);
    // A direct activation of the retained definition cannot bypass retirement.
    await db.update(platformRoles).set({ isActive: true }).where(eq(platformRoles.id, sourceId));
    assert.equal((await assignableRoles()).some((r: any) => r.id === sourceId), false);
    await assert.rejects(assignPlatformAdminRole({ actorId: actor, targetUserId: target, newRole: sourceSlug }), /Retired/);
    await db.update(platformRoles).set({ isActive: false }).where(eq(platformRoles.id, sourceId));
  });
  await t.test("same approved application is idempotent and cannot reactivate subsequently revoked canonical access", async () => {
    await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, target), eq(userRoles.role, "operations")));
    const before = await db.select().from(userRoles);
    assert.deepEqual(await approve(approvedDigest), { alreadyApplied: true });
    assert.deepEqual(await db.select().from(userRoles), before);
    assert.equal((await db.select().from(activityLogs).where(eq(activityLogs.action, OPERATIONS_RETIRED_ACTION))).length, 1);
    await assert.rejects(approve("not-the-approved-digest"), /fresh dry run/);
  });
  await t.test("an existing pending invitation grants canonical Operations only after verified acceptance", async () => {
    const invitee = randomUUID(), subject = `synthetic-${invitee}`;
    await db.insert(users).values({ id: invitee, email: "synthetic@u-storage.com.mx" });
    await db.insert(authIdentities).values({ userId: invitee, subject, initialVerifiedEmail: "synthetic@u-storage.com.mx" });
    const provider = mock.method(clerkClient.users, "getUser", async () => ({
      id: subject, primaryEmailAddressId: "primary", passwordEnabled: false, emailAddresses: [{
        id: "primary", emailAddress: "synthetic@u-storage.com.mx", verification: { status: "verified" },
      }],
    }));
    try {
      await acceptPlatformInvitation({ id: invitee }, { id: invitationId, tokenHash: "synthetic-hash" });
      const access = await getPlatformAdminAccess(invitee);
      assert.deepEqual(access.platformRoles, ["operations"]);
      assert.deepEqual(new Set(access.effectivePermissions), new Set(PLATFORM_ROLE_PERMISSIONS.operations));
      await assert.rejects(acceptPlatformInvitation({ id: invitee }, { id: invitationId, tokenHash: "synthetic-hash" }), /ALREADY_ACCEPTED/);
    } finally { provider.mock.restore(); }
  });
  await t.test("explicit approval of a divergent target never replaces customized canonical policy", async () => {
    const otherSourceId = randomUUID(), otherUser = randomUUID();
    await db.insert(users).values({ id: otherUser, email: `${otherUser}@example.test` });
    await db.insert(platformRoles).values({ id: otherSourceId, slug: "custom_ops_review", name: "Operaciones" });
    await db.insert(platformRoleModules).values({ roleId: otherSourceId, moduleKey: "module:pricing" });
    await db.insert(userRoles).values({ userId: otherUser, role: "custom_ops_review" });
    await db.delete(platformRoleModules).where(and(eq(platformRoleModules.roleId, canonical.id), eq(platformRoleModules.moduleKey, PLATFORM_CAPABILITIES.SERVICE_OPERATIONS_EXECUTE)));
    const before = await db.select().from(platformRoleModules);
    const plan = await previewOperationsConsolidation(otherSourceId);
    assert.deepEqual(plan.held, []);
    assert.equal(plan.review.length, 3);
    const approval = { sourceId: otherSourceId, digest: plan.digest, confirmDuplicateIdentity: true };
    await assert.rejects(applyOperationsConsolidation(who, approval), /review required/);
    await applyOperationsConsolidation(who, { ...approval, approvePolicyDifferences: true });
    assert.deepEqual(await db.select().from(platformRoleModules), before);
    const access = await getPlatformAdminAccess(otherUser);
    assert.equal(access.effectivePermissions.includes("module:pricing"), false);
    assert.equal(access.effectivePermissions.includes(PLATFORM_CAPABILITIES.SERVICE_OPERATIONS_EXECUTE), false);
  });
  await closeAccountDatabase();
  await pool.end();
});
