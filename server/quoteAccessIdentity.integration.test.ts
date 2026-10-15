import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { clerkClient } from "@clerk/express";
import { db, pool } from "./db";
import { quoteAccessRateLimits, users } from "@shared/schema";
import { allowQuoteIdentityRequest, prepareQuoteIdentity } from "./quoteAccessIdentity";

test("reserved Clerk identity initiation is unverified, bounded, enumeration-safe and never links local accounts", async t => {
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_quote_access_rate_key";
  const identities = new Map<string, any>();
  const created: any[] = [];
  let providerUnavailable = false;
  mock.method(clerkClient.users, "getUserList", async ({ emailAddress }: any) => {
    if (providerUnavailable) throw new Error("provider details must not escape");
    const user = identities.get(emailAddress[0]);
    return { data: user ? [user] : [], totalCount: user ? 1 : 0 };
  });
  mock.method(clerkClient.users, "createUser", async (input: any) => {
    assert.deepEqual(input.emailAddressIdentificationStatus, ["reserved"]);
    assert.equal(input.skipPasswordRequirement, true);
    assert.equal(input.password, undefined);
    assert.equal(input.publicMetadata, undefined);
    const user = { id: `synthetic-${created.length}`, passwordEnabled: false };
    created.push(input);
    identities.set(input.emailAddress[0], user);
    return user;
  });
  const app = express();
  app.use(express.json());
  app.post("/prepare", prepareQuoteIdentity);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const request = (email: string, reference = "UNKNOWN-REFERENCE", language = "en") =>
    fetch(`http://127.0.0.1:${address.port}/prepare`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept-Language": language },
      body: JSON.stringify({ email, reference }),
    });
  try {
    await t.test("unknown references follow identical initiation; no local identity, quote or owner is created", async () => {
      const response = await request("new@example.test");
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: true });
      assert.equal(created.length, 1);
      assert.equal((await db.select().from(users)).length, 0);
      identities.set("existing@example.test", { id: "existing-provider", passwordEnabled: true });
      const existing = await request("existing@example.test", "ANOTHER-REFERENCE");
      assert.equal(existing.status, 200);
      assert.deepEqual(await existing.json(), { ok: true });
      assert.equal(created.length, 1, "existing provider identity is never modified");
    });
    await t.test("resends and concurrent initiation are throttled without leaking identifiers", async () => {
      const responses = await Promise.all(Array.from({ length: 6 }, () => request("race@example.test")));
      assert.equal(responses.filter(response => response.status === 200).length, 1);
      assert.equal(responses.filter(response => response.status === 429).length, 5);
      const denied = await request("race@example.test", "DOES-NOT-EXIST", "es");
      assert.equal(denied.status, 429);
      assert.match((await denied.json()).message, /intenta|espera|demasiados/i);
      const rows = await db.select().from(quoteAccessRateLimits);
      assert.ok(rows.every(row => /^[a-f0-9]{64}$/.test(row.key)));
    });
    await t.test("provider failures are explicit, generic and bilingual", async () => {
      providerUnavailable = true;
      const response = await request("failure@example.test", "UNKNOWN", "es");
      assert.equal(response.status, 503);
      const body = await response.json();
      assert.equal(JSON.stringify(body).includes("provider details"), false);
      providerUnavailable = false;
    });
    await t.test("limits are durable across retries and recover after cooldown/window expiry", async () => {
      const start = new Date("2035-01-01T00:00:00Z");
      for (let index = 0; index < 5; index++) {
        assert.equal(await allowQuoteIdentityRequest("bounded@example.test", "synthetic-ip", new Date(start.getTime() + index * 60_001)), true);
      }
      assert.equal(await allowQuoteIdentityRequest("bounded@example.test", "synthetic-ip", new Date(start.getTime() + 6 * 60_001)), false);
      assert.equal(await allowQuoteIdentityRequest("bounded@example.test", "synthetic-ip", new Date(start.getTime() + 16 * 60_000)), true);
      for (let index = 0; index < 20; index++) {
        assert.equal(await allowQuoteIdentityRequest(`distinct${index}@example.test`, "shared-ip", start), true);
      }
      assert.equal(await allowQuoteIdentityRequest("another@example.test", "shared-ip", start), false);
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
    mock.restoreAll();
  }
});
