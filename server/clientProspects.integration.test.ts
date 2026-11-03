import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { db, pool, inDatabaseTransaction, closeAccountDatabase, closeQuoteDatabase } from "./db";
import { users, userRoles, clientProspects, quoteProspects, authIdentities, companies, companyMemberships,
  partnerCompanyMemberships, quotes, guestQuoteSubmissions, adminPermissions, quoteClientIntakes } from "@shared/schema";
import { provisionVerifiedIdentity } from "./clerkIdentity";
import { storage } from "./storage";
import { prospectContact, prospectAdminMetadata } from "./services/clientProspects";

test("new-intake prospect lifecycle: normalized reuse, claim races, collisions and atomic rollback", { timeout: 90_000 }, async t => {
  process.env.FRESH_LAUNCH_MODE = "true";
  await db.execute(sql.raw(await readFile("migrations/0030_claimable_client_profiles.sql", "utf8")));
  // Reviewed additive migration is idempotent and does not backfill users.
  await db.execute(sql.raw(await readFile("migrations/0030_claimable_client_profiles.sql", "utf8")));
  await storage.updateUstorageSettings({ generalMovesEnabled: true });
  const create = (contactEmail?: string | null, contactPhone?: string | null, extra: Record<string, any> = {}) =>
    storage.createQuote({
      fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "small",
      isPartial: true, contactName: "Synthetic prospect", contactEmail, contactPhone, ...extra,
    });
  const link = async (id: string) => (await db.select().from(quoteProspects).where(eq(quoteProspects.quoteId, id)))[0];
  const profile = async (id: string) => (await db.select().from(clientProspects).where(eq(clientProspects.userId, id)))[0];
  const signIn = (email: string, subject = randomUUID()) =>
    provisionVerifiedIdentity({ email, subject, verified: true, firstName: "Verified", lastName: "Identity" });

  await t.test("no-contact captures record intake provenance without manufacturing users or associations", async () => {
    const before = (await db.select().from(users)).length;
    const q = await create();
    assert.ok((await db.select().from(quoteClientIntakes).where(eq(quoteClientIntakes.quoteId, q.id)))[0]);
    assert.equal(await link(q.id), undefined);
    assert.equal((await db.select().from(users)).length, before);
    await storage.updateQuote(q.id, { contactEmail: "later-contact@example.test" });
    assert.ok(await link(q.id));
    assert.equal((await storage.getQuote(q.id))?.userId, null);
  });

  await t.test("email-only and embedded/public retries/concurrent drafts keep a single eligible local ID, no ownership or companies", async () => {
    assert.deepEqual(prospectContact({ contactEmail: " Lead@Example.test ", contactPhone: "+52 (55) 1234-5678" }),
      { email: "lead@example.test", phone: "525512345678" });
    const saved = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      create(i % 2 ? " LEAD@example.test " : "lead@example.test", null, { partner: i % 2 ? "u-storage" : null })));
    const links = await Promise.all(saved.map(q => link(q.id)));
    assert.equal(new Set(links.map(row => row.userId)).size, 1);
    const id = links[0].userId;
    assert.equal((await storage.getUser(id))?.email, "lead@example.test");
    assert.equal((await profile(id)).state, "unclaimed");
    assert.ok(saved.every(q => q.userId === null && q.workflowStatus === "intake"));
    await storage.updateQuote(saved[0].id, { contactName: "Corrected quote name" });
    assert.equal((await storage.getUser(id))?.fullName, "Synthetic prospect");
    assert.equal((await link(saved[0].id)).userId, id);
    assert.equal((await db.select().from(authIdentities)).length, 0);
    assert.equal((await db.select().from(companies)).length, 0);
    assert.equal((await db.select().from(companyMemberships)).length, 0);
    assert.equal((await db.select().from(partnerCompanyMemberships)).length, 0);
    const claimed = await Promise.all(Array.from({ length: 6 }, () => signIn("LEAD@example.test", "lead-subject")));
    assert.ok(claimed.every(u => u.id === id));
    assert.equal((await profile(id)).state, "claimed");
    assert.ok((await profile(id)).claimedAt);
    assert.ok((await storage.getUser(id))?.fullName === "Synthetic prospect");
    assert.ok((await storage.getAllQuotes()).every(q => q.userId === null), "profile claiming cannot claim quotes");
    await assert.rejects(signIn("lead@example.test", "attacker-subject"), /ACCOUNT_LINK_REVIEW_REQUIRED/);
    const repeat = await create("lead@example.test");
    assert.equal((await link(repeat.id)).userId, id, "known verified client is associated internally without overwrite");
    assert.equal(repeat.userId, null);
  });
  await t.test("phone-only repeats are real null-email users; unrelated email plus phone does not claim or merge", async () => {
    const both = await Promise.all([create("both@example.test", "+52 (55) 7777-8888"),
      create(" BOTH@example.test ", "525577778888")]);
    assert.equal((await link(both[0].id)).userId, (await link(both[1].id)).userId);
    assert.equal((await link(both[0].id)).state, "associated");
    const a = await create(null, "+52 (55) 1111-2222");
    const b = await create(null, "52 55 1111 2222");
    const id = (await link(a.id)).userId;
    assert.equal((await link(b.id)).userId, id);
    assert.equal((await storage.getUser(id))?.email, null);
    const unrelated = await signIn("unrelated@example.test", "unrelated");
    assert.notEqual(unrelated.id, id);
    assert.equal((await profile(id)).state, "unclaimed");
    const mixed = await create("new-email@example.test", "+52 (55) 1111-2222");
    assert.equal((await link(mixed.id)).state, "review");
    assert.notEqual((await link(mixed.id)).userId, id);
    await assert.rejects(signIn("new-email@example.test"), /ACCOUNT_LINK_REVIEW_REQUIRED/);
    const mixedRetry = await create("new-email@example.test", "+52 (55) 1111-2222");
    assert.equal((await link(mixedRetry.id)).userId, (await link(mixed.id)).userId, "conflict retries reuse review shell");
    const shared = await create(null, "+52 (55) 1111-2222");
    assert.equal((await link(shared.id)).state, "review", "shared phone cannot automatically merge");
  });
  await t.test("staff account email entered in a quote remains an unverified review contact", async () => {
    const staff = await signIn("staff-intake@example.test", "staff-intake-subject");
    await db.insert(userRoles).values([{ userId: staff.id, role: "admin" }, { userId: staff.id, role: "customer_service" }]);
    const intake = await create(" STAFF-INTAKE@example.test ");
    const associated = await link(intake.id);
    assert.equal(associated.state, "review");
    assert.notEqual(associated.userId, staff.id);
    assert.equal((await storage.getUser(associated.userId))?.email, null);
    assert.equal((await profile(associated.userId)).email, "staff-intake@example.test");
    assert.equal((await storage.getQuote(intake.id))?.userId, null);
    assert.deepEqual((await db.select().from(userRoles).where(eq(userRoles.userId, staff.id)))
      .map(row => row.role).sort(), ["admin", "client", "customer_service"]);
    const metadata = await prospectAdminMetadata(db);
    assert.equal(metadata(staff.id).clientAccessState, "verified");
    assert.equal(metadata(associated.userId).clientAccessState, "review");
    assert.equal(metadata(associated.userId).intakeEmail, "staff-intake@example.test");
    await assert.rejects(signIn("staff-intake@example.test", "other-staff-subject"), /ACCOUNT_LINK_REVIEW_REQUIRED/);
  });
  await t.test("international intake contact cannot become an ASCII account through Unicode lowercase", async () => {
    const account = await signIn("kontact@example.test", "ascii-contact-subject");
    const intake = await create("Kontact@example.test", "+52 55 8888 0011");
    const associated = await link(intake.id);
    assert.equal(associated.state, "review");
    assert.notEqual(associated.userId, account.id);
    assert.equal((await storage.getUser(associated.userId))?.email, null);
    assert.equal((await storage.getQuote(intake.id))?.contactEmail, "Kontact@example.test");
    assert.equal((await storage.getQuote(intake.id))?.userId, null);
  });
  await t.test("legacy, case-ambiguous, privileged, suspended and altered provenance are never claimable", async () => {
    await db.insert(users).values({ email: "legacy@example.test", userType: "client", password: null });
    const legacy = await create("legacy@example.test");
    assert.equal((await link(legacy.id)).state, "review");
    await assert.rejects(signIn("legacy@example.test"), /ACCOUNT_LINK_REVIEW_REQUIRED/);
    // Exercise historical ambiguity on an explicitly pre-rollout fixture. New
    // databases correctly cannot create this state in the first place.
    await db.execute(sql`DROP INDEX users_account_email_normalized_unique`);
    await db.execute(sql`ALTER TABLE users DROP CONSTRAINT users_account_email_supported`);
    await db.insert(users).values([{ email: "Case@example.test" }, { email: "case@example.test" }]);
    await assert.rejects(signIn("CASE@example.test"), /ACCOUNT_LINK_REVIEW_REQUIRED/);
    await db.delete(users).where(sql`${users.email} IN ('Case@example.test','case@example.test')`);
    await db.execute(sql.raw(await readFile("migrations/0074_account_email_uniqueness.sql", "utf8")));
    for (const kind of ["suspended", "role", "permissions", "password", "changed-email"]) {
      const email = `${kind}@example.test`;
      const q = await create(email);
      const id = (await link(q.id)).userId;
      if (kind === "suspended") await db.update(users).set({ isActive: false }).where(eq(users.id, id));
      if (kind === "role") await db.insert(userRoles).values({ userId: id, role: "mover", isActive: false });
      if (kind === "permissions") await db.insert(adminPermissions).values({ userId: id });
      if (kind === "password") await db.update(users).set({ password: "synthetic-not-a-real-hash" }).where(eq(users.id, id));
      if (kind === "changed-email") await db.update(users).set({ email: "different@example.test" }).where(eq(users.id, id));
      await assert.rejects(signIn(email), /ACCOUNT_LINK_REVIEW_REQUIRED/);
      assert.equal((await profile(id)).state, "unclaimed");
    }
    await assert.rejects(provisionVerifiedIdentity({ email: "lead@example.test", subject: "browser", verified: false }));
  });
  await t.test("first signup races intake, different subjects cannot bind one local profile", async () => {
    const [q, user] = await Promise.all([create("race@example.test"), signIn("race@example.test", "race")]);
    assert.equal((await link(q.id)).userId, user.id);
    assert.equal((await db.select().from(users).where(eq(users.email, "race@example.test"))).length, 1);
    const q2 = await create("subjects@example.test");
    const results = await Promise.allSettled([signIn("subjects@example.test", "subject-one"), signIn("subjects@example.test", "subject-two")]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.equal((await db.select().from(authIdentities).where(eq(authIdentities.userId, (await link(q2.id)).userId))).length, 1);
  });
  await t.test("failed identity binding rolls back a claim instead of consuming the prospect", async () => {
    const q = await create("binding-rollback@example.test");
    const id = (await link(q.id)).userId;
    await db.execute(sql.raw(`CREATE FUNCTION fixture_reject_identity() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Synthetic identity binding failure'; END $$;
      CREATE TRIGGER fixture_reject_identity BEFORE INSERT ON auth_identities
      FOR EACH ROW EXECUTE FUNCTION fixture_reject_identity();`));
    try {
      await assert.rejects(signIn("binding-rollback@example.test", "binding-retry"));
      assert.equal((await profile(id)).state, "unclaimed");
      assert.equal((await profile(id)).claimedAt, null);
    } finally {
      await db.execute(sql.raw("DROP TRIGGER fixture_reject_identity ON auth_identities; DROP FUNCTION fixture_reject_identity();"));
    }
    assert.equal((await signIn("binding-rollback@example.test", "binding-retry")).id, id);
  });
  await t.test("quote contact corrections never rewrite claimed users, transfer ownership or change submitted associations", async () => {
    const q = await create("correct@example.test");
    const originalId = (await link(q.id)).userId;
    await signIn("correct@example.test", "correct");
    await storage.updateQuote(q.id, { contactEmail: "corrected@example.test" });
    assert.equal((await storage.getUser(originalId))?.email, "correct@example.test");
    assert.notEqual((await link(q.id)).userId, originalId);
    assert.equal((await storage.getQuote(q.id))?.userId, null);
    const owner = await signIn("owner@example.test", "owner");
    const owned = await create("owner@example.test", null, { userId: owner.id });
    await storage.updateQuote(owned.id, { contactEmail: "lead@example.test" });
    assert.equal((await link(owned.id)).userId, owner.id);
    assert.equal((await storage.getQuote(owned.id))?.userId, owner.id);
    assert.equal((await storage.getUser(owner.id))?.email, "owner@example.test");
    await storage.updateQuote(q.id, { isPartial: false });
    const before = await link(q.id);
    await storage.updateQuote(q.id, { contactEmail: "later@example.test" });
    assert.deepEqual(await link(q.id), before);
    await db.update(quotes).set({ commercialSentAt: new Date() }).where(eq(quotes.id, q.id));
    await assert.rejects(storage.updateQuote(q.id, { contactEmail: "sent-change@example.test" }), /Sent contact/);
  });
  await t.test("allocation and contact correction roll back with failed quote transactions", async () => {
    const before = (await db.select().from(users)).length;
    await assert.rejects(inDatabaseTransaction(async () => {
      await create("rollback@example.test");
      throw new Error("synthetic failure");
    }), /synthetic failure/);
    assert.equal((await db.select().from(users)).length, before);
    assert.equal((await db.select().from(clientProspects).where(eq(clientProspects.email, "rollback@example.test"))).length, 0);
    const q = await create("rollback-edit@example.test");
    const prior = await link(q.id);
    await assert.rejects(inDatabaseTransaction(async () => {
      await storage.updateQuote(q.id, { contactEmail: "failed-edit@example.test" });
      throw new Error("synthetic failure");
    }));
    assert.deepEqual(await link(q.id), prior);
    assert.equal((await storage.getQuote(q.id))?.contactEmail, "rollback-edit@example.test");
  });
  await t.test("new assisted finalization grants reference eligibility, not draft access, ownership, workflow or historical access", async () => {
    const assisted = await create("assisted@example.test", null, { quoteOrigin: "assisted" });
    assert.equal((await db.select().from(guestQuoteSubmissions).where(eq(guestQuoteSubmissions.quoteId, assisted.id))).length, 0);
    await storage.updateQuote(assisted.id, { isPartial: false });
    assert.equal((await db.select().from(guestQuoteSubmissions).where(eq(guestQuoteSubmissions.quoteId, assisted.id))).length, 1);
    assert.equal((await storage.getQuote(assisted.id))?.userId, null);
    assert.equal((await storage.getQuote(assisted.id))?.workflowStatus, "intake");
    const historical = await create("historical@example.test", null, { isPartial: false, quoteOrigin: "assisted" });
    await storage.updateQuote(historical.id, { contactName: "Historical edit" });
    assert.equal((await db.select().from(guestQuoteSubmissions).where(eq(guestQuoteSubmissions.quoteId, historical.id))).length, 0);
    const metadata = await prospectAdminMetadata(db);
    assert.equal(metadata((await link(assisted.id)).userId).clientAccessState, "unclaimed");
    assert.equal(metadata((await storage.getUserByEmail("lead@example.test"))!.id).clientAccessState, "verified");
    // An old partial record, with no feature-era creation evidence, cannot
    // become claimable simply because staff edits/finalizes it after rollout.
    const [oldDraft] = await db.insert(quotes).values({
      quoteOrigin: "assisted", isPartial: true, fromAddress: "Legacy origin", toAddress: "Legacy destination",
      homeSize: "small", contactEmail: "old-draft@example.test", serviceMode: "general_point_to_point",
    }).returning();
    await storage.updateQuote(oldDraft.id, { contactName: "Updated old draft" });
    assert.equal(await link(oldDraft.id), undefined);
    await storage.updateQuote(oldDraft.id, { isPartial: false });
    assert.equal((await db.select().from(guestQuoteSubmissions).where(eq(guestQuoteSubmissions.quoteId, oldDraft.id))).length, 0);
  });
});
test.after(async () => { await closeQuoteDatabase(); await closeAccountDatabase(); await pool.end(); });
