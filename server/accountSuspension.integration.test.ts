import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { pool, closeAccountDatabase } from "./db";
import { suspensionFixture } from "./testSupport/accountSuspension";
import { provisionVerifiedIdentity } from "./clerkIdentity";
import express from "express";
import { setupAuth, isAuthenticated } from "./clerkAuth";

test("suspension denies open/fresh provider sessions and preserves original commercial history", { timeout: 90000 }, async () => {
  const { app, db, writes } = await suspensionFixture();
  let server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  let base = `http://127.0.0.1:${(server.address() as any).port}`;
  const request = (actor: string, path: string, method = "GET", body?: unknown) => fetch(base + path, {
    method, headers: { cookie: `fixture_provider=${actor}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const status = (actor: string, active: boolean, target = "commercial") =>
    request(actor, `/api/admin/users/${target}`, "PATCH", { isActive: active });
  const snapshot = async () => {
    const result: Record<string, unknown> = {};
    for (const table of ["auth_identities", "user_roles", "quotes", "quote_activity_log", "email_logs", "companies", "company_memberships"])
      result[table] = (await db.execute(sql.raw(`SELECT * FROM ${table} ORDER BY ${table === "auth_identities" ? "subject" : "id"}`))).rows;
    result.originalActivity = (await db.execute(sql`SELECT * FROM activity_logs WHERE id='original-activity'`)).rows;
    result.account = (await db.execute(sql`SELECT id,email,full_name,first_name,last_name FROM users WHERE id='commercial'`)).rows;
    return result;
  };
  try {
    const before = await snapshot();
    assert.equal((await request("commercial", "/api/private/read")).status, 200);
    for (const active of [false, true]) assert.equal((await status("staff", active)).status, 403);
    const last = await status("root", false, "root");
    assert.equal(last.status, 409);
    assert.equal((await last.json()).code, "LAST_SUPERADMIN");
    const suspension = await status("root", false);
    assert.equal(suspension.status, 200, await suspension.clone().text());
    assert.equal((await suspension.json()).user.isActive, false);
    for (const actor of ["commercial", "commercial-fresh"]) {
      for (const [path, method] of [
        ["/api/private/read", "GET"], ["/api/private/write", "POST"],
        ["/api/admin/active-platform-role", "POST"], ["/api/profile/switch", "POST"], ["/api/company/switch", "POST"],
        ["/api/auth/partner-register", "POST"], ["/api/impersonate/current", "GET"],
        ["/api/platform-policy/stream", "GET"], ["/api/admin/users/commercial", "GET"],
      ]) {
        const response = await request(actor, path, method, method === "POST" ? { role: "client", isActive: true } : undefined);
        assert.equal(response.status, 401, path);
        assert.equal((await response.json()).code, "ACCOUNT_UNAVAILABLE");
      }
    }
    assert.equal(writes(), 0);
    await assert.rejects(provisionVerifiedIdentity({ subject: "commercial", email: "commercial@example.test", verified: true }),
      (error: any) => error.code === "ACCOUNT_UNAVAILABLE");
    assert.deepEqual(await snapshot(), before);
    const audit = (await db.execute(sql`SELECT * FROM activity_logs WHERE entity_id='commercial' AND action='user.account.updated'`)).rows;
    assert.equal(audit.length, 1); assert.equal(audit[0].user_id, "root"); assert.ok(audit[0].created_at);
    assert.deepEqual(audit[0].details, { oldStatus: true, newStatus: false, isActive: false });
    assert.equal((await request("root", "/api/admin/users/commercial/activity")).status, 200);
    const directory = await (await request("root", "/api/admin/organization/users?search=Synthetic%20Commercial")).json();
    assert.ok(directory.users.some((user: any) => user.id === "commercial" && user.isActive === false));
    // Recreate the authentication adapter as on restart, with no cached local
    // identity or policy. The database alone must retain the access decision.
    await new Promise<void>(resolve => server.close(() => resolve()));
    const restarted = express();
    restarted.use((req: any, _res, next) => {
      req.auth = Object.assign(() => ({ tokenType: "session_token", userId: "commercial", sessionId: "commercial-fresh" }),
        { [Symbol.for("@clerk/express.auth")]: true });
      next();
    });
    await setupAuth(restarted);
    restarted.get("/api/private/read", isAuthenticated, (_req, res) => res.json({ private: true }));
    server = restarted.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as any).port}`;
    assert.equal((await request("commercial-fresh", "/api/private/read")).status, 401);
    await new Promise<void>(resolve => server.close(() => resolve()));
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as any).port}`;
    assert.equal((await status("staff", true)).status, 403);
    assert.equal((await status("root", true)).status, 200);
    assert.equal((await request("commercial", "/api/private/read")).status, 200);
    assert.deepEqual(await snapshot(), before);
    const events = (await db.execute(sql`SELECT details FROM activity_logs WHERE entity_id='commercial' ORDER BY created_at`)).rows;
    assert.deepEqual(events.map(row => (row.details as any).newStatus), [false, true]);
    // Owning superadmin among several unselected roles must not union authority.
    await db.execute(sql`INSERT INTO user_roles(user_id,role) VALUES ('root','suspension-staff')`);
    assert.equal((await status("root", false)).status, 403);
    await db.execute(sql`DELETE FROM user_roles WHERE user_id='root' AND role='suspension-staff'`);
    // Even retained/inactive staff assignments remain protected from legacy editors.
    await db.execute(sql`UPDATE user_roles SET is_active=false WHERE user_id='commercial' AND role IN ('admin','sales')`);
    assert.equal((await status("staff", false)).status, 403);
    // Audit failure must roll status back.
    await db.execute(sql`CREATE FUNCTION reject_suspension_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action='user.account.updated' THEN RAISE EXCEPTION 'synthetic failure'; END IF; RETURN NEW; END $$`);
    await db.execute(sql`CREATE TRIGGER reject_suspension BEFORE INSERT ON activity_logs FOR EACH ROW EXECUTE FUNCTION reject_suspension_audit()`);
    assert.equal((await status("root", false)).status, 500);
    assert.equal((await request("commercial", "/api/private/read")).status, 200);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    mock.restoreAll(); await closeAccountDatabase(); await pool.end();
  }
});
