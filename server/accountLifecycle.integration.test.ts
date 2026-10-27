import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sql, eq } from "drizzle-orm";
import { pool, getAccountDatabase, closeAccountDatabase } from "./db";
import { companyMemberOptions } from "./services/companyMemberOptions";
import { previewRelationship, applyRelationship } from "./services/organizationRelationships";
import { users, authIdentities, companies, companyMemberships, moverProfiles, partnerCompanyMemberships } from "@shared/schema";

test("connected discovery and relationship lifecycle on a read-only launch and partial team schema", async () => {
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  pool.options.options = "-c default_transaction_read_only=on";
  const db = getAccountDatabase();
  try {
    await db.execute(sql.raw(await readFile("migrations/admin_deletion_operations.sql", "utf8")));
    for (let i = 0; i < 47; i++) {
      const id = `lifecycle-${String(i).padStart(3, "0")}`;
      await db.insert(users).values({ id, fullName: `Lifecycle Person ${i}`, email: `${id}@example.test` });
      if (i !== 46) await db.insert(authIdentities).values({ subject: `synthetic-${id}`, userId: id, initialVerifiedEmail: `${id}@example.test` });
    }
    await db.update(users).set({ isActive: false }).where(eq(users.id, "lifecycle-045"));
    await db.insert(users).values({ id: "actor", email: "actor@example.test" });
    for (const classification of ["client", "partner", "both"]) {
      if (classification !== "client") await db.insert(moverProfiles).values({
        id: classification, userId: "lifecycle-000", companyName: classification,
      });
      await db.insert(companies).values({ id: classification, name: classification, classification,
        ownerUserId: "lifecycle-000", ...(classification !== "client" ? { moverProfileId: classification } : {}) });
      const ownership = { id: `owner-${classification}`, companyId: classification, userId: "lifecycle-000", role: "owner", status: "active" };
      await db.insert(companyMemberships).values(ownership);
      if (classification !== "client") await db.insert(partnerCompanyMemberships).values(ownership);
    }
    await db.insert(companyMemberships).values({ companyId: "client", invitedEmail: "lifecycle-044@example.test", role: "admin", status: "invited" });
    const readConnection = await pool.connect();
    try {
      await readConnection.query("BEGIN");
      await assert.rejects(readConnection.query("SELECT id FROM companies FOR UPDATE"), (error: any) => error.code === "25006");
    } finally { await readConnection.query("ROLLBACK"); readConnection.release(); }
    let cursor: string | null | undefined = undefined;
    const found: string[] = [];
    do {
      const page = await companyMemberOptions("client", "", cursor);
      assert.ok(page.users.length <= 20);
      found.push(...page.users.map(user => user.id));
      cursor = page.nextCursor;
    } while (cursor);
    assert.equal(found.length, 45);
    assert.equal(new Set(found).size, 45);
    assert.equal((await companyMemberOptions("client", "lifecycle-000@example.test")).users[0].associationStatus, "member");
    assert.equal((await companyMemberOptions("client", "Person 44")).users[0].associationStatus, "invited");
    assert.equal((await companyMemberOptions("client", "lifecycle-046@example.test")).emailExists, true, "Retained account email is not a new email");
    assert.equal((await companyMemberOptions("client", "Person 43")).users[0].id, "lifecycle-043");
    await db.insert(partnerCompanyMemberships).values({ id: "legacy-invite", companyId: "partner",
      invitedEmail: "lifecycle-038@example.test", role: "admin", status: "invited" });
    assert.equal((await companyMemberOptions("partner", "Person 38")).users[0].associationStatus, "invited",
      "A retained compatibility invitation cannot be offered as a fresh duplicate");
    await assert.rejects(previewRelationship({ operation: "add", companyId: "partner", userId: "lifecycle-038", role: "admin" }), /already has/);
    await db.execute(sql`ALTER TABLE partner_company_memberships RENAME COLUMN personnel_id TO fixture_personnel_id`);
    await assert.rejects(db.execute(sql`SELECT personnel_id FROM partner_company_memberships`),
      (error: any) => error.cause?.code === "42703");
    for (const classification of ["client", "partner", "both"]) {
      const change = { operation: "add" as const, companyId: classification, userId: "lifecycle-043", role: "admin" };
      const before = await db.select().from(companyMemberships);
      const preview = await previewRelationship(change);
      assert.equal(preview.readOnly, true);
      assert.equal((await db.select().from(companyMemberships)).length, before.length);
      await applyRelationship(change, preview.fingerprint, "actor");
      const [member] = await db.select().from(companyMemberships).where(eq(companyMemberships.userId, "lifecycle-043"));
      assert.ok(member);
      await assert.rejects(applyRelationship(change, preview.fingerprint, "actor"), /already has/);
      if (classification !== "client") {
        const mirrors = await db.execute(sql`SELECT id FROM partner_company_memberships WHERE company_id=${classification} AND user_id='lifecycle-043'`);
        assert.equal(mirrors.rowCount, 1);
      }
    }
    for (const userId of ["lifecycle-045", "lifecycle-046"]) await assert.rejects(
      previewRelationship({ operation: "add", companyId: "client", userId, role: "admin" }), /active existing/);
    await assert.rejects(previewRelationship({ operation: "add", companyId: "client", userId: "lifecycle-044", role: "admin" }), /already has/);
    await assert.rejects(previewRelationship({ operation: "add", companyId: "both", userId: "lifecycle-042", role: "operative" }), /reviewed individual/);
    const change = { operation: "add" as const, companyId: "client", userId: "lifecycle-042", role: "admin" };
    const preview = await previewRelationship(change);
    await db.update(companies).set({ name: "changed" }).where(eq(companies.id, "client"));
    await assert.rejects(applyRelationship(change, preview.fingerprint, "actor"), /changed after preview/);
    assert.equal((await db.select().from(companyMemberships).where(eq(companyMemberships.userId, "lifecycle-042"))).length, 0);
    const initial = { operation: "add" as const, companyId: "client", userId: "lifecycle-041", role: "admin" };
    const created = await applyRelationship(initial, (await previewRelationship(initial)).fingerprint, "actor");
    const move = { operation: "move" as const, companyId: "client", membershipId: created.result.id, targetCompanyId: "partner" };
    const moved = await applyRelationship(move, (await previewRelationship(move)).fingerprint, "actor");
    assert.equal(moved.result.id, created.result.id);
    assert.equal(moved.result.companyId, "partner");
    assert.equal((await db.execute(sql`SELECT company_id FROM partner_company_memberships WHERE id=${moved.result.id}`)).rows[0].company_id, "partner");
    const remove = { operation: "remove" as const, companyId: "partner", membershipId: moved.result.id };
    await applyRelationship(remove, (await previewRelationship(remove)).fingerprint, "actor");
    assert.equal((await db.execute(sql`SELECT count(*) n FROM partner_company_memberships WHERE id=${moved.result.id}`)).rows[0].n, "0");
    assert.equal((await db.select().from(users).where(eq(users.id, "lifecycle-041"))).length, 1);
    await db.insert(companyMemberships).values({ id: "pending-with-user", companyId: "client", userId: "lifecycle-040",
      invitedEmail: "lifecycle-040@example.test", role: "admin", status: "invited" });
    await assert.rejects(previewRelationship({ operation: "move", companyId: "client", membershipId: "pending-with-user", targetCompanyId: "partner" }), /accepted active/);
    await assert.rejects(previewRelationship({ operation: "remove", companyId: "client", membershipId: "owner-client" }), /Transfer ownership/);
    await db.execute(sql`CREATE FUNCTION fixture_reject_relationship_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action='company.relationship.add' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$`);
    await db.execute(sql`CREATE TRIGGER fixture_relationship_audit BEFORE INSERT ON activity_logs
      FOR EACH ROW EXECUTE FUNCTION fixture_reject_relationship_audit()`);
    const rollback = { operation: "add" as const, companyId: "both", userId: "lifecycle-039", role: "admin" };
    await assert.rejects(applyRelationship(rollback, (await previewRelationship(rollback)).fingerprint, "actor"));
    assert.equal((await db.execute(sql`SELECT count(*) n FROM company_memberships WHERE user_id='lifecycle-039'`)).rows[0].n, "0");
    assert.equal((await db.execute(sql`SELECT count(*) n FROM partner_company_memberships WHERE user_id='lifecycle-039'`)).rows[0].n, "0");
  } finally { await closeAccountDatabase(); await pool.end(); }
});
