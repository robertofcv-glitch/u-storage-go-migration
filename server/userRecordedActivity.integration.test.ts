import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { activityLogs, freshLaunchState, users } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { getLastRecordedActivityByUserIds } from "./services/userRecordedActivity";

test("user detail and canonical directory share nullable actor-only evidence behind existing permissions", { timeout: 120_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_activity_test_secret";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const emails: Record<string, string> = { root: INITIAL_ADMIN_EMAIL, client: "activity-client@example.test" };
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: emails[subject], verification: { status: "verified" } }],
  }));
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const request = (path: string, actor = "root") => fetch(`http://127.0.0.1:${address.port}${path}`, {
    headers: { Cookie: `fixture_provider=${actor}` },
  });
  try {
    const ids: Record<string, string> = {};
    for (const actor of Object.keys(emails)) {
      const response = await request("/api/impersonate/current", actor);
      assert.equal(response.status, 200); ids[actor] = (await response.json()).user.id;
    }
    const detail = async () => {
      const response = await request(`/api/admin/users/${ids.client}`);
      assert.equal(response.status, 200);
      return (await response.json()).user;
    };
    await db.update(users).set({ lastLoginAt: new Date("2026-12-01T12:00:00Z") }).where(eq(users.id, ids.client));
    assert.equal((await detail()).lastActiveAt, null, "signup and unwritten login field are not activity");
    await db.insert(activityLogs).values([
      { userId: ids.root, action: "user.account.updated", entityType: "user", entityId: ids.client, createdAt: new Date("2026-11-03T12:00:00Z") },
      { userId: ids.client, action: "password_reset.requested" },
      { userId: ids.client, actorRole: "system", action: "storage_catalog.synced" },
    ]);
    assert.equal((await detail()).lastActiveAt, null, "editing a target is not target activity");
    await db.insert(activityLogs).values([
      { userId: ids.client, action: "rating.submitted", createdAt: new Date("2026-10-01T12:00:00Z") },
      { userId: ids.client, action: "client.company.created", createdAt: new Date("2026-11-02T18:45:00Z") },
    ]);
    const user = await detail();
    assert.equal(user.lastActiveAt, "2026-11-02T18:45:00.000Z");
    assert.equal(user.password, undefined);
    const directory = await request("/api/admin/organization/users");
    const row = (await directory.json()).users.find((u: any) => u.id === ids.client);
    assert.equal(row.lastActiveAt, user.lastActiveAt);
    assert.equal(row.createdAt, user.createdAt);
    assert.deepEqual(await getLastRecordedActivityByUserIds([]), new Map());
    for (const path of [`/api/admin/users/${ids.client}`, "/api/admin/organization/users"]) {
      assert.equal((await request(path, "client")).status, 403);
      assert.equal((await request(path, "")).status, 401);
    }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    mock.restoreAll();
    await pool.end();
  }
});
