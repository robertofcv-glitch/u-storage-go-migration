import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { registerCompanyRouter } from "./companyRouter";
import { adminPermissions, companies, companyMemberships, moverProfiles, partnerCompanyMemberships,
  platformRoles, platformRoleModules, users, userRoles, activityLogs, partnerCrews, authIdentities } from "@shared/schema";

test("organization management: explicit creation, two-way access, invitations, lifecycle and authority", { timeout: 90_000 }, async t => {
  // Deliberately model an existing pre-rollout database with historical email
  // collisions. The dedicated account-email suite exercises the installed index.
  await db.execute(sql`DROP INDEX users_account_email_normalized_unique`);
  await db.execute(sql.raw(await readFile("migrations/admin_deletion_operations.sql", "utf8")));
  const admin = randomUUID(), owner = randomUUID(), person = randomUUID(), restricted = randomUUID(), inactive = randomUUID();
  for (const id of [admin, owner, person, restricted, inactive])
    await db.insert(users).values({ id, email: `${id}@example.test`, fullName: "Synthetic Account", isActive: id !== inactive });
  for (const id of [owner, person])
    await db.insert(authIdentities).values({ subject: `synthetic-account-${id}`, userId: id, initialVerifiedEmail: `${id}@example.test` });
  await db.insert(userRoles).values([{ userId: admin, role: "super_admin" }, { userId: person, role: "client" }]);
  await db.insert(adminPermissions).values({ userId: admin, isSuperAdmin: true });
  const [role] = await db.insert(platformRoles).values({ slug: "directory-only", name: "Directory" }).returning();
  await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:users" });
  await db.insert(userRoles).values([{ userId: restricted, role: "admin" }, { userId: restricted, role: role.slug }]);
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.clerkLocalUserId = req.headers["x-test-user"]; req.session = { save: (cb: any) => cb() }; next(); });
  app.use("/api", registerCompanyRouter());
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const request = async (path: string, method = "GET", body?: unknown, actor = admin) => {
    const res = await fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json", "x-test-user": actor },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: res.status, body: await res.json() };
  };
  const create = (classification: string, extra = {}) => request("/admin/companies", "POST",
    { name: `Synthetic ${classification}`, classification, ownerUserId: owner, ...extra });
  let client: any, mover: any, dual: any, personMembership: any;
  try {
    await t.test("recorded activity uses only audited actors, never signup, login fields or account targets", async () => {
      const registered = new Date("2026-01-01T12:00:00Z");
      const latest = new Date("2026-02-03T18:45:00Z");
      await db.update(users).set({ createdAt: registered, lastLoginAt: new Date("2026-12-01T12:00:00Z") }).where(eq(users.id, person));
      await db.insert(activityLogs).values([
        { userId: person, action: "client.company.created", createdAt: new Date("2026-02-01T12:00:00Z") },
        { userId: person, action: "rating.submitted", createdAt: latest },
        { userId: admin, action: "user.account.updated", entityType: "user", entityId: person, createdAt: new Date("2026-03-01T12:00:00Z") },
        { userId: person, actorRole: "system", action: "storage_catalog.synced", createdAt: new Date("2026-04-01T12:00:00Z") },
        { userId: person, action: "password_reset.requested", createdAt: new Date("2026-05-01T12:00:00Z") },
        { userId: person, action: "user.registered", createdAt: new Date("2026-06-01T12:00:00Z") },
        { userId: person, action: "unknown.historical", createdAt: new Date("2026-07-01T12:00:00Z") },
        { userId: null, action: "rating.submitted", createdAt: new Date("2026-08-01T12:00:00Z") },
      ]);
      for (const viewer of [admin, restricted]) {
        const response = await request("/admin/organization/users", "GET", undefined, viewer);
        assert.equal(response.status, 200);
        const row = response.body.users.find((u: any) => u.id === person);
        assert.equal(row.createdAt, registered.toISOString());
        assert.equal(row.lastActiveAt, latest.toISOString());
        assert.equal(response.body.users.find((u: any) => u.id === owner).lastActiveAt, null);
        assert.equal(response.body.users.filter((u: any) => u.id === person).length, 1);
      }
      assert.equal((await request("/admin/organization/users", "GET", undefined, person)).status, 403);
    });
    await t.test("client creation has only one company, owner relation and audit, with no Mover or role side effects", async () => {
      const profilesBefore = await db.select().from(moverProfiles);
      const rolesBefore = await db.select().from(userRoles).where(eq(userRoles.userId, owner));
      const result = await create("client");
      assert.equal(result.status, 201, JSON.stringify(result.body)); client = result.body;
      assert.equal(client.classification, "client"); assert.equal(client.moverProfileId, null);
      const members = await db.select().from(companyMemberships).where(eq(companyMemberships.companyId, client.id));
      assert.equal(members.length, 1); assert.equal(members[0].role, "owner");
      assert.equal((await db.select().from(moverProfiles)).length, profilesBefore.length);
      assert.deepEqual(await db.select().from(userRoles).where(eq(userRoles.userId, owner)), rolesBefore);
      assert.equal((await db.select().from(activityLogs).where(eq(activityLogs.entityId, client.id))).length, 1);
      assert.equal((await create("client", { name: " " })).status, 400);
      assert.equal((await create("client", { ownerUserId: inactive })).status, 409);
      assert.equal((await create("client", { ownerUserId: randomUUID() })).status, 409);
      assert.equal((await create("both")).status, 400);
      const stale = randomUUID();
      await db.insert(users).values({ id: stale, email: `${stale}@example.test` });
      await db.delete(users).where(eq(users.id, stale));
      assert.equal((await create("client", { ownerUserId: stale })).body.code, "OWNER_UNAVAILABLE");
      assert.equal((await request("/admin/companies", "POST", { name: "Denied", classification: "client", ownerUserId: owner }, restricted)).status, 403);
    });
    await t.test("client audit failure rolls back company and owner; no partial creation", async () => {
      const { createAdminClientCompany } = await import("./services/adminClientCreation");
      const before = (await db.select().from(companies)).length;
      await assert.rejects(createAdminClientCompany("Rollback company", owner, randomUUID()));
      assert.equal((await db.select().from(companies)).length, before);
    });
    await t.test("Mover creation retains matching identity; dual capabilities remain one directory row", async () => {
      const result = await create("partner"); assert.equal(result.status, 201); mover = result.body;
      assert.equal(mover.id, mover.moverProfileId);
      const d = await create("partner", { name: "Existing dual business" }); dual = d.body;
      await db.update(companies).set({ classification: "both" }).where(eq(companies.id, dual.id));
      const list = await request("/admin/organization/companies");
      assert.equal(list.body.organizations.filter((c: any) => c.id === dual.id).length, 1);
      const row = list.body.organizations.find((c: any) => c.id === dual.id);
      assert.equal(row.classification, "both"); assert.equal(row.owner.email, `${owner}@example.test`);
      assert.equal(row.memberCount, 1);
    });
    await t.test("company-side allocation and person-side edits share canonical access, no extra account or platform role", async () => {
      const add = await request(`/admin/companies/${client.id}/memberships`, "POST", { userId: person, role: "member" });
      assert.equal(add.status, 201); personMembership = add.body.membership;
      const change = { operation: "add", companyId: mover.id, userId: person, role: "admin" };
      assert.equal((await request("/admin/organization/relationships/preview", "POST", { change: { ...change, role: "operative" } })).status, 409,
        "Operational access must use the reviewed-personnel member-add path");
      const preview = await request("/admin/organization/relationships/preview", "POST", { change });
      assert.equal(preview.status, 200, JSON.stringify(preview.body));
      const applied = await request("/admin/organization/relationships/apply", "POST", { change, fingerprint: preview.body.fingerprint, confirmed: true });
      assert.equal(applied.status, 200, JSON.stringify(applied.body));
      const membership = applied.body.result;
      assert.equal((await request(`/admin/users/${person}/memberships/${membership.id}`, "PATCH", { role: "admin" })).status, 200);
      const [mirror] = await db.select().from(partnerCompanyMemberships).where(eq(partnerCompanyMemberships.id, membership.id));
      assert.equal(mirror.role, "admin");
      const directory = (await request("/admin/organization/users")).body.users;
      assert.equal(directory.filter((u: any) => u.id === person).length, 1);
      const account = directory.find((u: any) => u.id === person);
      assert.ok(account.profiles.includes("client")); assert.ok(account.profiles.includes("mover"));
      assert.equal(account.memberships.length, 2); assert.deepEqual(account.platformRoles, []);
      assert.equal((await request(`/admin/companies/${client.id}/memberships/${personMembership.id}`, "PATCH", { role: "admin" })).status, 200);
      assert.equal((await request(`/admin/users/${person}/memberships`)).body.memberships.find((m: any) => m.membership.id === personMembership.id).membership.role, "admin");
    });
    await t.test("invalid presets and duplicate allocations are rejected in both directions", async () => {
      for (const role of ["owner", "dispatcher", "fleet_manager", "accountant", "invented", "operative"]) {
        assert.ok((await request(`/admin/companies/${client.id}/memberships/${personMembership.id}`, "PATCH", { role })).status >= 400);
      }
      for (const role of ["owner", "member", "viewer", "dispatcher"]) {
        assert.ok((await request(`/admin/companies/${mover.id}/memberships`, "POST", { userId: inactive, role })).status >= 400);
      }
      assert.equal((await request(`/admin/companies/${client.id}/memberships`, "POST", { userId: person, role: "member" })).status, 409);
      assert.equal((await request(`/admin/users/${person}/memberships/${personMembership.id}`, "PATCH", { role: "operative" })).status, 400);
      assert.equal((await request(`/admin/companies/${client.id}/memberships`, "POST", { userId: randomUUID(), role: "member" })).status, 409);
    });
    await t.test("ambiguous email identities require explicit selection rather than allocating an arbitrary account", async () => {
      for (const email of ["CaseSensitive@example.test", "casesensitive@example.test"]) {
        const id = randomUUID();
        await db.insert(users).values({ id, email, isActive: true });
        await db.insert(authIdentities).values({ subject: `synthetic-ambiguous-${id}`, userId: id, initialVerifiedEmail: email.toLowerCase() });
      }
      const result = await request(`/admin/companies/${client.id}/memberships`, "POST", { email: "CASESENSITIVE@example.test", role: "member" });
      assert.equal(result.status, 409);
      assert.ok(!(await db.select().from(companyMemberships)).some(row => row.invitedEmail?.toLowerCase() === "casesensitive@example.test"));
      const directory = (await request("/admin/organization/users")).body.users;
      const copies = directory.filter((row: any) => row.email?.toLowerCase() === "casesensitive@example.test");
      assert.equal(copies.length, 2, "legacy collisions must remain separate, visible IDs");
      assert.ok(copies.every((row: any) => row.accountEmailConflict && row.clientAccessState === "verified"));
    });
    await t.test("invitations are pending relationships, not verified accounts; cannot be manually activated", async () => {
      const before = (await db.select().from(users)).length;
      const personnelId = randomUUID();
      await db.insert(partnerCrews).values({ id: personnelId, moverProfileId: mover.id, name: "Reviewed helper", role: "helper", identityKind: "individual" });
      const result = await request(`/admin/companies/${mover.id}/memberships`, "POST", { email: "pending@example.test", role: "operative", personnelId });
      assert.equal(result.status, 201); assert.ok(result.body.inviteToken);
      assert.equal(result.body.membership.status, "invited"); assert.equal(result.body.membership.userId, null);
      assert.equal((await db.select().from(users)).length, before);
      assert.equal((await request(`/admin/companies/${mover.id}/memberships/${result.body.membership.id}`, "PATCH", { status: "active" })).status, 400);
      assert.equal((await request(`/admin/companies/${mover.id}/memberships`, "POST", { email: "PENDING@example.test", role: "operative" })).status, 409);
      assert.equal((await request(`/admin/companies/${mover.id}/memberships`, "POST", { email: "invalid", role: "operative" })).status, 400);
      assert.equal((await request(`/admin/companies/${mover.id}/memberships/${result.body.membership.id}`, "DELETE")).status, 200);
    });
    await t.test("administrative Mover invitations redeem through the real team flow, including reviewed Operative personnel", async () => {
      await db.update(moverProfiles).set({ partnerStatus: "active", onboardingComplete: true }).where(eq(moverProfiles.id, mover.id));
      const personnelId = randomUUID(), foreignId = randomUUID(), legacyId = randomUUID(), inactiveId = randomUUID(), retiredId = randomUUID();
      await db.insert(partnerCrews).values([
        { id: personnelId, moverProfileId: mover.id, name: "Reviewed driver", role: "driver", identityKind: "individual", operationalNotes: "Existing individual history" },
        { id: foreignId, moverProfileId: dual.id, name: "Other company", role: "driver", identityKind: "individual" },
        { id: legacyId, moverProfileId: mover.id, name: "Legacy team", role: "crew", identityKind: "legacy_team" },
        { id: inactiveId, moverProfileId: mover.id, name: "Inactive", role: "helper", identityKind: "individual", isActive: false },
        { id: retiredId, moverProfileId: mover.id, name: "Retired identity", role: "driver", identityKind: "individual", accountBindingId: owner },
      ]);
      const candidates = await request(`/admin/companies/${mover.id}/invitation-personnel`);
      assert.equal(candidates.status, 200);
      assert.ok(candidates.body.personnel.some((row: any) => row.id === personnelId));
      assert.ok(!candidates.body.personnel.some((row: any) => [foreignId, legacyId, inactiveId, retiredId].includes(row.id)));
      assert.ok(!JSON.stringify(candidates.body).includes("Existing individual history"));
      assert.equal((await request(`/admin/companies/${mover.id}/invitation-personnel`, "GET", undefined, restricted)).status, 403);
      assert.equal((await request(`/admin/companies/${mover.id}/memberships`, "POST", { email: "operative-new@example.test", role: "operative" })).status, 400);
      for (const id of [foreignId, legacyId, inactiveId, retiredId, randomUUID()]) {
        assert.equal((await request(`/admin/companies/${mover.id}/memberships`, "POST", { email: "operative-new@example.test", role: "operative", personnelId: id })).status, 409);
      }
      for (const preset of ["admin", "operative"]) {
        const email = `${preset}-new@example.test`, account = randomUUID();
        const invitation = await request(`/admin/companies/${mover.id}/memberships`, "POST", { email, role: preset, ...(preset === "operative" ? { personnelId } : {}) });
        assert.equal(invitation.status, 201, JSON.stringify(invitation.body));
        assert.equal((await request(`/admin/companies/${mover.id}/memberships/${invitation.body.membership.id}`, "PATCH", { role: preset === "admin" ? "operative" : "admin" })).status, 400);
        assert.equal(invitation.body.invitationPath, `/mover/invitations/${invitation.body.inviteToken}`);
        assert.equal((await db.select().from(users).where(eq(users.email, email))).length, 0);
        await db.insert(users).values({ id: account, email, isActive: true });
        await db.insert(authIdentities).values({ userId: account, subject: `synthetic-clerk-${account}`, initialVerifiedEmail: email });
        assert.equal((await request(`/companies/invitations/${invitation.body.inviteToken}/accept`, "POST", {}, account)).status, 403);
        assert.equal((await request(`/partner/company/invitations/${invitation.body.inviteToken}/accept`, "POST", {}, owner)).status, 403);
        const accepted = await request(`/partner/company/invitations/${invitation.body.inviteToken}/accept`, "POST", {}, account);
        assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
        const [canonical] = await db.select().from(companyMemberships).where(eq(companyMemberships.id, invitation.body.membership.id));
        const [mirror] = await db.select().from(partnerCompanyMemberships).where(eq(partnerCompanyMemberships.id, canonical.id));
        assert.equal(canonical.userId, account); assert.equal(canonical.status, "active"); assert.equal(mirror.userId, account);
        assert.equal(mirror.personnelId, preset === "operative" ? personnelId : null);
        assert.equal((await db.select().from(moverProfiles).where(eq(moverProfiles.userId, account))).length, 0);
        assert.equal((await request(`/partner/company/invitations/${invitation.body.inviteToken}/accept`, "POST", {}, account)).status, 410);
        if (preset === "operative") {
          const [personnel] = await db.select().from(partnerCrews).where(eq(partnerCrews.id, personnelId));
          assert.equal(personnel.memberUserId, account); assert.equal(personnel.accountBindingId, account);
          assert.equal(personnel.operationalNotes, "Existing individual history");
        }
      }
      const clientInvitation = await request(`/admin/companies/${dual.id}/memberships`, "POST", { email: "dual-client@example.test", role: "member" });
      assert.equal(clientInvitation.status, 201);
      assert.equal(clientInvitation.body.invitationPath, `/accept-company-invitation/${clientInvitation.body.inviteToken}`);
      assert.equal((await db.select().from(partnerCompanyMemberships).where(eq(partnerCompanyMemberships.id, clientInvitation.body.membership.id))).length, 0);
      const clientAccount = randomUUID();
      await db.insert(users).values({ id: clientAccount, email: "dual-client@example.test", isActive: true });
      await db.insert(authIdentities).values({ userId: clientAccount, subject: `synthetic-clerk-${clientAccount}`, initialVerifiedEmail: "dual-client@example.test" });
      assert.equal((await request(`/companies/invitations/${clientInvitation.body.inviteToken}/accept`, "POST", {}, clientAccount)).status, 200);
      assert.equal((await db.select().from(moverProfiles).where(eq(moverProfiles.userId, clientAccount))).length, 0);
    });
    await t.test("ownership is protected; suspension preserves relationships and company suspension is not deletion", async () => {
      const ownerMember = (await request(`/admin/companies/${client.id}/memberships`)).body.memberships.find((m: any) => m.membership.role === "owner").membership;
      assert.equal((await request(`/admin/companies/${client.id}/memberships/${ownerMember.id}`, "DELETE")).status, 409);
      assert.equal((await request(`/admin/users/${owner}/memberships/${ownerMember.id}`, "PATCH", { status: "suspended" })).status, 409);
      assert.equal((await request(`/admin/users/${person}/memberships/${personMembership.id}`, "PATCH", { status: "suspended" })).status, 200);
      assert.equal((await request(`/admin/companies/${client.id}/memberships/${personMembership.id}`, "PATCH", { status: "active" })).status, 200);
      assert.equal((await request(`/admin/companies/${client.id}`, "PATCH", { isActive: false })).status, 200);
      assert.equal((await request(`/admin/companies/${client.id}/memberships`)).body.memberships.length, 2);
      assert.equal((await request(`/admin/companies/${client.id}/memberships`, "POST", { userId: admin, role: "member" })).status, 409);
      assert.equal((await request(`/admin/companies/${client.id}`, "PATCH", { isActive: true })).status, 200);
      assert.equal((await request(`/admin/users/${person}/memberships/${personMembership.id}`, "DELETE")).status, 200);
      assert.ok((await db.select().from(users).where(eq(users.id, person))).length);
      assert.ok((await db.select().from(companies).where(eq(companies.id, client.id))).length);
    });
    await t.test("ordinary directory permission never reveals staff role details or grants company authority", async () => {
      const list = await request("/admin/organization/users", "GET", undefined, restricted);
      assert.equal(list.status, 200);
      assert.ok(list.body.users.every((u: any) => u.platformRoles.length === 0));
      assert.equal((await request("/admin/organization/companies", "GET", undefined, restricted)).status, 403);
      assert.equal((await request("/admin/organization/relationships/preview", "POST",
        { change: { operation: "add", companyId: client.id, userId: restricted, role: "member" } }, restricted)).status, 403);
      assert.equal((await request(`/admin/users/${person}/memberships`, "GET", undefined, restricted)).status, 200);
      const [partnerMember] = await db.select().from(companyMemberships).where(and(eq(companyMemberships.companyId, mover.id), eq(companyMemberships.userId, person)));
      assert.equal((await request(`/admin/users/${person}/memberships/${partnerMember.id}`, "PATCH", { role: "operative" }, restricted)).status, 403);
    });
    await t.test("client and staff roles coexist on one authenticated account and directory row", async () => {
      await db.insert(userRoles).values([{ userId: person, role: "admin" }, { userId: person, role: "customer_service" }]);
      const directory = (await request("/admin/organization/users")).body.users;
      const rows = directory.filter((row: any) => row.id === person);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].clientAccessState, "verified");
      assert.ok(rows[0].profiles.includes("client") && rows[0].profiles.includes("admin"));
      assert.ok(rows[0].platformRoles.includes("customer_service"));
      assert.equal((await db.select().from(authIdentities).where(eq(authIdentities.userId, person))).length, 1);
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve())); await pool.end();
  }
});
