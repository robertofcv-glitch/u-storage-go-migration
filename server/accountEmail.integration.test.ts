import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { storage } from "./storage";
import { users, userRoles, authIdentities } from "@shared/schema";
import { normalizedAccountEmailSql } from "@shared/accountEmail";
import { AccountEmailConflict, AccountEmailUnsupported, isAccountEmailConflict, accountEmailErrorResponse } from "./accountEmail";
import { provisionVerifiedIdentity } from "./clerkIdentity";
import { prospectAdminMetadata } from "./services/clientProspects";

test("account emails: database uniqueness, application races, legacy preflight and identity isolation", { timeout: 60_000 }, async t => {
  const migration = await readFile("migrations/0074_account_email_uniqueness.sql", "utf8");
  try {
    await t.test("database rejects insert/update variants, including Unicode and control whitespace", async () => {
      await db.insert(users).values({ id: "canonical", email: "Person@example.test" });
      for (const email of ["person@example.test", " PERSON@example.test ", "\tperson@example.test\r\n",
        "\u00a0Person@example.test\u2003", "\uFEFFperson@example.test\u3000"]) {
        await assert.rejects(db.insert(users).values({ email }), isAccountEmailConflict);
      }
      await db.insert(users).values({ id: "other", email: "other@example.test" });
      await assert.rejects(db.update(users).set({ email: " person@example.test " }).where(eq(users.id, "other")), isAccountEmailConflict);
      await db.insert(users).values([{ id: "null-one", email: null }, { id: "null-two", email: null }]);
    });
    await t.test("simultaneous direct inserts and edits have exactly one winner", async () => {
      const inserts = await Promise.allSettled(["Concurrent@example.test", " concurrent@example.test "]
        .map(email => db.insert(users).values({ email })));
      assert.equal(inserts.filter(result => result.status === "fulfilled").length, 1);
      await db.insert(users).values([{ id: "edit-a" }, { id: "edit-b" }]);
      const edits = await Promise.allSettled(["edit-a", "edit-b"].map((id, index) => db.update(users)
        .set({ email: index ? " EDITED@example.test " : "edited@example.test" }).where(eq(users.id, id))));
      assert.equal(edits.filter(result => result.status === "fulfilled").length, 1);
    });
    await t.test("non-ASCII case pairs are refused in both SQL and application paths, independent of locale", async () => {
      for (const email of ["É@example.test", "é@example.test", "K@example.test"]) {
        await assert.rejects(db.insert(users).values({ email }), error =>
          accountEmailErrorResponse(error)?.code === "ACCOUNT_EMAIL_UNSUPPORTED");
        await assert.rejects(storage.createUser({ email }), AccountEmailUnsupported);
        await assert.rejects(storage.updateUser("other", { email }), AccountEmailUnsupported);
        await assert.rejects(storage.upsertUser({ id: "other", email }), AccountEmailUnsupported);
        await assert.rejects(provisionVerifiedIdentity({ subject: `unsupported-${email}`, email, verified: true }),
          /ACCOUNT_LINK_REVIEW_REQUIRED/);
      }
      assert.equal((await storage.getUser("other"))?.email, "other@example.test");
    });
    await t.test("storage create/edit/upsert conflicts are clear and do not transfer roles", async () => {
      await db.insert(userRoles).values({ userId: "canonical", role: "admin" });
      for (const write of [
        () => storage.createUser({ email: " person@example.test " }),
        () => storage.updateUser("other", { email: "PERSON@example.test" }),
        () => storage.upsertUser({ id: "other", email: "\tPerson@example.test\n" }),
        () => storage.insertTableRow("users", { email: " PERSON@example.test " }),
        () => storage.updateTableRow("users", "other", { email: "PERSON@example.test" }),
      ]) await assert.rejects(write(), error => error instanceof AccountEmailConflict && error.status === 409);
      assert.equal((await db.select().from(userRoles).where(eq(userRoles.userId, "canonical"))).length, 1);
      assert.equal((await storage.getUser("other"))?.email, "other@example.test");
      const races = await Promise.allSettled(["AppRace@example.test", " apprace@example.test "]
        .map(email => storage.createUser({ email })));
      assert.equal(races.filter(result => result.status === "fulfilled").length, 1);
      assert.equal((await db.select().from(users).where(eq(normalizedAccountEmailSql(users.email), "apprace@example.test"))).length, 1);
    });
    await t.test("preflight refuses legacy collisions without rewriting accounts; directory retains both IDs", async () => {
      await db.execute(sql`DROP INDEX users_account_email_normalized_unique`);
      await db.execute(sql`ALTER TABLE users DROP CONSTRAINT users_account_email_supported`);
      await db.insert(users).values({ id: "legacy-copy", email: " person@example.test " });
      const client = await pool.connect();
      try {
        await assert.rejects(client.query(migration), /ACCOUNT_EMAIL_COLLISIONS_REQUIRE_REVIEW/);
        await client.query("ROLLBACK");
      } finally { client.release(); }
      const metadata = await prospectAdminMetadata(db);
      for (const id of ["canonical", "legacy-copy"]) assert.equal(metadata(id).accountEmailConflict, true);
      assert.equal((await storage.getUser("legacy-copy"))?.email, " person@example.test ");
      await assert.rejects(storage.createUser({ email: " PERSON@example.test" }), AccountEmailConflict);
      await assert.rejects(provisionVerifiedIdentity({ subject: "do-not-link", email: "person@example.test", verified: true }),
        /ACCOUNT_LINK_REVIEW_REQUIRED/);
      assert.equal((await db.select().from(authIdentities).where(eq(authIdentities.subject, "do-not-link"))).length, 0);
      // Only synthetic fixture data is removed to test the collision-free install.
      await db.delete(users).where(eq(users.id, "legacy-copy"));
      const install = await pool.connect();
      try { await install.query(migration); } finally { install.release(); }
      await assert.rejects(db.insert(users).values({ email: " PERSON@example.test " }), isAccountEmailConflict);
    });
    await t.test("application writers serialize before database index installation too", async () => {
      await db.execute(sql`DROP INDEX users_account_email_normalized_unique`);
      const results = await Promise.allSettled(["Before@example.test", " before@example.test "]
        .map(email => storage.createUser({ email })));
      assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
      assert.equal(results.filter(result => result.status === "rejected" && result.reason instanceof AccountEmailConflict).length, 1);
    });
    await t.test("historical international case pairs refuse rollout and remain visible; existing provider subject still signs in", async () => {
      await db.execute(sql`ALTER TABLE users DROP CONSTRAINT users_account_email_supported`);
      await db.insert(users).values([
        { id: "international-upper", email: "É@example.test" },
        { id: "international-lower", email: "é@example.test" },
        { id: "international-ascii-alias", email: "K@example.test" },
      ]);
      const client = await pool.connect();
      try {
        await assert.rejects(client.query(migration), /ACCOUNT_EMAIL_UNSUPPORTED_REQUIRE_REVIEW/);
        await client.query("ROLLBACK");
      } finally { client.release(); }
      const metadata = await prospectAdminMetadata(db);
      for (const id of ["international-upper", "international-lower"]) {
        assert.equal(metadata(id).accountEmailConflict, true);
        assert.equal(metadata(id).accountEmailUnsupported, true);
      }
      await assert.rejects(storage.createUser({ email: "k@example.test" }), AccountEmailConflict);
      await assert.rejects(provisionVerifiedIdentity({ subject: "kelvin-alias", email: "k@example.test", verified: true }),
        /ACCOUNT_LINK_REVIEW_REQUIRED/);
      await db.insert(authIdentities).values({ subject: "existing-international", userId: "international-upper",
        initialVerifiedEmail: "é@example.test" });
      const mapped = await provisionVerifiedIdentity({ subject: "existing-international", email: "É@example.test", verified: true });
      assert.equal(mapped.id, "international-upper");
      assert.equal(mapped.email, "É@example.test", "existing account email is not rewritten");
    });
    await t.test("optional prospect metadata absence cannot block mapped or new unrelated sign-ins", async () => {
      const existing = await provisionVerifiedIdentity({ subject: "mapped-subject", email: "mapped@example.test", verified: true });
      await db.execute(sql`DROP TABLE client_prospects`);
      assert.equal((await provisionVerifiedIdentity({ subject: "mapped-subject", email: "mapped@example.test", verified: true })).id, existing.id);
      const fresh = await provisionVerifiedIdentity({ subject: "fresh-subject", email: "fresh@example.test", verified: true });
      assert.notEqual(fresh.id, existing.id);
      const metadata = await prospectAdminMetadata(db);
      assert.equal(metadata(fresh.id).clientAccessState, "verified");
      assert.equal(metadata(fresh.id).identityMetadataAvailable, false);
    });
  } finally { await pool.end(); }
});
