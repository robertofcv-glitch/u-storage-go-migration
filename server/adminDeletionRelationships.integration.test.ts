import test from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { db, pool, closeAccountDatabase } from "./db";
import { AdminDeletionService } from "./adminDeletion/service";
import { initializeAdminDeletion } from "./adminDeletion/schema";
import { applyRelationship, previewRelationship } from "./services/organizationRelationships";

test("dependency warnings follow actual reviewed ownership transfer, memberships and protected service paths", async t => {
  process.env.SESSION_SECRET = "synthetic_relationship_deletion_secret";
  process.env.MIGRATION_MODE = "true";
  // This suite exercises the pre-existing account-management writer, not the
  // global read-only launch. The original deletion suite separately checks that boundary.
  const migration = await readFile("migrations/0003_generalized_companies.sql", "utf8");
  await db.execute(sql.raw(await readFile("migrations/0017_quote_commercial_foundation.sql", "utf8")));
  await db.execute(sql.raw(await readFile("migrations/0076_retained_quote_references.sql", "utf8")));
  await db.execute(sql.raw(migration.slice(migration.indexOf("CREATE OR REPLACE FUNCTION sync_legacy_partner_membership_to_generalized"))));
  await db.execute(sql`INSERT INTO users(id,email,full_name) VALUES
    ('operator','operator@example.test','Synthetic Operator'),
    ('owner','owner@example.test','Former Owner'),('replacement','replacement@example.test','New Owner'),
    ('ordinary-member','member@example.test','Named Member')`);
  await db.execute(sql`INSERT INTO auth_identities(subject,user_id,initial_verified_email)
    VALUES ('synthetic-owner','owner','owner@example.test'),
      ('synthetic-replacement','replacement','replacement@example.test')`);
  await db.execute(sql`INSERT INTO admin_permissions(user_id,is_super_admin) VALUES('operator',true)`);
  await db.execute(sql`INSERT INTO user_roles(user_id,role) VALUES('operator','admin'),('operator','super_admin')`);
  await initializeAdminDeletion();
  const service = new AdminDeletionService(async () => { throw new Error("No provider call expected"); });
  const actor = { id: "operator", activeRole: "super_admin" };
  const preview = (kind: "users" | "companies" | "quotes", id: string) => service.preview(actor, kind, id);
  const remove = (p: Awaited<ReturnType<typeof preview>>) => service.remove(actor, p.kind, p.id, {
    confirmation: p.confirmationText, reason: "Synthetic reviewed dependency cleanup", previewToken: p.previewToken,
  });
  try {
    for (const classification of ["client", "both"]) await t.test(`real ownership transfer resolves ${classification} owner prerequisite without deleting the business`, async () => {
      if (classification === "both") await db.execute(sql`INSERT INTO mover_profiles(id,user_id,company_name)
        VALUES('transfer-both','owner','Both capabilities')`);
      await db.execute(sql`INSERT INTO companies(id,name,classification,owner_user_id,mover_profile_id)
        VALUES(${`transfer-${classification}`},${`Transfer ${classification}`},${classification},'owner',${classification === "both" ? "transfer-both" : null})`);
      await db.execute(sql`INSERT INTO company_memberships(id,company_id,user_id,role,status)
        VALUES(${`owner-${classification}`},${`transfer-${classification}`},'owner','owner','active'),
        (${`replacement-${classification}`},${`transfer-${classification}`},'replacement','admin','active')`);
      if (classification === "both") await db.execute(sql`INSERT INTO partner_company_memberships(id,company_id,user_id,role,status)
        VALUES('owner-both','transfer-both','owner','owner','active'),
        ('replacement-both','transfer-both','replacement','admin','active')`);
      const before = await preview("users", "owner");
      assert.ok(before.linkedCompanies.some(c => c.id === `transfer-${classification}`));
      const change = { operation: "transfer" as const, companyId: `transfer-${classification}`,
        membershipId: `owner-${classification}`, userId: "replacement" };
      await applyRelationship(change, (await previewRelationship(change)).fingerprint, actor.id);
      await assert.rejects(remove(before), /REFRESH_PREVIEW/);
      const after = await preview("users", "owner");
      assert.equal(after.linkedCompanies.length, 0);
      assert.equal(after.canDelete, true, JSON.stringify(after.blockers));
      assert.ok(after.dependencies?.find(d => d.key === "membership-businesses")?.records.some(r => r.label.includes(`Transfer ${classification}`)));
      if (classification === "both") {
        assert.equal((await db.execute(sql`SELECT user_id FROM mover_profiles WHERE id='transfer-both'`)).rows[0].user_id, "replacement");
      }
    });
    await t.test("ordinary memberships are removed, named businesses and other accounts survive, and display evidence invalidates tokens", async () => {
      await db.execute(sql`UPDATE company_memberships SET invited_by='owner',updated_by='owner' WHERE id='replacement-client'`);
      const attribution = await preview("users", "owner");
      assert.ok(attribution.dependencies?.some(d => d.disposition === "unlink" && d.label.en === "Business memberships"
        && d.records.some(r => r.label.includes("New Owner") && r.label.includes("Transfer client"))),
      "unlinking attribution names the other member whose association survives");
      await db.execute(sql`INSERT INTO company_memberships(id,company_id,user_id,role,status,invitation_token_hash)
        VALUES('ordinary','transfer-client','ordinary-member','member','active','NEVER_EXPOSE_HASH')`);
      const before = await preview("users", "ordinary-member");
      assert.equal(before.canDelete, true);
      const membership = before.dependencies?.find(d => d.label.en === "Business memberships");
      assert.ok(membership?.records.some(r => r.label.includes("Named Member") && r.label.includes("Transfer client")));
      assert.ok(!JSON.stringify(before).includes("NEVER_EXPOSE_HASH"));
      await db.execute(sql`UPDATE companies SET name='Renamed business' WHERE id='transfer-client'`);
      await assert.rejects(remove(before), /REFRESH_PREVIEW/);
      await remove(await preview("users", "ordinary-member"));
      assert.equal((await db.execute(sql`SELECT count(*) n FROM company_memberships WHERE id='ordinary'`)).rows[0].n, "0");
      assert.equal((await db.execute(sql`SELECT count(*) n FROM companies WHERE id='transfer-client'`)).rows[0].n, "1");
      const company = await preview("companies", "transfer-both");
      assert.equal(company.businessClassification, "both");
      assert.equal(company.dependencies?.find(d => d.key === "member-accounts")?.count, 2);
      await remove(company);
      assert.equal((await db.execute(sql`SELECT count(*) n FROM users WHERE id IN ('owner','replacement')`)).rows[0].n, "2");
      assert.equal((await db.execute(sql`SELECT count(*) n FROM companies WHERE id='transfer-client'`)).rows[0].n, "1");
    });
    await t.test("nested service author and partner resource assignment paths expose protected quote folios without new deletion commands", async () => {
      await db.execute(sql`INSERT INTO quotes(id,quote_number,from_address,to_address,home_size,service_mode)
        VALUES('service-quote','SERVICE-001','A','B','medium','general_move')`);
      await db.execute(sql`INSERT INTO operational_services(id,quote_id,snapshot) VALUES('service','service-quote','{}')`);
      await db.execute(sql`INSERT INTO service_timeline_events(id,service_id,type,actor_id)
        VALUES('timeline','service','synthetic','owner')`);
      const user = await preview("users", "owner");
      assert.ok(user.linkedQuotes.some(q => q.reference === "SERVICE-001"));
      const dependency = user.dependencies?.find(d => d.label.en === "Service timeline");
      assert.equal(dependency?.records[0].href, "/admin/dashboard/quotes/service-quote");
      assert.ok(user.dependencies?.find(d => d.key === "quote:service-quote")?.reason.en.includes("do not erase"));
      await db.execute(sql`INSERT INTO mover_profiles(id,user_id,company_name) VALUES('resource','replacement','Resource company')`);
      await db.execute(sql`INSERT INTO companies(id,name,classification,mover_profile_id,owner_user_id)
        VALUES('resource','Resource company','partner','resource','replacement')`);
      await db.execute(sql`INSERT INTO partner_vehicles(id,mover_profile_id,name) VALUES('vehicle','resource','Named truck')`);
      await db.execute(sql`INSERT INTO mover_profiles(id,user_id,company_name) VALUES('assigned','replacement','Assigned company')`);
      await db.execute(sql`INSERT INTO dispatch_assignments(id,quote_id,mover_profile_id,starts_at,ends_at)
        VALUES('assignment','service-quote','assigned',now(),now()+interval '1 hour')`);
      await db.execute(sql`INSERT INTO assignment_vehicles(id,assignment_id,vehicle_id) VALUES('resource-link','assignment','vehicle')`);
      const resource = await preview("companies", "resource");
      assert.equal(resource.canDelete, false);
      assert.ok(resource.linkedQuotes.some(q => q.id === "service-quote"));
      assert.ok(resource.dependencies?.find(d => d.label.en === "Assigned vehicles")?.records.some(r => r.href === "/admin/dashboard/quotes/service-quote"));
      await assert.rejects(remove(resource), /DELETION_BLOCKED/);
      const quote = await preview("quotes", "service-quote");
      assert.equal(quote.canDelete, false);
    });
    await t.test("same-name and incomplete account identities remain distinct from business and invitation contacts", async () => {
      await db.execute(sql`INSERT INTO users(id,email,full_name) VALUES
        ('same-one','same-one@example.test','Same Name'),('same-two','same-two@example.test','Same Name'),
        ('same-noemail',null,'Same Name')`);
      await db.execute(sql`INSERT INTO companies(id,name,classification,owner_user_id)
        VALUES('identity-business','Separate business name','client','same-one')`);
      await db.execute(sql`INSERT INTO company_memberships(id,company_id,user_id,role,status,invited_email) VALUES
        ('same-owner','identity-business','same-one','owner','active',null),
        ('same-member','identity-business','same-two','member','active',null),
        ('same-missing','identity-business','same-noemail','member','active',null),
        ('same-pending','identity-business',null,'viewer','invited','pending-person@example.test')`);
      const company = await preview("companies", "identity-business");
      const members = company.dependencies?.find(entry => entry.key === "member-accounts")?.records || [];
      assert.ok(members.some(member => member.label.includes("Same Name · same-one@example.test")));
      assert.ok(members.some(member => member.label.includes("Same Name · same-two@example.test")));
      assert.ok(members.some(member => member.label.includes("Same Name · Account email unavailable")
        && member.labelEs?.includes("Correo de cuenta no disponible")));
      assert.equal(company.label, "Separate business name");
      assert.ok(company.dependencies?.some(entry => entry.records.some(record =>
        record.label.includes("Invitation email: pending-person@example.test"))));
      const account = await preview("users", "same-two");
      assert.deepEqual(account.account, { fullName: "Same Name", firstName: null, lastName: null, email: "same-two@example.test" });
      assert.equal(account.confirmationText, "DELETE same-two@example.test");
      const missing = await preview("users", "same-noemail");
      assert.equal(missing.account?.email, null);
      assert.equal(missing.confirmationText, "DELETE Same Name");
    });
  } finally {
    await service.close();
    await closeAccountDatabase();
    await pool.end();
  }
});
