import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "./db";
import { activityLogs, adminPermissions, platformInvitations, platformRoles, platformRoleModules, sessions, userRoles, users } from "@shared/schema";
import { createManagedRole, platformRoleManagementRouter } from "./platformRoleManagement";
import { getPlatformAdminAccess, requireAdmin, requireAdminPermission, requirePlatformPermission } from "./authMiddleware";
import { isRetiredPlatformRole } from "./platformRoleRetirement";
import { previewPlatformRoleReconciliation } from "./platformRoleReconciliation";
import { canAccessAdminPage, canSeeAdminLink } from "@shared/adminPageAccess";
import { platformRoleLabel } from "@shared/platformAdmin";
import { assignPlatformAdminRole } from "./adminAccess";
import { quoteAuditContext } from "./quoteAuditContext";
import { readFile } from "node:fs/promises";
import { SALES_SECTIONS, SECTION_POLICY_KEYS, materializeSectionPermissions } from "@shared/sectionPermissions";

test("role lifecycle, reference resolution, selected-role API matrix and stale authority", { timeout: 90_000 }, async t => {
  const root = randomUUID(), reader = randomUUID();
  const [legacyDefinition] = await db.insert(platformRoles).values({ slug: "legacy_admin", name: "Admin", isSystem: true }).returning();
  await db.insert(platformRoleModules).values({ roleId: legacyDefinition.id, moduleKey: "module:role_management" });
  await db.insert(users).values([{ id: root }, { id: reader }]);
  await db.insert(userRoles).values([{ userId: root, role: "admin" }, { userId: root, role: "super_admin" },
    { userId: reader, role: "admin" }]);
  await db.insert(adminPermissions).values([{ userId: root, isSuperAdmin: false }, { userId: reader, canManageQuotes: true }]);
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.get("x-reader") ? reader : root;
    req.session = { activePlatformRole: req.get("x-role") || "super_admin",
      ...(req.get("x-impersonate") ? { originalAdminUser: { id: root }, impersonatedUser: { id: reader } } : {}) };
    quoteAuditContext.run({ actorId: req.clerkLocalUserId }, next);
  });
  app.use("/api/admin/platform-roles", platformRoleManagementRouter());
  for (const module of ["quotes", "payments", "users", "future"]) {
    app.get(`/api/admin/${module}`, requireAdmin, requirePlatformPermission(`module:${module}`), (_req, res) => res.sendStatus(204));
  }
  app.post("/api/admin/quote-command", requireAdmin, requirePlatformPermission("module:quotes"), requireAdminPermission("canManageQuotes"), (_req, res) => res.sendStatus(204));
  for (const path of ["/api/admin/quotes/my-sales-results", "/api/admin/assisted-quotes/drafts", "/api/admin/quote-workflow-statuses"])
    app.get(path, requireAdmin, requirePlatformPermission("module:quotes"), (_req, res) => res.sendStatus(204));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(r => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  const request = (path: string, method = "GET", data?: any, headers: any = {}) => fetch(url + path, {
    method, headers: { "Content-Type": "application/json", ...headers }, body: data === undefined ? undefined : JSON.stringify(data),
  });
  const catalog = async () => (await (await request("/api/admin/platform-roles")).json()).roles;
  const get = async (id: string) => (await catalog()).find((r: any) => r.id === id);
  const patch = (role: any, data: any) => request(`/api/admin/platform-roles/${role.id}`, "PATCH", { revision: role.revision, ...data });
  let custom: any, builtin: any;
  try {
    await t.test("create allows duplicate display names but not reserved identity or wildcard", async () => {
      const created = await request("/api/admin/platform-roles", "POST", { slug: "custom_operations", name: "Operaciones", modules: ["module:quotes", "module:payments"] });
      assert.equal(created.status, 201, await created.clone().text()); custom = await created.json();
      builtin = (await catalog()).find((r: any) => r.slug === "operations");
      assert.notEqual(custom.id, builtin.id);
      assert.notDeepEqual(custom.modules, builtin.modules);
      for (const body of [{ slug: "operations", name: "Other", modules: [] }, { slug: "admin", name: "Bad", modules: [] },
        { slug: "bad_wildcard", name: "Bad", modules: ["*"] }])
        assert.equal((await request("/api/admin/platform-roles", "POST", body)).status, 400);
    });
    await t.test("builtin edits show stored names without identity changes; stale save cannot undo revocation", async () => {
      const changed = await patch(builtin, { name: "Dispatch reviewed", description: "Edited built-in", modules: ["module:quotes"], isActive: true });
      assert.equal(changed.status, 200, await changed.clone().text());
      const fresh = await get(builtin.id);
      assert.equal(fresh.slug, "operations");
      assert.equal(platformRoleLabel(fresh, "es"), "Dispatch reviewed");
      assert.equal((await patch(builtin, { modules: builtin.modules })).status, 409);
      await db.insert(userRoles).values([{ userId: reader, role: "operations" }, { userId: root, role: custom.slug }, { userId: reader, role: custom.slug }]);
      const access = await getPlatformAdminAccess(reader, "operations");
      assert.equal(access.availablePlatformRoles.find(r => r.slug === "operations")?.name, "Dispatch reviewed");
      assert.deepEqual(access.effectivePermissions, ["module:quotes"]);
      const legacy = (await catalog()).find((r: any) => r.slug === "legacy_admin");
      const legacySaved = await patch(legacy, { name: "Historical administrators", modules: legacy.modules });
      assert.equal(legacySaved.status, 200, await legacySaved.clone().text());
      assert.deepEqual((await get(legacy.id)).modules, legacy.modules, "preserve legacy marker without granting management");
    });
    await t.test("selected role, navigation, URLs and API reads/writes agree, not assigned union or legacy super", async () => {
      const headers = { "x-reader": "1", "x-role": "operations" };
      for (const key of ["quotes", "payments", "users"]) {
        const allowed = key === "quotes";
        assert.equal((await request(`/api/admin/${key}`, "GET", undefined, headers)).status, allowed ? 204 : 403);
        assert.equal(canAccessAdminPage(`/admin/dashboard/${key}`, ["module:quotes"]), allowed);
        assert.equal(canSeeAdminLink({ permission: `module:${key}` }, ["module:quotes"]), allowed);
      }
      assert.equal((await request("/api/admin/quote-command", "POST", {}, headers)).status, 403, "module access alone is read-only");
      assert.equal((await patch(await get(builtin.id), { modules: ["module:quotes", "action:quotes:manage"] })).status, 200);
      assert.equal((await request("/api/admin/quote-command", "POST", {}, headers)).status, 204);
      await db.update(adminPermissions).set({ canManageQuotes: false }).where(eq(adminPermissions.userId, reader));
      assert.equal((await request("/api/admin/quote-command", "POST", {}, headers)).status, 204, "historical flags cannot veto role-owned actions");
      assert.equal((await patch(await get(builtin.id), { modules: ["module:quotes"] })).status, 200);
      assert.equal((await request("/api/admin/quote-command", "POST", {}, headers)).status, 403, "revoked role action is denied");
      assert.equal((await request("/api/admin/payments", "GET", undefined, { "x-reader": "1", "x-role": custom.slug })).status, 204);
      for (const headers of [{ "x-role": custom.slug }, { "x-reader": "1", "x-role": "operations" }, { "x-impersonate": "1" }]) {
        for (const [path, method, data] of [
          ["/api/admin/platform-roles", "GET", undefined], ["/api/admin/platform-roles", "POST", { slug: "escape", name: "Escape" }],
          [`/api/admin/platform-roles/${custom.id}`, "PATCH", { revision: custom.revision, modules: ["*"] }],
          [`/api/admin/platform-roles/${custom.id}`, "DELETE", {}],
          ["/api/admin/platform-roles/operations-review", "GET", undefined],
        ] as const) assert.equal((await request(path, method, data, headers)).status, 403);
      }
      assert.equal((await request("/api/admin/future")).status, 204, "wildcard includes future sections");
    });
    await t.test("deactivation and section removal revoke existing selections without signing out", async () => {
      const role = await get(builtin.id);
      assert.equal((await patch(role, { isActive: false })).status, 200);
      assert.deepEqual((await getPlatformAdminAccess(reader, "operations")).effectivePermissions, []);
      assert.equal((await request("/api/admin/quotes", "GET", undefined, { "x-reader": "1", "x-role": "operations" })).status, 403);
      assert.equal((await patch(await get(builtin.id), { isActive: true, modules: [] })).status, 200);
      assert.deepEqual((await getPlatformAdminAccess(reader, "operations")).effectivePermissions, []);
    });
    await t.test("concurrent editors cannot overwrite the winner, and audit failure rolls back the complete change", async () => {
      const before = await get(builtin.id);
      const saves = await Promise.all([patch(before, { modules: ["module:quotes"] }), patch(before, { modules: ["module:payments"] })]);
      assert.deepEqual(saves.map(r => r.status).sort(), [200, 409]);
      const winner = await get(builtin.id);
      await db.execute(sql`create function reject_role_audit_fixture() returns trigger language plpgsql as $$
        begin if NEW.action='platform_role.updated' then raise exception 'Synthetic audit unavailable'; end if;
        return NEW; end $$;
        create trigger reject_role_audit_fixture before insert on activity_logs for each row execute function reject_role_audit_fixture()`);
      try {
        assert.equal((await patch(winner, { name: "Must not persist", modules: [] })).status, 500);
        assert.deepEqual(await get(builtin.id), winner);
      } finally {
        await db.execute(sql`drop trigger reject_role_audit_fixture on activity_logs; drop function reject_role_audit_fixture()`);
      }
    });
    await t.test("canonical Super Admin cannot lose recovery, but metadata is editable", async () => {
      const role = (await catalog()).find((r: any) => r.slug === "super_admin");
      assert.equal((await patch(role, { isActive: false })).status, 400);
      assert.equal((await patch(role, { modules: [] })).status, 400);
      assert.equal((await request(`/api/admin/platform-roles/${role.id}`, "DELETE", {})).status, 400);
      assert.equal((await patch(role, { name: "Recovery owner" })).status, 200);
      assert.deepEqual((await getPlatformAdminAccess(root, "super_admin")).effectivePermissions, ["*"]);
      await assert.rejects(assignPlatformAdminRole({ targetUserId: root, actorId: root, newRole: custom.slug }),
        /SUPERADMIN_REQUIRED/, "multiple retained identities cannot silently select Root for a direct command");
      await assert.rejects(assignPlatformAdminRole({ targetUserId: root, actorId: root, newRole: custom.slug,
        reviewer: { id: root, activeRole: "super_admin" } }),
        /last active Super Admin/);
      assert.deepEqual((await getPlatformAdminAccess(root, "super_admin")).effectivePermissions, ["*"]);
    });
    await t.test("target-specific duplicate preview does not consolidate or expand either policy", async () => {
      const preview = await (await request(`/api/admin/platform-roles/operations-review?sourceId=${custom.id}`)).json();
      assert.equal(preview.sourceId, custom.id);
      assert.equal(preview.canonicalId, builtin.id);
      assert.equal(preview.completed, false);
      assert.deepEqual((await get(custom.id)).modules, custom.modules);
      assert.equal((await request("/api/admin/platform-roles/operations-review", "POST", {
        sourceId: custom.id, digest: "stale", confirmDuplicateIdentity: true, approvePolicyDifferences: true,
      })).status, 409);
      assert.equal(await isRetiredPlatformRole(db, custom.id), false);
    });
    await t.test("split sections use normal role writes, fail safely before registry readiness and revoke live API access", async () => {
      const source = await readFile("migrations/0076_current_platform_role_authority.sql", "utf8");
      const registry = source.match(/CREATE OR REPLACE FUNCTION platform_known_permission_keys\(\)[\s\S]*?\$\$[\s\S]*?\$\$;/)![0];
      const oldRegistry = registry.replace(` '${SECTION_POLICY_KEYS.join("','")}',\n`, "");
      await db.execute(sql.raw(oldRegistry));
      const body = { slug: "split_sales", name: "Separate Sales pages",
        modules: materializeSectionPermissions([SALES_SECTIONS.overview]) };
      const blocked = await request("/api/admin/platform-roles", "POST", body);
      assert.equal(blocked.status, 409);
      assert.equal((await catalog()).some((role: any) => role.slug === body.slug), false);
      await db.execute(sql.raw(registry));
      const response = await request("/api/admin/platform-roles", "POST", body);
      assert.equal(response.status, 201, await response.clone().text());
      let split = await response.json();
      await db.insert(userRoles).values({ userId: reader, role: split.slug });
      const headers = { "x-reader": "1", "x-role": split.slug };
      assert.equal((await request("/api/admin/quotes/my-sales-results", "GET", undefined, headers)).status, 204);
      for (const path of ["/api/admin/quotes", "/api/admin/assisted-quotes/drafts", "/api/admin/quote-workflow-statuses"])
        assert.equal((await request(path, "GET", undefined, headers)).status, 403, path);
      assert.equal((await request("/api/admin/quote-command", "POST", {}, headers)).status, 403);
      const saved = await patch(split, { modules: materializeSectionPermissions(["module:quotes"])
        .filter(key => key !== SALES_SECTIONS.stages) });
      assert.equal(saved.status, 200, await saved.clone().text());
      split = await saved.json();
      assert.equal((await request("/api/admin/quotes", "GET", undefined, headers)).status, 204);
      assert.equal((await request("/api/admin/quote-workflow-statuses", "GET", undefined, headers)).status, 403);
      assert.equal((await patch(split, { modules: ["module:quotes"] })).status, 400,
        "old-editor payload cannot restore explicitly revoked section access");
      assert.deepEqual((await get(split.id)).modules, split.modules);
      assert.ok((await db.select().from(activityLogs).where(and(eq(activityLogs.entityId, split.id),
        eq(activityLogs.action, "platform_role.updated")))).length > 0);
    });
    await t.test("retirement requires fresh reference preview, confirmation and explicit resolution", async () => {
      await db.insert(platformInvitations).values({ id: "invitation-role-retirement", fullName: "Fixture", email: "retire@example.test",
        roleSlug: custom.slug, roleFingerprint: "approved-fixture", status: "pending", deliveryStatus: "provider_accepted" });
      await db.insert(sessions).values({ sid: "selected-fixture", sess: { activePlatformRole: custom.slug }, expire: new Date(Date.now() + 60000) });
      const preview = async (id: string) => (await (await request(`/api/admin/platform-roles/${id}/impact`)).json());
      const impact = await preview(custom.id);
      assert.equal(impact.assignments.filter((r: any) => r.isActive).length, 2);
      assert.equal(impact.invitations.length, 1); assert.equal(impact.selections.length, 1);
      const approval = { digest: impact.digest, confirmSlug: custom.slug };
      assert.equal((await request(`/api/admin/platform-roles/${custom.id}`, "DELETE", approval)).status, 409);
      await db.update(platformInvitations).set({ deliveryStatus: "uncertain" }).where(eq(platformInvitations.id, "invitation-role-retirement"));
      const uncertain = await preview(custom.id);
      assert.equal((await request(`/api/admin/platform-roles/${custom.id}`, "DELETE", { ...approval, digest: uncertain.digest, resolveReferences: true })).status, 409);
      await db.update(platformInvitations).set({ deliveryStatus: "provider_accepted" }).where(eq(platformInvitations.id, "invitation-role-retirement"));
      await db.update(platformInvitations).set({ version: 2 }).where(eq(platformInvitations.id, "invitation-role-retirement"));
      assert.equal((await request(`/api/admin/platform-roles/${custom.id}`, "DELETE", { ...approval, resolveReferences: true })).status, 409);
      const fresh = await preview(custom.id);
      assert.equal((await request(`/api/admin/platform-roles/${custom.id}`, "DELETE", { ...approval, digest: fresh.digest, resolveReferences: true })).status, 200);
      assert.equal(await isRetiredPlatformRole(db, custom.id), true);
      assert.deepEqual((await getPlatformAdminAccess(root, custom.slug)).effectivePermissions, [], "no fallback to owned Super Admin");
      assert.deepEqual((await getPlatformAdminAccess(reader, custom.slug)).effectivePermissions, []);
      assert.equal(await get(custom.id), undefined);
      assert.equal((await patch(custom, { isActive: true, modules: custom.modules })).status, 409);
      const [invitation] = await db.select().from(platformInvitations).where(eq(platformInvitations.id, "invitation-role-retirement"));
      assert.equal(invitation.status, "revoked");
      assert.equal(invitation.version, 3);
      assert.equal((await db.select().from(sessions).where(eq(sessions.sid, "selected-fixture")))[0].sess.activePlatformRole, custom.slug);
      const builtinImpact = await preview(builtin.id);
      assert.equal((await request(`/api/admin/platform-roles/${builtin.id}`, "DELETE", { digest: builtinImpact.digest, confirmSlug: "operations", resolveReferences: true })).status, 200);
      const reconciliation = await previewPlatformRoleReconciliation();
      assert.equal(reconciliation.changes.some(r => r.slug === "operations"), false);
      assert.ok(await db.query.platformRoles.findFirst({ where: eq(platformRoles.id, builtin.id) }), "retained definition blocks reseeding");
      assert.equal((await db.select().from(activityLogs).where(and(eq(activityLogs.entityId, custom.id), eq(activityLogs.action, "platform_role.retired")))).length, 1);
    });
  } finally { await new Promise<void>((r, reject) => server.close(e => e ? reject(e) : r())); }
});

