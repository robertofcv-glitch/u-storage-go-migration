import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { clerkClient } from "@clerk/express";
import { setupAuth, isAuthenticated } from "./clerkAuth";
import { inspectAccountSchema } from "./accountReadiness";
import { applyApprovedStaffSigninRepair, STAFF_SIGNIN_REPAIR_DIGEST } from "./staffSigninRepair";
import { pool, closeAccountDatabase } from "./db";
import { installPrivateConsole, requestLogging } from "./privateLogging";

test("missing staff schema is specifically logged, repairs are opt-in, and access recovers on retry", async () => {
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_preferences_secret";
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  let server: ReturnType<express.Express["listen"]> | undefined;
  const clock = Date.now;
  try {
    await pool.query("DROP TABLE existing_staff_signup_exemptions");
    const report = await inspectAccountSchema();
    assert.equal(report.ready, false);
    assert.deepEqual(report.missingTables, ["existing_staff_signup_exemptions"]);
    assert.deepEqual(report.missingColumns, []);
    assert.deepEqual(report.missingConstraints, []);
    delete process.env.STAFF_SIGNIN_REPAIR_APPROVAL;
    assert.equal(await applyApprovedStaffSigninRepair(report), false);
    process.env.STAFF_SIGNIN_REPAIR_APPROVAL = "not-the-reviewed-digest";
    assert.equal(await applyApprovedStaffSigninRepair(report), false);
    process.env.STAFF_SIGNIN_REPAIR_APPROVAL = STAFF_SIGNIN_REPAIR_DIGEST;
    assert.equal(await applyApprovedStaffSigninRepair(report), false); // Never in test/development.
    process.env.NODE_ENV = "production";
    process.env.FRESH_LAUNCH_MODE = "true";
    assert.equal(await applyApprovedStaffSigninRepair(report), false);
    process.env.FRESH_LAUNCH_MODE = "false";
    process.env.CLERK_ACCOUNT_MODE = "disabled";
    assert.equal(await applyApprovedStaffSigninRepair(report), false);
    process.env.CLERK_ACCOUNT_MODE = "existing-platform";
    assert.equal(await applyApprovedStaffSigninRepair({
      ...report, missingTables: [...report.missingTables, "auth_identities"],
    }), false);
    assert.equal(await applyApprovedStaffSigninRepair(report), false); // Wrong synthetic cohort.
    assert.ok(lines.some(line => {
      const event = JSON.parse(line);
      return event.event === "auth.schema_repair" && event.result === "failed" && event.code === "P0001";
    }));
    assert.equal((await pool.query("SELECT to_regclass('public.existing_staff_signup_exemptions') AS t")).rows[0].t, null);
    process.env.NODE_ENV = "test";
    delete process.env.STAFF_SIGNIN_REPAIR_APPROVAL;

    let providerCalls = 0;
    mock.method(clerkClient.sessions, "getSession", async () => {
      providerCalls++;
      return { status: "active", userId: "synthetic-recovery-user" };
    });
    mock.method(clerkClient.users, "getUser", async () => ({
      id: "synthetic-recovery-user", primaryEmailAddressId: "primary", passwordEnabled: true,
      emailAddresses: [{ id: "primary", emailAddress: "synthetic-recovery@example.test", verification: { status: "verified" } }],
    }));
    const app = express();
    app.use(requestLogging);
    app.use((req, _res, next) => {
      (req as any).auth = Object.assign(() => ({
        tokenType: "session_token", userId: "synthetic-recovery-user", sessionId: "synthetic-recovery-session",
      }), { [Symbol.for("@clerk/express.auth")]: true });
      next();
    });
    await setupAuth(app);
    app.get("/api/probe", isAuthenticated, (_req, res) => res.json({ ok: true }));
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const url = `http://127.0.0.1:${address.port}/api/probe`;
    const denied = await fetch(url);
    assert.equal(denied.status, 503);
    assert.equal((await denied.json()).code, "ACCOUNT_SCHEMA_NOT_READY");
    assert.equal(providerCalls, 0);
    const requestId = denied.headers.get("X-Request-ID");
    assert.match(requestId!, /^[0-9a-f-]{36}$/);
    assert.ok(lines.some(line => {
      const event = JSON.parse(line);
      return event.event === "auth.schema_checked" && event.component === "existing_staff_signup_exemptions";
    }));
    assert.ok(lines.some(line => {
      const event = JSON.parse(line);
      return event.event === "auth.access_blocked" && event.reason === "schema-not-ready" && event.requestId === requestId;
    }));

    // Simulate an independently approved migration. No exemptions are invented
    // by the request-time readiness refresh.
    await pool.query(`CREATE TABLE existing_staff_signup_exemptions (
      user_id varchar PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      recorded_at timestamp NOT NULL DEFAULT now())`);
    const stillCoolingDown = await fetch(url);
    assert.equal(stillCoolingDown.status, 503);
    mock.method(Date, "now", () => clock() + 31000);
    const recovered = await fetch(url);
    assert.equal(recovered.status, 200);
    assert.deepEqual(await recovered.json(), { ok: true });
    assert.equal(providerCalls, 1);
    assert.ok(lines.some(line => JSON.parse(line).event === "auth.schema_checked" && JSON.parse(line).result === "ready"));
    assert.ok(!lines.join("\n").includes("synthetic-recovery@example.test"));
    assert.ok(!lines.join("\n").includes("sk_test_synthetic"));
  } finally {
    mock.restoreAll();
    process.env.NODE_ENV = "test";
    delete process.env.STAFF_SIGNIN_REPAIR_APPROVAL;
    restore();
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    await closeAccountDatabase();
    await pool.end();
  }
});
