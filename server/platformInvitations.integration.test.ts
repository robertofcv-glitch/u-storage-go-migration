import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { clerkClient } from "@clerk/express";
import { and, eq } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { db, pool, closeAccountDatabase } from "./db";
import { freshLaunchState, platformInvitations, platformRoles, platformRoleModules, users,
  userRoles, adminPermissions, activityLogs } from "@shared/schema";
import { setupAuth } from "./clerkAuth";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { getPlatformAdminAccess } from "./authMiddleware";
import { registerStaffAccessRouter } from "./staffAccess";
import { registerPlatformInvitationRouter, invitationDelivery, parseInvitationToken,
  acceptPlatformInvitation } from "./platformInvitations";
import { DefinitiveRejection } from "./services/durableDelivery";
import { updateExistingAdminPermissions, syncAccountProfiles } from "./adminAccess";
import { referenceAction } from "./adminDeletion/policy";

test("application-owned invitation save/send/verified activation, replay and delivery boundaries", async t => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_invitation_session";
  process.env.APP_URL = "https://application.example.test";
  await pool.query(await readFile("migrations/0023_platform_invitations.sql", "utf8"));
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const [rootRole] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "super_admin"));
  await db.insert(platformRoleModules).values({ roleId: rootRole.id, moduleKey: "*" }).onConflictDoNothing();
  const [definition] = await db.insert(platformRoles).values({ slug: "invitation_quotes", name: "Quotes only" }).returning();
  await db.insert(platformRoleModules).values({ roleId: definition.id, moduleKey: "module:quotes" });
  const identities: Record<string, { email: string; verified?: boolean }> = {
    root: { email: INITIAL_ADMIN_EMAIL }, client: { email: "invitee@u-storage.com.mx" },
    other: { email: "other@u-storage.com.mx" }, newuser: { email: "new@u-storage.com.mx" },
    expired: { email: "expired@u-storage.com.mx" }, changed: { email: "changed@u-storage.com.mx" },
    staff: { email: "staff@u-storage.com.mx" }, issuer: { email: "issuer-revoked@u-storage.com.mx" },
    unverified: { email: "unverified@u-storage.com.mx", verified: false },
  };
  mock.method(clerkClient.sessions, "getSession", async (id: string) => ({ status: "active", userId: id }));
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id, primaryEmailAddressId: "primary", passwordEnabled: false, emailAddresses: [{ id: "primary",
      emailAddress: identities[id].email, verification: { status: identities[id].verified === false ? "unverified" : "verified" } }],
  }));
  let sendCount = 0;
  let ready = false;
  let failure: "none" | "failed" | "uncertain" = "none";
  const links = new Map<string, string>();
  mock.method(invitationDelivery, "ready", async () => ready);
  mock.method(invitationDelivery, "send", async (row: any, token: string) => {
    sendCount++;
    links.set(row.id, `${row.id}.${token}`);
    if (failure === "failed") throw new DefinitiveRejection();
    if (failure === "uncertain") throw new Error("Unknown provider outcome");
    return { state: "accepted" };
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token",
      userId: subject || null, sessionId: subject || null }), { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  await setupAuth(app);
  app.use("/api", registerStaffAccessRouter(), registerPlatformInvitationRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const cookies: Record<string, string> = {};
  async function request(who: string, path: string, method = "GET", body?: object) {
    const response = await fetch(`http://127.0.0.1:${address.port}/api${path}`, { method,
      headers: { cookie: `fixture_provider=${who}; ${cookies[who] || ""}`, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    const cookie = response.headers.get("set-cookie");
    if (cookie) cookies[who] = cookie.split(";")[0];
    return response;
  }
  const user = async (who: string) => (await (await request(who, "/impersonate/current")).json()).user;
  const save = async (email: string) => {
    const res = await request("root", "/admin/platform-invitations", "POST",
      { fullName: "Synthetic employee", email, roleSlug: definition.slug });
    assert.equal(res.status, 201, await res.clone().text());
    return (await res.json()).invitation;
  };
  const action = async (row: any, verb: string) => {
    const res = await request("root", `/admin/platform-invitations/${row.id}/${verb}`, "POST", { version: row.version });
    assert.equal(res.status, 200, await res.clone().text());
    return (await res.json()).invitation;
  };
  const context = async (who: string, token: string) =>
    request(who, "/platform-invitation/context", "POST", { token });
  try {
    const root = await user("root");
    const client = await user("client");
    await t.test("ordinary clients are immediate; drafts create no accounts, grants, email or raw secret", async () => {
      assert.ok(client.roles.some((r: any) => r.role === "client"));
      const before = (await db.select().from(users)).length;
      const row = await save(identities.newuser.email);
      assert.equal(row.status, "draft"); assert.equal(row.deliveryStatus, "not_sent");
      assert.equal(sendCount, 0); assert.equal((await db.select().from(users)).length, before);
      assert.equal("tokenHash" in row, false);
      const duplicate = await Promise.all([1, 2].map(() => request("root", "/admin/platform-invitations",
        "POST", { fullName: "Duplicate", email: identities.expired.email, roleSlug: definition.slug })));
      assert.deepEqual(duplicate.map(r => r.status).sort(), [201, 409]);
    });
    await t.test("authorization and corporate/role policy fail closed", async () => {
      assert.equal((await request("client", "/admin/platform-invitations")).status, 403);
      assert.equal((await request("", "/admin/platform-invitations")).status, 401);
      assert.equal((await request("root", "/admin/platform-invitations", "POST", {
        fullName: "Outside", email: "external@example.test", roleSlug: definition.slug })).status, 400);
      assert.equal((await request("root", "/admin/platform-invitations", "POST", {
        fullName: "Root", email: "root2@u-storage.com.mx", roleSlug: "super_admin" })).status, 400);
    });
    let row = await save(identities.client.email);
    await t.test("blocked means not sent; explicit send is stable across duplicate clicks", async () => {
      row = await action(row, "send");
      assert.equal(row.deliveryStatus, "blocked"); assert.equal(sendCount, 0);
      ready = true;
      const oldVersion = row.version;
      row = await action(row, "send");
      assert.equal(row.deliveryStatus, "provider_accepted"); assert.equal(sendCount, 1);
      assert.equal((await request("root", `/admin/platform-invitations/${row.id}/send`, "POST", { version: oldVersion })).status, 409);
      assert.equal(sendCount, 1);
    });
    await t.test("existing verified client accepts after replacement; wrong/unverified email cannot grant", async () => {
      const original = links.get(row.id)!;
      row = await action(row, "resend");
      assert.equal((await context("client", original)).status, 404);
      assert.equal((await context("other", links.get(row.id)!)).status, 200);
      assert.equal((await request("other", "/platform-invitation/accept", "POST", {})).status, 403);
      assert.equal((await context("unverified", links.get(row.id)!)).status, 403);
      assert.equal((await context("client", links.get(row.id)!)).status, 200);
      const responses = await Promise.all([request("client", "/platform-invitation/accept", "POST", {}),
        request("client", "/platform-invitation/accept", "POST", {})]);
      assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
      const continuation = await request("client", "/platform-invitation/status");
      assert.equal((await continuation.json()).canContinue, true, "consumed context permits a read-only continuation for its bound account");
      await context("", links.get(row.id)!);
      assert.equal((await (await request("", "/platform-invitation/status")).json()).canContinue, false,
        "a consumed capability alone is not authenticated continuation");
      await context("other", links.get(row.id)!);
      assert.equal((await (await request("other", "/platform-invitation/status")).json()).canContinue, false,
        "another verified account cannot continue the recipient's consumed allocation");
      const roles = await db.select().from(userRoles).where(and(eq(userRoles.userId, client.id), eq(userRoles.isActive, true)));
      assert.deepEqual(roles.map(r => r.role).sort(), ["admin", "client", definition.slug].sort());
      assert.equal(roles.filter(r => r.role === definition.slug).length, 1);
      const access = await getPlatformAdminAccess(client.id);
      assert.ok(access.effectivePermissions.includes("module:quotes"));
      assert.equal(access.effectivePermissions.includes("module:users"), false);
      assert.equal((await user("client")).roles.some((r: any) => r.role === "admin"), true);
      assert.equal((await db.select().from(users)).filter(u => u.email === identities.client.email).length, 1);
    });
    await t.test("consumed replay cannot restore subsequently removed access", async () => {
      await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, client.id),
        eq(userRoles.role, definition.slug)));
      assert.equal((await request("client", "/platform-invitation/accept", "POST", {})).status, 409);
      assert.equal((await (await request("client", "/platform-invitation/status")).json()).canContinue, true,
        "continuation after revocation reads current authorization, never replays a grant");
      assert.equal((await db.select().from(userRoles).where(and(eq(userRoles.userId, client.id),
        eq(userRoles.role, definition.slug))))[0].isActive, false);
    });
    await t.test("legacy permission maintenance is retired; profile maintenance preserves client access", async () => {
      await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, client.id), eq(userRoles.role, "client")));
      const before = await getPlatformAdminAccess(client.id);
      await assert.rejects(updateExistingAdminPermissions(client.id, { canManageQuotes: false }, root.id), /role policy/);
      const after = await getPlatformAdminAccess(client.id);
      assert.deepEqual(after.effectivePermissions, before.effectivePermissions);
      assert.equal((await db.select().from(userRoles).where(and(eq(userRoles.userId, client.id),
        eq(userRoles.role, "client"))))[0].isActive, false);
      await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, client.id), eq(userRoles.role, "client")));
      await syncAccountProfiles(client.id, ["admin"], root.id);
      assert.equal((await db.select().from(userRoles).where(and(eq(userRoles.userId, client.id),
        eq(userRoles.role, "client"))))[0].isActive, true);
      assert.deepEqual((await getPlatformAdminAccess(client.id)).effectivePermissions, before.effectivePermissions);
    });
    await t.test("anonymous context survives a new verified signup without precreating an account", async () => {
      const [draft] = await db.select().from(platformInvitations).where(eq(platformInvitations.email, identities.newuser.email));
      const sent = await action(draft, "send");
      assert.equal((await context("", links.get(sent.id)!)).status, 200);
      cookies.newuser = cookies[""];
      const signedIn = await user("newuser");
      assert.equal(signedIn.fullName, null, "tenant without name fields does not trigger a second registration screen");
      await pool.query(`CREATE FUNCTION reject_invitation_audit() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.action='admin.invitation.accepted' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER reject_invitation_audit BEFORE INSERT ON activity_logs FOR EACH ROW EXECUTE FUNCTION reject_invitation_audit()`);
      assert.equal((await request("newuser", "/platform-invitation/accept", "POST", {})).status, 503);
      assert.equal((await db.select().from(platformInvitations).where(eq(platformInvitations.id, sent.id)))[0].status, "pending");
      assert.equal((await db.select().from(userRoles).where(and(eq(userRoles.userId, signedIn.id), eq(userRoles.role, "admin")))).length, 0);
      await pool.query("DROP TRIGGER reject_invitation_audit ON activity_logs; DROP FUNCTION reject_invitation_audit()");
      assert.equal((await request("newuser", "/platform-invitation/accept", "POST", {})).status, 200);
      assert.equal((await db.select().from(users)).filter(u => u.email === identities.newuser.email).length, 1);
      const activated = await user("newuser");
      assert.equal(activated.id, signedIn.id);
      assert.equal(activated.fullName, sent.fullName, "allocated display name is retained without becoming identity evidence");
    });
    await t.test("current verified primary email, active account and active role are required at acceptance", async () => {
      let invitation = await action(await save(identities.other.email), "send");
      const other = await user("other");
      await context("other", links.get(invitation.id)!);
      identities.other.email = "changed-primary@u-storage.com.mx";
      assert.equal((await request("other", "/platform-invitation/accept", "POST", {})).status, 409);
      identities.other.email = invitation.email;
      await db.update(users).set({ isActive: false }).where(eq(users.id, other.id));
      assert.equal((await request("other", "/platform-invitation/accept", "POST", {})).status, 401);
      await db.update(users).set({ isActive: true }).where(eq(users.id, other.id));
      await db.update(platformRoles).set({ isActive: false }).where(eq(platformRoles.id, definition.id));
      assert.equal((await request("other", "/platform-invitation/accept", "POST", {})).status, 400);
      await db.update(platformRoles).set({ isActive: true }).where(eq(platformRoles.id, definition.id));
      invitation = await action(invitation, "revoke");
      assert.equal(invitation.status, "revoked");
    });
    await t.test("expired, replaced and revoked links deny; stale-policy links follow the current retained role", async () => {
      let [pendingRow] = await db.select().from(platformInvitations).where(eq(platformInvitations.email, identities.expired.email));
      let invitation = await action(pendingRow, "send");
      await context("expired", links.get(invitation.id)!);
      await db.update(platformInvitations).set({ expiresAt: new Date(0) }).where(eq(platformInvitations.id, invitation.id));
      assert.equal((await request("expired", "/platform-invitation/accept", "POST", {})).status, 409);
      invitation = await action(invitation, "revoke");
      assert.equal((await request("expired", "/platform-invitation/accept", "POST", {})).status, 404);
      let changed = await action(await save(identities.changed.email), "send");
      const old = links.get(changed.id)!;
      const edited = await request("root", `/admin/platform-invitations/${changed.id}`, "PATCH", {
        fullName: "Changed name", email: identities.changed.email, roleSlug: definition.slug, version: changed.version });
      assert.equal(edited.status, 200);
      assert.equal((await context("changed", old)).status, 404);
      changed = await action((await edited.json()).invitation, "send");
      await context("changed", links.get(changed.id)!);
      await db.insert(platformRoleModules).values({ roleId: definition.id, moduleKey: "module:users" });
      assert.equal((await request("changed", "/platform-invitation/accept", "POST", {})).status, 200);
      const changedUser = await user("changed");
      assert.ok(changedUser.effectivePermissions.includes("module:users"));
      await db.delete(platformRoleModules).where(and(eq(platformRoleModules.roleId, definition.id),
        eq(platformRoleModules.moduleKey, "module:users")));
    });
    await t.test("uncertain outcomes never blindly retry; definite failures can be replaced deliberately", async () => {
      failure = "uncertain";
      let invite = await action(await save("uncertain@u-storage.com.mx"), "send");
      assert.equal(invite.deliveryStatus, "uncertain");
      const count = sendCount;
      assert.equal((await request("root", `/admin/platform-invitations/${invite.id}/resend`, "POST", { version: invite.version })).status, 409);
      assert.equal(sendCount, count);
      failure = "failed";
      invite = await action(await save("failed@u-storage.com.mx"), "send");
      assert.equal(invite.deliveryStatus, "failed");
      failure = "none";
      invite = await action(invite, "resend");
      assert.equal(invite.deliveryStatus, "provider_accepted");
    });
    await t.test("staff collisions, impersonation and revoked issuer authority require review", async () => {
      const staff = await user("staff");
      await db.insert(userRoles).values({ userId: staff.id, role: "mover" });
      let invite = await action(await save(identities.staff.email), "send");
      const ctx = parseInvitationToken(links.get(invite.id)!);
      await assert.rejects(acceptPlatformInvitation({ id: staff.id }, ctx), /EXISTING_STAFF_REVIEW_REQUIRED/);
      await assert.rejects(acceptPlatformInvitation({ id: staff.id, impersonating: true }, ctx), /IMPERSONATION_NOT_ALLOWED/);
      invite = await action(await save("issuer-revoked@u-storage.com.mx"), "send");
      await user("issuer");
      await context("issuer", links.get(invite.id)!);
      await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, root.id), eq(userRoles.role, "super_admin")));
      await db.update(adminPermissions).set({ isSuperAdmin: false }).where(eq(adminPermissions.userId, root.id));
      assert.equal((await request("issuer", "/platform-invitation/accept", "POST", {})).status, 403);
      assert.equal((await db.select().from(platformInvitations).where(eq(platformInvitations.id, invite.id)))[0].status, "pending");
    });
    await t.test("audit metadata never contains invitation secrets", async () => {
      const rows = await db.select().from(activityLogs);
      for (const token of links.values()) assert.equal(JSON.stringify(rows).includes(token.split(".")[1]), false);
    });
    await t.test("deletion preserves acceptance evidence and null issuer cannot authorize pending grants", () => {
      assert.equal(referenceAction("users", "public", "platform_invitations", "issuer_id", true), "unlink");
      assert.equal(referenceAction("users", "public", "platform_invitations", "accepted_user_id", true), "unlink");
      assert.equal(referenceAction("companies", "public", "platform_invitations", "issuer_id", true), "block");
    });
  } finally {
    mock.restoreAll();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeAccountDatabase();
    await pool.end();
  }
});