test("missing definitions and retained audit history cannot be reused as new role identities", async () => {
  const root = randomUUID(), target = randomUUID(), suffix = root.slice(0, 8);
  const retained = `retained_${suffix}`, fresh = `fresh_${suffix}`;
  await db.insert(users).values([{ id: root }, { id: target }]);
  await db.insert(userRoles).values([{ userId: root, role: "super_admin" },
    { userId: target, role: retained }]);
  await db.insert(adminPermissions).values([{ userId: root, isSuperAdmin: false },
    { userId: target, isSuperAdmin: true }]);
  const actor = { id: root, activeRole: "super_admin" }, policy = { name: "Same display name", modules: ["module:quotes"] };
  await assert.rejects(createManagedRole(actor, { ...policy, slug: retained }), /retained allocations/);
  assert.deepEqual((await getPlatformAdminAccess(target)).effectivePermissions, []);
  await createManagedRole(actor, { ...policy, slug: fresh });
  // Simulate already-missing historical data, never an application deletion path.
  await db.delete(platformRoles).where(eq(platformRoles.slug, fresh));
  await assert.rejects(createManagedRole(actor, { ...policy, slug: fresh }), /retained allocations/);
  await createManagedRole(actor, { ...policy, slug: `distinct_${suffix}` });
  assert.equal((await db.select().from(platformRoles).where(eq(platformRoles.slug, `distinct_${suffix}`))).length, 1,
    "display names neither merge nor reserve unrelated stable identities");
});
