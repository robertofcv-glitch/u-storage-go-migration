import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { eq, sql } from "drizzle-orm";
import { db, pool, getAccountDatabase, closeAccountDatabase } from "./db";
import { users, activityLogs } from "@shared/schema";
import { accountNameParts, suppliedAccountName } from "@shared/accountNames";
import { provisionVerifiedIdentity } from "./clerkIdentity";

function accountHandler(dependencies: Record<string, unknown>) {
  const source = ts.createSourceFile("routes.ts", readFileSync("server/routes.ts", "utf8"), ts.ScriptTarget.Latest, true);
  let handler = "";
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && node.expression.getText(source) === "app.patch" &&
        ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === "/api/admin/users/:userId") {
      assert.match(node.getText(source), /isAuthenticated, requireAdmin, requireAdminPermission\('canManageUsers'\)/);
      handler = node.arguments[node.arguments.length - 1].getText(source);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(handler);
  const js = ts.transpile(`const handler = ${handler}`, { target: ts.ScriptTarget.ES2022 });
  return new Function(...Object.keys(dependencies), `${js}; return handler`)(...Object.values(dependencies));
}

test("account name saves use only the account writer, retain audit atomicity and preserve identity/security", async t => {
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  try {
    await db.insert(users).values([
      { id: "operator", email: "operator@example.test" },
      { id: "unnamed", email: "unnamed@example.test", phone: "123", isActive: false },
      { id: "privileged", email: "privileged@example.test" },
    ]);
    const handler = accountHandler({
      // Reproduce the safeguarded general connection: any attempted write fails.
      db: { transaction: () => { throw new Error("general pool is read-only"); } },
      getAccountDatabase, accountNameParts, sql, eq, users, activityLogs,
      storage: {
        getUser: async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0],
        getUserRoles: async (id: string) => id === "privileged" ? [{ role: "admin" }] : [],
        getAdminPermissions: async () => ({ isSuperAdmin: false }),
      },
      getCallerUserId: () => "operator", getUserId: () => "operator",
    });
    const request = async (body: unknown, userId = "unnamed") => {
      const res = { statusCode: 200, body: null as any,
        status(code: number) { this.statusCode = code; return this; },
        json(value: unknown) { this.body = value; return this; },
      };
      await handler({ params: { userId }, body }, res);
      return res;
    };
    await t.test("compound names round trip; profile save cannot reactivate or change email", async () => {
      const result = await request({ firstName: " Ana María ", lastName: " De la Cruz García ", preferredLanguage: "es" });
      assert.equal(result.statusCode, 200);
      assert.equal(result.body.user.fullName, "Ana María De la Cruz García");
      assert.equal(result.body.user.firstName, "Ana María");
      assert.equal(result.body.user.lastName, "De la Cruz García");
      assert.equal(result.body.user.email, "unnamed@example.test");
      assert.equal(result.body.user.isActive, false);
      assert.equal(result.body.user.phone, "123");
      assert.equal((await db.select().from(activityLogs)).length, 1);
    });
    await t.test("blank, partial and oversized names are rejected without changes", async () => {
      for (const body of [{ firstName: " " , lastName: "Valid" }, { firstName: "Valid" },
        { firstName: "Valid", lastName: "x".repeat(121) }, { firstName: {}, lastName: "Valid" }]) {
        assert.equal((await request(body)).statusCode, 400);
      }
      assert.equal((await db.select().from(activityLogs)).length, 1);
    });
    await t.test("email and administrator authority remain protected", async () => {
      assert.equal((await request({ email: "other@example.test" })).statusCode, 409);
      assert.equal((await request({ firstName: "No", lastName: "Access" }, "privileged")).statusCode, 403);
    });
    await t.test("audit failures roll back all name changes; retry succeeds", async () => {
      await db.execute(sql`alter table activity_logs rename to unavailable_account_audit`);
      try {
        assert.equal((await request({ firstName: "Must", lastName: "Rollback" })).statusCode, 500);
        const [stored] = await db.select().from(users).where(eq(users.id, "unnamed"));
        assert.equal(stored.firstName, "Ana María");
      } finally { await db.execute(sql`alter table unavailable_account_audit rename to activity_logs`); }
      assert.equal((await request({ firstName: "New", lastName: "Name" })).statusCode, 200);
    });
    await t.test("lifecycle-only calls do not require names or erase them", async () => {
      const result = await request({ isActive: true });
      assert.equal(result.statusCode, 200);
      assert.equal(result.body.user.firstName, "New");
      assert.equal(result.body.user.isActive, true);
    });
    await t.test("provider-missing names can be repaired without overwriting local edits", async () => {
      const identity = { subject: "synthetic-name-identity", email: "signup@example.test", verified: true };
      const blank = await provisionVerifiedIdentity(identity);
      assert.equal(blank.fullName, null);
      const named = await provisionVerifiedIdentity({ ...identity, firstName: "Ana María", lastName: "De la Cruz" });
      assert.equal(named.id, blank.id);
      assert.equal(named.fullName, "Ana María De la Cruz");
      await getAccountDatabase().update(users).set(accountNameParts({ firstName: "Edited", lastName: "Locally" })).where(eq(users.id, named.id));
      const again = await provisionVerifiedIdentity({ ...identity, firstName: "Stale", lastName: "Provider" });
      assert.equal(again.fullName, "Edited Locally");
      const noProviderName = await provisionVerifiedIdentity(identity);
      assert.equal(noProviderName.firstName, "Edited");
      assert.equal(suppliedAccountName({ role: "super_admin" }), undefined);
    });
  } finally { await closeAccountDatabase(); await pool.end(); }
});
