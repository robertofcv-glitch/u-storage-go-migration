import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { freshLaunchState, userRoles } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";

test("current account reuses only its own request's access calculation and rechecks later requests", { timeout: 90_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_current_account_session";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  let identity = "current-access-root";
  mock.method(clerkClient.sessions, "getSession", async () => ({ status: "active", userId: identity }));
  mock.method(clerkClient.users, "getUser", async () => ({
    id: identity, primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: identity === "current-access-root" ? INITIAL_ADMIN_EMAIL : "current-access-client@example.test",
      verification: { status: "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).auth = Object.assign(() => ({
      tokenType: "session_token", userId: identity, sessionId: identity,
    }), { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  try {
    await registerRoutes(server, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const request = () => fetch(`http://127.0.0.1:${address.port}/api/impersonate/current`);
    const initial = await request();
    assert.equal(initial.status, 200);
    const root = (await initial.json()).user;
    assert.deepEqual(root.effectivePermissions, ["*"]);

    const assignments = await db.select().from(userRoles).where(eq(userRoles.userId, root.id));
    const originalQuery = pool.query.bind(pool);
    const roleReads: unknown[][] = [];
    mock.method(pool, "query", (...args: any[]) => {
      const query = typeof args[0] === "string" ? { text: args[0], values: args[1] } : args[0];
      // Transactional audit initialization must independently lock/recheck
      // policy. Count only the non-locking authorization/read-model lookup.
      if (/\bfrom\s+"user_roles"(?:\s|$)/i.test(query.text || "") &&
          !/\bfor\s+(?:share|update)\b/i.test(query.text || "")) {
        roleReads.push(Array.isArray(query.values) ? query.values : Array.isArray(args[1]) ? args[1] : []);
      }
      return (originalQuery as any)(...args);
    });
    const read = async () => {
      roleReads.length = 0;
      const response = await request();
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(roleReads.length, 3,
        "one staff authorization/read-model lookup plus two independent partner-profile revocation checks");
      assert.ok(roleReads.every(values => values.includes(body.user.id)), "role lookups belong to the current identity");
      return body;
    };
    assert.deepEqual((await read()).user.effectivePermissions, ["*"]);
    await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, root.id),
      inArray(userRoles.role, ["admin", "super_admin"])));
    const revoked = await read();
    assert.equal(revoked.user.activePlatformRole, null);
    assert.deepEqual(revoked.user.effectivePermissions, []);
    assert.deepEqual(revoked.user.roles.filter((role: any) => role.source === "membership"),
      root.roles.filter((role: any) => role.source === "membership"),
      "revoked staff assignments do not remove independently derived company membership");
    assert.ok(!revoked.user.roles.some((role: any) => ["admin", "super_admin"].includes(role.role)));
    for (const assignment of assignments)
      await db.update(userRoles).set({ isActive: assignment.isActive }).where(eq(userRoles.id, assignment.id));
    assert.deepEqual((await read()).user.effectivePermissions, ["*"]);

    identity = "current-access-client";
    const client = await read();
    assert.notEqual(client.user.id, root.id);
    assert.equal(client.user.activePlatformRole, null);
    assert.deepEqual(client.user.effectivePermissions, [], "a different caller never inherits the previous administrator's access");
    identity = "current-access-root";
    assert.deepEqual((await read()).user.effectivePermissions, ["*"]);
  } finally {
    mock.restoreAll();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeAccountDatabase();
    await pool.end();
  }
});
