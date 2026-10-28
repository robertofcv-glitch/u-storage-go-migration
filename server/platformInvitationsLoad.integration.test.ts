import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { and, eq, ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { db, pool, getAccountDatabase, closeAccountDatabase } from "./db";
import { users, userRoles, adminPermissions, platformRoles, platformRoleModules,
  platformInvitations } from "@shared/schema";
import { registerPlatformInvitationRouter, invitationDelivery } from "./platformInvitations";
import { installPrivateConsole, requestLogging } from "./privateLogging";

test("invitation load diagnoses prerequisites and recovers in existing-platform mode without outbound", async t => {
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.FRESH_LAUNCH_MODE = "false";
  pool.options.options = "-c default_transaction_read_only=on";
  const database = getAccountDatabase();
  const [owner, client] = await database.insert(users).values([
    { email: "load-owner@u-storage.com.mx", isActive: true },
    { email: "load-client@u-storage.com.mx", isActive: true },
  ]).returning();
  await database.insert(userRoles).values(["client", "admin", "super_admin"].map(role => ({ userId: owner.id, role })));
  await database.insert(adminPermissions).values({ userId: owner.id, isSuperAdmin: true });
  const [root] = await database.select().from(platformRoles).where(eq(platformRoles.slug, "super_admin"));
  await database.insert(platformRoleModules).values({ roleId: root.id, moduleKey: "*" }).onConflictDoNothing();
  const [role] = await database.insert(platformRoles).values({ slug: "load_quotes", name: "Load quotes" }).returning();
  await database.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:quotes" });
  let sends = 0;
  mock.method(invitationDelivery, "send", async () => { sends++; throw new Error("must not send"); });
  const logs: string[] = [];
  const restore = installPrivateConsole(line => logs.push(line));
  const app = express();
  app.use(express.json(), requestLogging);
  // Synthetic identity boundary only; production auth is tested by the main integration suite.
  app.use((req, _res, next) => {
    const who = req.get("x-fixture-actor");
    (req as any).clerkLocalUserId = who === "anonymous" ? undefined : who === "client" ? client.id : owner.id;
    (req as any).session = { activePlatformRole: who === "restricted" ? "client" : "super_admin",
      ...(who === "impersonated" ? { impersonatedUser: client.id, originalAdminUser: owner.id } : {}) };
    next();
  });
  app.use("/api", registerPlatformInvitationRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const request = (who = "root", body?: object) => fetch(`http://127.0.0.1:${address.port}/api/admin/platform-invitations`, {
    method: body ? "POST" : "GET", headers: { "x-fixture-actor": who, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const draft = { fullName: "Synthetic load employee", email: "load-draft@u-storage.com.mx", roleSlug: role.slug };
  try {
    await t.test("history and roles load; draft saving never sends or creates accounts", async () => {
      const response = await request();
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.ok(payload.roles.some((item: any) => item.slug === role.slug));
      assert.deepEqual(payload.invitations, []);
      assert.equal((await request("root", draft)).status, 201);
      const saved = await (await request()).json();
      assert.equal(saved.invitations[0].status, "draft");
      assert.equal(saved.invitations[0].tokenHash, undefined);
      assert.equal((await database.select().from(users)).length, 2);
      await assert.rejects(db.insert(users).values({ email: "denied@example.test" }), error =>
        (error as any).cause?.code === "25006");
    });
    await t.test("missing actual table and column produce setup guidance and recover after fixture-only restoration", async () => {
      for (const [change, undo] of [
        ["ALTER TABLE platform_invitations RENAME TO fixture_hidden_invitations", "ALTER TABLE fixture_hidden_invitations RENAME TO platform_invitations"],
        ["ALTER TABLE platform_invitations RENAME COLUMN role_slug TO fixture_hidden_role", "ALTER TABLE platform_invitations RENAME COLUMN fixture_hidden_role TO role_slug"],
      ]) {
        await database.$client.query(change);
        try {
          const response = await request();
          assert.equal(response.status, 503);
          const payload = await response.json();
          assert.equal(payload.code, "INVITATION_SETUP_REQUIRED");
          assert.match(payload.supportReference, /^[0-9a-f-]{36}$/);
          const record = logs.map(line => JSON.parse(line)).find(row => row.supportReference === payload.supportReference);
          assert.equal(record.stage, "invitation-history");
          assert.ok(["42P01", "42703"].includes(record.code));
        } finally { await database.$client.query(undo); }
        assert.equal((await request()).status, 200);
      }
    });
    await t.test("role/history exceptions are classified without leaking exception payloads; retry recovers", async () => {
      const select = database.select.bind(database);
      for (const table of [platformRoles, platformRoleModules, platformInvitations]) {
        for (const code of ["42501", "25006", "08006", "ECONNRESET", "unknown"]) {
          const patch = mock.method(database, "select", ((...args: any[]) => {
            const builder = (select as any)(...args);
            const from = builder.from.bind(builder);
            builder.from = (target: any) => {
              if (target === table) throw new Error("private SQL load-draft@u-storage.com.mx secret-token", {
                cause: { code, message: "private nested message", query: "private SQL", parameters: ["secret-token"] },
              });
              return from(target);
            };
            return builder;
          }) as any);
          try {
            const response = await request();
            assert.equal(response.status, 503);
            const text = await response.text(), payload = JSON.parse(text);
            assert.equal(payload.code, ["42501", "25006"].includes(code) ? "INVITATION_SETUP_REQUIRED" : "INVITATION_UNAVAILABLE");
            assert.equal(text.includes("secret-token"), false);
            const record = logs.map(line => JSON.parse(line)).find(row => row.supportReference === payload.supportReference);
            assert.equal(record.stage, table === platformInvitations ? "invitation-history" : "invitation-roles");
          } finally { patch.mock.restore(); }
          assert.equal((await request()).status, 200);
        }
      }
      assert.equal(logs.join("").includes("private SQL"), false);
      assert.equal(logs.join("").includes("secret-token"), false);
      assert.equal(logs.join("").includes(draft.email), false);
    });
    await t.test("actual PostgreSQL SELECT denial identifies the failed read and recovers without broadening app access", async () => {
      // This role and grants exist only in this disposable cluster. The pinned
      // client prevents SET ROLE from leaking onto an ordinary application pool.
      await database.$client.query("CREATE ROLE fixture_invitation_reader NOLOGIN");
      await database.$client.query("GRANT USAGE ON SCHEMA public TO fixture_invitation_reader");
      // Role retirement and direct-assignment supersession are also read from
      // audit evidence. Grant only this disposable reader its intended baseline
      // so each targeted REVOKE measures the table it actually names.
      await database.$client.query("GRANT SELECT ON platform_roles, platform_role_modules, platform_invitations, activity_logs TO fixture_invitation_reader");
      const connection = await database.$client.connect();
      try {
        for (const table of ["platform_roles", "platform_role_modules", "platform_invitations"]) {
          // Identifiers are authored constants, never request data.
          await database.$client.query(`REVOKE SELECT ON ${table} FROM fixture_invitation_reader`);
          await connection.query("BEGIN");
          await connection.query("SET LOCAL ROLE fixture_invitation_reader");
          const restricted = drizzle({ client: connection });
          const patch = mock.method(database, "select", restricted.select.bind(restricted) as any);
          try {
            const response = await request();
            assert.equal(response.status, 503);
            const payload = await response.json();
            assert.equal(payload.code, "INVITATION_SETUP_REQUIRED");
            const record = logs.map(line => JSON.parse(line)).find(row => row.supportReference === payload.supportReference);
            assert.equal(record.code, "42501");
            assert.equal(record.stage, table === "platform_invitations" ? "invitation-history" : "invitation-roles");
          } finally {
            patch.mock.restore();
            await connection.query("ROLLBACK");
            await database.$client.query(`GRANT SELECT ON ${table} TO fixture_invitation_reader`);
          }
          assert.equal((await request()).status, 200);
        }
      } finally { connection.release(); }
    });
    await t.test("empty assignable roles are truthful, not a bypass", async () => {
      const active = await database.select().from(platformRoles).where(eq(platformRoles.isActive, true));
      await database.update(platformRoles).set({ isActive: false }).where(ne(platformRoles.id, root.id));
      try {
        const payload = await (await request()).json();
        assert.deepEqual(payload.roles, []);
        assert.equal(payload.invitations.length, 1);
        assert.equal((await request("root", { ...draft, email: "no-role@u-storage.com.mx" })).status, 400);
      } finally {
        for (const item of active) await database.update(platformRoles).set({ isActive: true }).where(eq(platformRoles.id, item.id));
      }
    });
    await t.test("anonymous, ordinary, restricted active context and impersonated callers cannot list or save", async () => {
      for (const who of ["anonymous", "client", "restricted", "impersonated"]) {
        for (const body of [undefined, draft]) assert.equal((await request(who, body)).status, who === "anonymous" ? 401 : 403);
      }
      assert.equal(sends, 0);
    });
    await t.test("the assigned superadmin role works without a legacy flag, and legacy compatibility still works", async () => {
      await database.update(adminPermissions).set({ isSuperAdmin: false }).where(eq(adminPermissions.userId, owner.id));
      try {
        assert.equal((await request()).status, 200, "the modern super_admin assignment must be recognized on its own");
        const saved = await request("root", { ...draft, email: "modern-role@u-storage.com.mx" });
        assert.equal(saved.status, 201);
        const { invitation } = await saved.json();
        const ready = mock.method(invitationDelivery, "ready", async () => true);
        const send = mock.method(invitationDelivery, "send", async () => { sends++; });
        process.env.APP_URL = "https://synthetic.example.test";
        const sendRequest = (who: string) => fetch(`http://127.0.0.1:${address.port}/api/admin/platform-invitations/${invitation.id}/send`, {
          method: "POST", headers: { "x-fixture-actor": who, "content-type": "application/json" },
          body: JSON.stringify({ version: invitation.version }),
        });
        try {
          for (const who of ["client", "restricted", "impersonated"]) assert.equal((await sendRequest(who)).status, 403);
          assert.equal(sends, 0);
          const sent = await sendRequest("root");
          assert.equal(sent.status, 200);
          assert.equal((await sent.json()).invitation.deliveryStatus, "provider_accepted");
          assert.equal(sends, 1, "only the explicit authorized request reaches the fake transport");
        } finally { ready.mock.restore(); send.mock.restore(); delete process.env.APP_URL; }

        await database.delete(platformRoleModules).where(and(eq(platformRoleModules.roleId, root.id), eq(platformRoleModules.moduleKey, "*")));
        try { assert.equal((await request()).status, 403, "a role name without its approved policy must not grant access"); }
        finally { await database.insert(platformRoleModules).values({ roleId: root.id, moduleKey: "*" }); }
        await database.update(users).set({ isActive: false }).where(eq(users.id, owner.id));
        try { assert.equal((await request()).status, 403); }
        finally { await database.update(users).set({ isActive: true }).where(eq(users.id, owner.id)); }
      } finally {
        await database.update(adminPermissions).set({ isSuperAdmin: true }).where(eq(adminPermissions.userId, owner.id));
      }
      await database.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, owner.id), eq(userRoles.role, "super_admin")));
      try {
        assert.equal((await request()).status, 200, "an explicit legacy superadmin grant with an active admin assignment remains supported");
      } finally {
        await database.update(userRoles).set({ isActive: true }).where(and(eq(userRoles.userId, owner.id), eq(userRoles.role, "super_admin")));
      }
    });
  } finally {
    restore(); mock.restoreAll();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeAccountDatabase(); await pool.end();
  }
});
