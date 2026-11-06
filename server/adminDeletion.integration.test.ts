import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { pool, getAccountDatabase, closeAccountDatabase } from "./db";
import { AdminDeletionService } from "./adminDeletion/service";
import { registerAdminDeletionRouter } from "./adminDeletion/router";
import { initializeAdminDeletion } from "./adminDeletion/schema";
import { installPrivateConsole } from "./privateLogging";
import type { DeletionPreview, DeletionKind } from "@shared/adminDeletion";

test("superadmin production-test deletion is confirmed, scoped, recoverable and read-only outside its writer", async t => {
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.MIGRATION_MODE = "true";
  process.env.SESSION_SECRET = "synthetic-deletion-test-only-not-a-real-secret";
  pool.options.options = "-c default_transaction_read_only=on";
  const db = getAccountDatabase();
  const logs: string[] = [], providerCalls: string[] = [];
  const restore = installPrivateConsole(line => logs.push(line));
  let providerFailure = false, providerNotFound = false;
  let providerPause: Promise<void> | undefined, providerEntered: (() => void) | undefined;
  const service = new AdminDeletionService(async subject => {
    providerCalls.push(subject);
    if (providerFailure) throw { status: 503 };
    if (providerNotFound) throw { status: 404 };
    providerEntered?.();
    await providerPause;
    return { id: subject, deleted: true };
  });
  const app = express();
  app.use(express.json());
  // Isolated test authentication fixture only; never installed in the real app.
  app.use((req, _res, next) => {
    (req as any).clerkLocalUserId = req.headers["x-synthetic-actor"];
    (req as any).session = req.headers["x-synthetic-impersonation"]
      ? { impersonatedUser: { id: "target" }, originalAdminUser: { id: "sa" } } : {};
    next();
  });
  app.use("/api", registerAdminDeletionRouter(service));
  const server = app.listen(0);
  await new Promise<void>(resolve => server.on("listening", resolve));
  const address = server.address() as { port: number };
  const request = async (path: string, actor = "sa", method = "GET", body?: unknown, impersonation = false) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api${path}`, {
      method, headers: { ...(actor ? { "x-synthetic-actor": actor } : {}), "Content-Type": "application/json",
        ...(impersonation ? { "x-synthetic-impersonation": "true" } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const preview = async (kind: DeletionKind, id: string) => {
    const result = await request(`/admin/deletions/${kind}/${id}`);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body as DeletionPreview;
  };
  const remove = (p: DeletionPreview, actor = "sa", patch: object = {}) => request(`/admin/deletions/${p.kind}/${p.id}`, actor, "DELETE", {
    previewToken: p.previewToken, confirmation: p.confirmationText, reason: "Remove synthetic production test data", ...patch,
  });
  const newUser = (id: string, email = `${id}@example.test`) => db.execute(sql`INSERT INTO users(id,email) VALUES(${id},${email})`);
  const newQuote = (id: string, userId: string | null = null, companyId: string | null = null) => db.execute(sql`INSERT INTO quotes
    (id,quote_number,from_address,to_address,home_size,service_mode,user_id,company_id,is_partial)
    VALUES(${id},${`TEST-${id}`},'Synthetic origin','Synthetic destination','medium','general_move',${userId},${companyId},false)`);
  const count = async (table: string) => Number((await db.execute(sql.raw(`SELECT count(*) AS n FROM "${table}"`))).rows[0].n);
  try {
    await db.execute(sql.raw(await readFile("migrations/0017_quote_commercial_foundation.sql", "utf8")));
    await db.execute(sql.raw(await readFile("migrations/0076_retained_quote_references.sql", "utf8")));
    for (const id of ["sa", "other-sa", "ordinary-admin", "client", "inactive-sa", "target"]) await newUser(id);
    await db.execute(sql`INSERT INTO user_roles(user_id,role) VALUES ('sa','super_admin'),('other-sa','super_admin'),('ordinary-admin','admin'),('client','client'),('inactive-sa','super_admin'),('target','client')`);
    await db.execute(sql`INSERT INTO admin_permissions(user_id,is_super_admin,can_manage_admins)
      VALUES ('sa',true,true),('ordinary-admin',false,true),('inactive-sa',true,true)`);
    await db.execute(sql`UPDATE users SET is_active=false WHERE id='inactive-sa'`);
    await initializeAdminDeletion();

    await t.test("public and assisted Iniciada use the same quote deletion guards and exact confirmation", async () => {
      for (const origin of ["public", "assisted"]) {
        const id = `started-delete-${origin}`;
        await db.execute(sql`INSERT INTO quotes(id,quote_number,from_address,to_address,home_size,
          service_mode,user_id,is_partial,quote_origin)
          VALUES(${id},${`TEST-${id}`},'Synthetic origin','Synthetic destination','medium',
            'general_move','target',true,${origin})`);
        const p = await preview("quotes", id);
        assert.equal(p.canDelete, true);
        for (const actor of ["ordinary-admin", "client", "inactive-sa"]) {
          assert.equal((await remove(p, actor)).status, 403);
        }
        assert.equal((await remove(p, "sa", { confirmation: "DELETE some-other-quote" })).body.code, "CONFIRMATION_MISMATCH");
        assert.equal((await db.execute(sql`SELECT commercial_stage FROM quotes WHERE id=${id}`)).rows[0].commercial_stage, "draft");
        assert.equal((await remove(p)).status, 200);
        assert.equal((await db.execute(sql`SELECT id FROM quotes WHERE id=${id}`)).rows.length, 0);
        assert.equal((await db.execute(sql`SELECT id FROM users WHERE id='target'`)).rows.length, 1);
      }
    });
    await t.test("malformed historical company names have exact ID-specific confirmations and all existing guards", async () => {
      // The current schema forbids NULL. Model older nullable installations only
      // inside this disposable database, then restore the constraint.
      await db.execute(sql`ALTER TABLE companies ALTER COLUMN name DROP NOT NULL`);
      const fixtures = [
        { id: "unnamed-null", name: null }, { id: "unnamed-empty", name: "" },
        { id: "unnamed-spaces", name: "     " }, { id: "named-normal", name: "Named Company" },
        { id: "named-padded", name: "  Padded Company  " },
      ];
      const phrases = new Set<string>();
      for (const fixture of fixtures) {
        await db.execute(sql`INSERT INTO companies(id,name,owner_user_id) VALUES(${fixture.id},${fixture.name},'target')`);
        const p = await preview("companies", fixture.id);
        const name = fixture.name?.trim();
        assert.equal(p.confirmationText, name ? `DELETE ${name}` : `DELETE COMPANY ${fixture.id}`);
        assert.equal(p.label, name || `Empresa sin nombre / Unnamed company (${fixture.id})`);
        assert.ok(!phrases.has(p.confirmationText));
        phrases.add(p.confirmationText);
        assert.equal(p.canDelete, true);
        assert.equal((await db.execute(sql`SELECT name FROM companies WHERE id=${fixture.id}`)).rows[0].name, fixture.name);
        const owner = await preview("users", "target");
        assert.equal(owner.linkedCompanies.find(c => c.id === fixture.id)?.name, p.label);
        assert.ok(owner.dependencies?.find(d => d.key === "ownership")?.records.some(r => r.label === p.label));
        assert.ok(p.dependencies?.some(d => d.records.some(r => r.id === fixture.id && r.label === p.label)));
        for (const confirmation of ["DELETE", "DELETE COMPANY", "DELETE     ", "DELETE COMPANY another-company", "DELETE null", "DELETE undefined"]) {
          assert.equal((await remove(p, "sa", { confirmation })).body.code, "CONFIRMATION_MISMATCH");
        }
        for (const actor of ["ordinary-admin", "client", "inactive-sa"]) assert.equal((await remove(p, actor)).status, 403);
        assert.equal((await request(`/admin/deletions/companies/${p.id}`, "sa", "DELETE", {
          previewToken: p.previewToken, confirmation: p.confirmationText, reason: "Synthetic cleanup",
        }, true)).status, 403);
        assert.equal((await remove(p, "sa", { reason: " " })).status, 400);
        // A change invisible to display normalization still invalidates the snapshot.
        await db.execute(sql`UPDATE companies SET name=${`${fixture.name || ""} `} WHERE id=${fixture.id}`);
        assert.equal((await remove(p)).body.code, "REFRESH_PREVIEW");
        const fresh = await preview("companies", fixture.id);
        await newQuote(`blocked-${fixture.id}`, null, fixture.id);
        assert.equal((await remove(fresh)).body.code, "REFRESH_PREVIEW");
        const blocked = await preview("companies", fixture.id);
        assert.equal(blocked.canDelete, false);
        assert.equal((await remove(blocked)).body.code, "DELETION_BLOCKED");
        assert.equal((await remove(await preview("quotes", `blocked-${fixture.id}`))).status, 200);
        const eligible = await preview("companies", fixture.id);
        assert.equal((await remove(eligible, "sa", { previewToken: p.previewToken })).body.code, "REFRESH_PREVIEW");
        assert.equal((await remove(eligible)).status, 200);
        assert.equal((await db.execute(sql`SELECT count(*) n FROM companies WHERE id=${fixture.id}`)).rows[0].n, "0");
        assert.equal((await db.execute(sql`SELECT count(*) n FROM users WHERE id='target'`)).rows[0].n, "1");
        assert.equal((await db.execute(sql`SELECT state FROM admin_deletion_operations WHERE target_id=${fixture.id}`)).rows[0].state, "completed");
      }
      await db.execute(sql`ALTER TABLE companies ALTER COLUMN name SET NOT NULL`);
      await db.execute(sql`INSERT INTO companies(id,name) VALUES('unnamed-a',''),('unnamed-b','   ')`);
      const a = await preview("companies", "unnamed-a"), b = await preview("companies", "unnamed-b");
      assert.notEqual(a.confirmationText, b.confirmationText);
      assert.equal((await remove(b, "sa", { confirmation: a.confirmationText })).body.code, "CONFIRMATION_MISMATCH");
      assert.equal((await remove(b, "sa", { previewToken: a.previewToken })).body.code, "REFRESH_PREVIEW");
      assert.equal((await remove(a)).status, 200);
      assert.equal((await remove(b)).status, 200);
    });

    await t.test("only active, non-impersonating superadmins can inspect or execute deletion", async () => {
      assert.equal((await request("/admin/deletion-capabilities", "")).status, 401);
      for (const actor of ["ordinary-admin", "client", "inactive-sa"]) {
        assert.equal((await request("/admin/deletion-capabilities", actor)).body.canDelete, false);
        assert.equal((await request("/admin/deletions/users/target", actor)).status, 403);
      }
      assert.equal((await request("/admin/deletion-capabilities", "sa", "GET", undefined, true)).body.canDelete, false);
      assert.equal((await request("/admin/deletion-capabilities")).body.canDelete, true);
      const p = await preview("users", "target");
      for (const actor of ["ordinary-admin", "client", "inactive-sa"])
        assert.equal((await remove(p, actor)).status, 403);
      assert.equal(providerCalls.length, 0);
    });
    await t.test("self and superadmin accounts are protected", async () => {
      assert.equal((await preview("users", "sa")).canDelete, false);
      assert.equal((await preview("users", "other-sa")).canDelete, false);
      assert.ok((await preview("users", "sa")).blockers.some(b => b.code === "SELF_DELETION_DENIED"));
    });
    await t.test("linked quotes and companies are identified, not cascaded from account deletion", async () => {
      await db.execute(sql`INSERT INTO companies(id,name,owner_user_id) VALUES('customer-company','Synthetic company','target')`);
      await newQuote("linked", "target", "customer-company");
      const user = await preview("users", "target"), company = await preview("companies", "customer-company");
      assert.equal(user.canDelete, false);
      assert.equal(company.canDelete, false);
      assert.deepEqual(user.linkedQuotes.map(q => q.reference), ["TEST-linked"]);
      assert.equal(user.linkedQuotes[0].href, "/admin/dashboard/quotes/linked");
      assert.equal(company.linkedQuotes[0].id, "linked");
      assert.equal(user.linkedCompanies[0].id, "customer-company");
      assert.ok(user.dependencies?.find(d => d.key === "ownership")?.reason.en.includes("Transfer ownership"));
      assert.ok(user.dependencies?.find(d => d.key === "quote:linked")?.reason.en.includes("account holder"));
      assert.equal((await remove(user)).body.code, "DELETION_BLOCKED");
      assert.equal((await remove(company)).body.code, "DELETION_BLOCKED");
    });
    await t.test("confirmation, reason and signed current preview are all required", async () => {
      const p = await preview("quotes", "linked");
      assert.equal(p.canDelete, true);
      assert.equal((await remove(p, "sa", { confirmation: "DELETE another record" })).status, 400);
      assert.equal((await remove(p, "sa", { reason: "" })).status, 400);
      assert.equal((await remove(p, "sa", { force: true })).status, 400);
      assert.equal((await remove(p, "sa", { previewToken: p.previewToken + "x" })).body.code, "REFRESH_PREVIEW");
      const realNow = Date.now;
      try {
        Date.now = () => realNow() + 16 * 60_000;
        assert.equal((await remove(p)).body.code, "REFRESH_PREVIEW", "expired signed previews cannot delete");
      } finally { Date.now = realNow; }
      assert.equal((await request("/admin/deletions/users/target", "sa", "DELETE", {
        previewToken: p.previewToken, confirmation: p.confirmationText, reason: "Synthetic test cleanup",
      })).body.code, "REFRESH_PREVIEW");
      await db.execute(sql`INSERT INTO inventory_items(quote_id,item_name,quantity) VALUES ('linked','Synthetic chair',2)`);
      assert.equal((await remove(p)).body.code, "REFRESH_PREVIEW");
      assert.equal(await count("quotes"), 1);
    });
    await t.test("deleting a quote removes its owned data, retains immutable audit, and unlocks company deletion", async () => {
      await db.execute(sql`INSERT INTO quote_audit_events(quote_id,event_type,actor_type) VALUES('linked','synthetic.audit','system')`);
      await db.execute(sql`INSERT INTO quote_activity_log(id,quote_id,action_type,description,actor_id,created_at)
        VALUES('routed-history-activity','linked','quote_submitted','Synthetic submission','sa','2026-11-01 12:34:56.123456')`);
      await db.execute(sql`INSERT INTO quote_status_history(id,quote_id,to_status,actor_id,created_at)
        VALUES('routed-history-status','linked','pending','sa','2026-11-01 12:34:56.654321')`);
      const history = async () => (await db.execute(sql`SELECT to_jsonb(h)::text evidence FROM quote_activity_log h WHERE quote_id='linked'
        UNION ALL SELECT to_jsonb(h)::text FROM quote_status_history h WHERE quote_id='linked' ORDER BY evidence`)).rows;
      const originalHistory = await history();
      const beforeAudit = await count("quote_audit_events");
      const p = await preview("quotes", "linked");
      assert.ok(p.affected.some(row => row.table === "inventory_items" && row.count === 1));
      assert.ok(!p.affected.some(row => ["quote_activity_log", "quote_status_history"].includes(row.table)));
      assert.equal((await remove(p, "ordinary-admin")).status, 403);
      const deleted = await remove(p);
      assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
      assert.deepEqual(await history(), originalHistory);
      assert.equal(await count("quotes"), 0);
      assert.equal(await count("inventory_items"), 0);
      assert.ok(await count("quote_audit_events") >= beforeAudit);
      assert.equal((await remove(p)).status, 200, "An uncertain HTTP response can be reconciled without repeating deletion");
      const c = await preview("companies", "customer-company");
      assert.equal(c.canDelete, true, JSON.stringify(c.blockers));
      assert.equal((await remove(c)).status, 200);
    });
    await t.test("quote intake cleanup is exact, transactional and retains shared client profiles", async () => {
      await db.execute(sql.raw(await readFile("migrations/0030_claimable_client_profiles.sql", "utf8")));
      await newUser("intake-client");
      await db.execute(sql`INSERT INTO client_prospects(user_id,state,source,email)
        VALUES('intake-client','unclaimed','quote_intake_v1','intake-client@example.test')`);
      await db.execute(sql`INSERT INTO companies(id,name,owner_user_id)
        VALUES('intake-company','Retained intake company','intake-client')`);
      const intake = (id: string) => db.execute(sql`INSERT INTO quote_client_intakes(quote_id) VALUES(${id})`);
      const link = (id: string) => db.execute(sql`INSERT INTO quote_prospects(quote_id,user_id,state)
        VALUES(${id},'intake-client','associated')`);
      const rows = async (table: string, id: string) => (await db.execute(
        sql`SELECT * FROM ${sql.identifier(table)} WHERE quote_id=${id}`)).rows;
      await newQuote("intake-shared", "intake-client", "intake-company");
      await intake("intake-shared");
      await link("intake-shared");
      const retained = {
        user: (await db.execute(sql`SELECT * FROM users WHERE id='intake-client'`)).rows,
        prospect: (await db.execute(sql`SELECT * FROM client_prospects WHERE user_id='intake-client'`)).rows,
        company: (await db.execute(sql`SELECT * FROM companies WHERE id='intake-company'`)).rows,
        intake: await rows("quote_client_intakes", "intake-shared"),
        link: await rows("quote_prospects", "intake-shared"),
      };
      for (const mode of ["intake", "link", "both"]) {
        const id = `intake-${mode}`;
        await newQuote(id, "intake-client", "intake-company");
        if (mode !== "link") await intake(id);
        if (mode !== "intake") await link(id);
        const p = await preview("quotes", id);
        assert.equal(p.canDelete, true, JSON.stringify(p.blockers));
        for (const [table, present, en, es] of [
          ["quote_client_intakes", mode !== "link", "Quote intake record", "Registro de captura de cotización"],
          ["quote_prospects", mode !== "intake", "Quote prospect link", "Vínculo de cotización con prospecto"],
        ] as const) {
          assert.equal(p.affected.find(d => d.table === table)?.count, present ? 1 : undefined);
          if (present) {
            const d = p.dependencies!.find(d => d.label.en === en)!;
            assert.equal(d.label.es, es);
            assert.equal(d.disposition, "delete");
            assert.equal(d.count, 1);
            assert.match(d.reason.en, /Only this quote's/);
            assert.match(d.reason.es, /Solo se eliminan/);
          }
        }
        // Repeat authorization is enforced even with an eligible signed preview.
        assert.equal((await remove(p, "ordinary-admin")).status, 403);
        assert.equal((await remove(p)).status, 200);
        assert.deepEqual(await rows("quote_client_intakes", id), []);
        assert.deepEqual(await rows("quote_prospects", id), []);
        assert.equal((await db.execute(sql`SELECT state FROM admin_deletion_operations WHERE target_id=${id}`)).rows[0].state, "completed");
      }
      assert.deepEqual((await db.execute(sql`SELECT * FROM users WHERE id='intake-client'`)).rows, retained.user);
      assert.deepEqual((await db.execute(sql`SELECT * FROM client_prospects WHERE user_id='intake-client'`)).rows, retained.prospect);
      assert.deepEqual((await db.execute(sql`SELECT * FROM companies WHERE id='intake-company'`)).rows, retained.company);
      assert.deepEqual(await rows("quote_client_intakes", "intake-shared"), retained.intake);
      assert.deepEqual(await rows("quote_prospects", "intake-shared"), retained.link);

      await newQuote("intake-stale");
      const empty = await preview("quotes", "intake-stale");
      await intake("intake-stale");
      assert.equal((await remove(empty)).body.code, "REFRESH_PREVIEW");
      const one = await preview("quotes", "intake-stale");
      await link("intake-stale");
      assert.equal((await remove(one)).body.code, "REFRESH_PREVIEW");
      const both = await preview("quotes", "intake-stale");
      await db.execute(sql`UPDATE quote_prospects SET state='review' WHERE quote_id='intake-stale'`);
      assert.equal((await remove(both)).body.code, "REFRESH_PREVIEW");
      const current = await preview("quotes", "intake-stale");
      // Fail on the root after child cleanup, proving transaction/audit rollback.
      await db.execute(sql`CREATE FUNCTION synthetic_reject_quote_delete() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'synthetic rollback'; END $$`);
      await db.execute(sql`CREATE TRIGGER synthetic_reject_quote_delete BEFORE DELETE ON quotes
        FOR EACH ROW WHEN (OLD.id='intake-stale') EXECUTE FUNCTION synthetic_reject_quote_delete()`);
      const rollback = await remove(current);
      assert.equal(rollback.status, 409);
      assert.equal(rollback.body.code, "DELETION_DATABASE_GUARD");
      assert.ok(logs.some(line => JSON.parse(line).stage === "deletion-root"));
      assert.equal((await rows("quote_client_intakes", "intake-stale")).length, 1);
      assert.equal((await rows("quote_prospects", "intake-stale")).length, 1);
      assert.equal((await db.execute(sql`SELECT count(*) n FROM quotes WHERE id='intake-stale'`)).rows[0].n, "1");
      assert.equal((await db.execute(sql`SELECT count(*) n FROM admin_deletion_operations WHERE target_id='intake-stale'`)).rows[0].n, "0");
      await db.execute(sql`DROP TRIGGER synthetic_reject_quote_delete ON quotes`);
      await db.execute(sql`DROP FUNCTION synthetic_reject_quote_delete()`);
      assert.equal((await remove(await preview("quotes", "intake-stale"))).status, 200);

      // A new reference in an approved intake table is NOT an approved ownership edge.
      await db.execute(sql`ALTER TABLE quote_prospects ADD COLUMN synthetic_other_quote_id varchar REFERENCES quotes(id) ON DELETE CASCADE`);
      await db.execute(sql`UPDATE quote_prospects SET synthetic_other_quote_id='intake-shared' WHERE quote_id='intake-shared'`);
      const unknown = await preview("quotes", "intake-shared");
      assert.equal(unknown.canDelete, false);
      assert.ok(unknown.blockers.some(b => b.table === "quote_prospects"));
      assert.equal((await remove(unknown)).body.code, "DELETION_BLOCKED");
      await db.execute(sql`ALTER TABLE quote_prospects DROP COLUMN synthetic_other_quote_id`);
      // Also reject new references on a previously recognized quote-child table.
      await db.execute(sql`ALTER TABLE inventory_items ADD COLUMN synthetic_other_quote_id varchar REFERENCES quotes(id) ON DELETE CASCADE`);
      await db.execute(sql`INSERT INTO inventory_items(quote_id,item_name,quantity,synthetic_other_quote_id)
        VALUES('intake-shared','Retained item',1,'intake-shared')`);
      assert.equal((await preview("quotes", "intake-shared")).canDelete, false);
      await db.execute(sql`ALTER TABLE inventory_items DROP COLUMN synthetic_other_quote_id`);

      for (const protection of ["financial", "offer", "service"]) {
        const id = `intake-protected-${protection}`;
        await newQuote(id);
        await intake(id);
        await link(id);
        if (protection === "financial") await db.execute(sql`INSERT INTO quote_cancellation_authorizations
          (quote_id,expected_version,policy_version,approved_by,approved_at,refund_obligation,reason_code)
          VALUES(${id},1,'synthetic','sa',now(),'{}','synthetic')`);
        if (protection === "offer") await db.execute(sql`INSERT INTO quote_offer_revisions(quote_id,version,amount)
          VALUES(${id},1,100)`);
        if (protection === "service") await db.execute(sql`INSERT INTO operational_services(quote_id,snapshot)
          VALUES(${id},'{}')`);
        const protectedPreview = await preview("quotes", id);
        assert.equal(protectedPreview.canDelete, false);
        assert.ok(protectedPreview.blockers.some(b => b.code === "FINANCIAL_OR_OPERATIONAL_HISTORY"));
        assert.equal((await remove(protectedPreview)).body.code, "DELETION_BLOCKED");
        assert.equal((await rows("quote_client_intakes", id)).length, 1);
        assert.equal((await rows("quote_prospects", id)).length, 1);
      }
    });
    await t.test("company deletion removes profile/configuration/memberships but not member accounts", async () => {
      await db.execute(sql`INSERT INTO mover_profiles(id,user_id,company_name) VALUES('partner-profile','target','Synthetic partner')`);
      await db.execute(sql`INSERT INTO companies(id,name,classification,mover_profile_id,owner_user_id)
        VALUES('partner-company','Synthetic partner','both','partner-profile','target')`);
      await db.execute(sql`INSERT INTO company_memberships(company_id,user_id,role,status)
        VALUES('partner-company','target','owner','active')`);
      await db.execute(sql`INSERT INTO partner_company_memberships(company_id,user_id,role,status)
        VALUES('partner-profile','target','owner','active')`);
      await db.execute(sql`INSERT INTO partner_vehicles(mover_profile_id,vehicle_type,name)
        VALUES('partner-profile','truck','Synthetic truck')`);
      const p = await preview("companies", "partner-company");
      assert.equal(p.businessClassification, "both");
      assert.ok(p.dependencies?.some(d => d.label.en === "Vehicles" && d.records.some(r => r.label.includes("Synthetic truck"))));
      assert.ok(p.dependencies?.find(d => d.key === "member-accounts")?.records.some(r => r.id === "target"));
      assert.equal(p.canDelete, true, JSON.stringify(p.blockers));
      assert.equal((await remove(p)).status, 200);
      assert.equal(await count("mover_profiles"), 0);
      assert.equal(await count("company_memberships"), 0);
      assert.equal(await count("partner_company_memberships"), 0);
      assert.equal(await count("partner_vehicles"), 0);
      assert.equal((await preview("users", "target")).canDelete, true);
    });
    await t.test("indirect user links identify the quote instead of leaving an unexplained dependency", async () => {
      await newUser("reviewer");
      await newUser("partner-owner");
      await db.execute(sql`INSERT INTO mover_profiles(id,user_id,company_name) VALUES('invited-profile','partner-owner','Synthetic invited partner')`);
      await newQuote("indirect-quote");
      await db.execute(sql`INSERT INTO quote_invitations(id,quote_id,mover_profile_id,invited_by)
        VALUES('indirect-invitation','indirect-quote','invited-profile','reviewer')`);
      const p = await preview("users", "reviewer");
      assert.equal(p.canDelete, false);
      assert.deepEqual(p.linkedQuotes.map(q => q.reference), ["TEST-indirect-quote"]);
      assert.ok(p.dependencies?.find(d => d.key === "quote:indirect-quote")?.reason.en.includes("invitation author"));
      assert.equal((await remove(p)).body.code, "DELETION_BLOCKED");
      assert.equal((await remove(await preview("quotes", "indirect-quote"))).status, 200);
      assert.equal((await remove(await preview("users", "reviewer"))).status, 200);
    });
    await t.test("pending work is removed with a quote, but in-flight/uncertain delivery blocks deletion", async () => {
      await newQuote("pending-work");
      await db.execute(sql`INSERT INTO pre_quote_notifications(id,quote_id,channel,state,payload,expires_at)
        VALUES('pending-email','pending-work','email','pending','{}',now()+interval '1 day')`);
      await db.execute(sql`INSERT INTO crm_outbox(partner,quote_id,payload) VALUES('synthetic','pending-work','{}')`);
      const p = await preview("quotes", "pending-work");
      assert.equal(p.canDelete, true, JSON.stringify(p.blockers));
      assert.equal((await remove(p)).status, 200);
      assert.equal(await count("pre_quote_notifications"), 0);
      assert.equal(await count("crm_outbox"), 0);
      await newQuote("uncertain-email");
      await db.execute(sql`INSERT INTO pre_quote_notifications(id,quote_id,channel,state,payload,expires_at)
        VALUES('sending-email','uncertain-email','email','sending','{}',now()+interval '1 day')`);
      const blocked = await preview("quotes", "uncertain-email");
      assert.equal(blocked.canDelete, false);
      assert.ok(blocked.blockers.some(b => b.code === "DELIVERY_REQUIRES_REVIEW"));
      // Settled CRM logs (never sent, delivered, or terminally failed) are not
      // a reason to keep a test quote; a retry in flight still is.
      await newQuote("settled-crm");
      await db.execute(sql`INSERT INTO crm_outbox(partner,quote_id,payload,status,attempts) VALUES
        ('synthetic','settled-crm','{}','dry_run',0),('synthetic','settled-crm','{}','sent',1),('synthetic','settled-crm','{}','failed',5)`);
      const settled = await preview("quotes", "settled-crm");
      assert.equal(settled.canDelete, true, JSON.stringify(settled.blockers));
      assert.equal((await remove(settled)).status, 200);
      assert.equal(await count("crm_outbox"), 0);
      await newQuote("retrying-crm");
      await db.execute(sql`INSERT INTO crm_outbox(partner,quote_id,payload,status,attempts) VALUES('synthetic','retrying-crm','{}','pending',1)`);
      const retrying = await preview("quotes", "retrying-crm");
      assert.equal(retrying.canDelete, false);
      assert.ok(retrying.blockers.some(b => b.code === "DELIVERY_REQUIRES_REVIEW" && b.table === "crm_outbox"));
      // A release-approved row is selectable by the CRM worker (in flight), so
      // deleting its quote could still send the lead afterward: blocked.
      await db.execute(sql`CREATE TABLE IF NOT EXISTS crm_release_approvals(outbox_id text PRIMARY KEY,approved_by text NOT NULL,
        evidence_reference text NOT NULL,approved_payload jsonb NOT NULL,approved_at timestamptz NOT NULL DEFAULT now(),revoked boolean NOT NULL DEFAULT false)`);
      for (const status of ["dry_run", "pending"]) {
        const quote = `approved-crm-${status}`;
        await newQuote(quote);
        await db.execute(sql`INSERT INTO crm_outbox(id,partner,quote_id,payload,status,attempts) VALUES(${quote},'synthetic',${quote},'{}',${status},0)`);
        await db.execute(sql`INSERT INTO crm_release_approvals(outbox_id,approved_by,evidence_reference,approved_payload) VALUES(${quote},'owner','synthetic','{}')`);
        const approved = await preview("quotes", quote);
        assert.equal(approved.canDelete, false, status);
        assert.ok(approved.blockers.some(b => b.code === "DELIVERY_REQUIRES_REVIEW" && b.table === "crm_outbox"), status);
        assert.equal((await remove(approved)).body.code, "DELETION_BLOCKED");
      }
      // Tie the rule to the worker's actual selection: every row it could pick
      // up (live or dry-run mode) belongs to a quote whose deletion is blocked.
      const { storage } = await import("./storage");
      const selectable = await storage.getDeliverableCrmOutboxEntries(50, true);
      assert.deepEqual(selectable.map(e => e.quoteId).sort(), ["approved-crm-dry_run", "approved-crm-pending"]);
      // A revoked approval makes the row unselectable again.
      await db.execute(sql`UPDATE crm_release_approvals SET revoked=true WHERE outbox_id='approved-crm-dry_run'`);
      const revoked = await preview("quotes", "approved-crm-dry_run");
      assert.equal(revoked.canDelete, true, JSON.stringify(revoked.blockers));
      // An attempted delivery later parked as dry_run (unapproved) is still uncertain.
      await newQuote("attempted-dry-run");
      await db.execute(sql`INSERT INTO crm_outbox(partner,quote_id,payload,status,attempts) VALUES('synthetic','attempted-dry-run','{}','dry_run',2)`);
      const attempted = await preview("quotes", "attempted-dry-run");
      assert.equal(attempted.canDelete, false);
      assert.ok(attempted.blockers.some(b => b.code === "DELIVERY_REQUIRES_REVIEW" && b.table === "crm_outbox"));

      // The worker persists attempts>0 (a claim) before any provider call, so an
      // in-flight row is the attempted state above even if approval is later
      // revoked; releaseReliability.db.test.ts pauses the real worker to prove it.
    });
    await t.test("financial history blocks deletion even when its reference is deliberately soft", async () => {
      await newQuote("financial");
      await db.execute(sql`INSERT INTO quote_cancellation_authorizations
        (quote_id,expected_version,policy_version,approved_by,approved_at,refund_obligation,reason_code)
        VALUES('financial',1,'synthetic','sa',now(),'{}','synthetic')`);
      const p = await preview("quotes", "financial");
      assert.equal(p.canDelete, false);
      assert.ok(p.blockers.some(b => b.code === "FINANCIAL_OR_OPERATIONAL_HISTORY"));
      assert.equal((await remove(p)).body.code, "DELETION_BLOCKED");
    });
    await t.test("unexpected dependencies block automatic FK cascading, and changed row values invalidate a preview", async () => {
      await newQuote("unexpected");
      await db.execute(sql`CREATE TABLE synthetic_new_dependency(id text PRIMARY KEY,quote_id varchar REFERENCES quotes(id) ON DELETE CASCADE)`);
      await db.execute(sql`INSERT INTO synthetic_new_dependency VALUES('keep','unexpected')`);
      const p = await preview("quotes", "unexpected");
      assert.equal(p.canDelete, false);
      assert.ok(p.blockers.some(b => b.table === "synthetic_new_dependency"));
      const unknown = p.dependencies?.find(d => d.label.en.startsWith("Unrecognized"));
      assert.ok(unknown?.reason.en.includes("No known destination"));
      assert.deepEqual(unknown?.records, []);
      assert.equal((await remove(p)).body.code, "DELETION_BLOCKED");
      await db.execute(sql`DELETE FROM synthetic_new_dependency`);
      const clean = await preview("quotes", "unexpected");
      await db.execute(sql`UPDATE quotes SET from_address='Synthetic changed origin' WHERE id='unexpected'`);
      assert.equal((await remove(clean)).body.code, "REFRESH_PREVIEW");
    });
    await t.test("provider uncertainty leaves an inactive, recoverable local account; a fresh explicit retry completes it", async () => {
      await newUser("identity", "signup-again@example.test");
      await db.execute(sql`INSERT INTO auth_identities(subject,user_id,initial_verified_email)
        VALUES('user_synthetic_identity','identity','signup-again@example.test')`);
      providerFailure = true;
      const p = await preview("users", "identity");
      assert.equal(p.removesSignInAccount, true);
      assert.equal((await remove(p)).status, 503);
      assert.equal((await db.execute(sql`SELECT is_active FROM users WHERE id='identity'`)).rows[0].is_active, false);
      assert.equal((await db.execute(sql`SELECT state FROM admin_deletion_operations WHERE target_id='identity'`)).rows[0].state, "review");
      providerFailure = false;
      const recovery = await preview("users", "identity");
      assert.equal(recovery.recovery, true);
      const result = await remove(recovery);
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.equal((await db.execute(sql`SELECT count(*) AS n FROM auth_identities WHERE user_id='identity'`)).rows[0].n, "0");
      await newUser("identity-again", "signup-again@example.test");
      assert.deepEqual(providerCalls, ["user_synthetic_identity", "user_synthetic_identity"]);
    });
    await t.test("concurrent deletion never repeats provider calls, and a mapped provider 404 is safely reconciled", async () => {
      await newUser("concurrent");
      await db.execute(sql`INSERT INTO auth_identities(subject,user_id,initial_verified_email)
        VALUES('user_synthetic_concurrent','concurrent','concurrent@example.test')`);
      let release!: () => void, entered!: () => void;
      providerPause = new Promise<void>(resolve => { release = resolve; });
      const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
      providerEntered = entered;
      const p = await preview("users", "concurrent");
      const first = remove(p);
      await enteredPromise;
      try {
        const duplicate = await remove(p);
        assert.equal(duplicate.status, 409);
        assert.equal(duplicate.body.code, "DELETION_IN_PROGRESS");
      } finally {
        release();
        providerPause = undefined;
        providerEntered = undefined;
      }
      assert.equal((await first).status, 200);
      assert.equal(providerCalls.filter(s => s === "user_synthetic_concurrent").length, 1);
      await newUser("provider-absent");
      await db.execute(sql`INSERT INTO auth_identities(subject,user_id,initial_verified_email)
        VALUES('user_synthetic_absent','provider-absent','provider-absent@example.test')`);
      providerNotFound = true;
      assert.equal((await remove(await preview("users", "provider-absent"))).status, 200);
      providerNotFound = false;
    });
    await t.test("new membership evidence during a provider checkpoint is retained for explicit recovery review", async () => {
      await newUser("dependency-race");
      await db.execute(sql`INSERT INTO auth_identities(subject,user_id,initial_verified_email)
        VALUES('user_synthetic_dependency_race','dependency-race','dependency-race@example.test')`);
      await db.execute(sql`INSERT INTO companies(id,name) VALUES('race-business','Concurrent business')`);
      let release!: () => void, entered!: () => void;
      providerPause = new Promise<void>(resolve => { release = resolve; });
      const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
      providerEntered = entered;
      const p = await preview("users", "dependency-race");
      const deleting = remove(p);
      await enteredPromise;
      try {
        await db.execute(sql`INSERT INTO company_memberships(id,company_id,user_id,role,status)
          VALUES('new-membership','race-business','dependency-race','member','active')`);
      } finally {
        release();
        providerPause = undefined;
        providerEntered = undefined;
      }
      const result = await deleting;
      assert.equal(result.body.code, "RELATED_RECORDS_CHANGED_REVIEW_REQUIRED");
      assert.equal((await db.execute(sql`SELECT count(*) n FROM company_memberships WHERE id='new-membership'`)).rows[0].n, "1");
      const review = await preview("users", "dependency-race");
      assert.equal(review.recovery, true);
      assert.ok(review.dependencies?.find(d => d.key === "membership-businesses")?.records.some(r => r.label === "Concurrent business"));
      assert.equal((await db.execute(sql`SELECT is_active FROM users WHERE id='dependency-race'`)).rows[0].is_active, false);
    });
    await t.test("ordinary local-only users can be removed and re-register without touching any provider", async () => {
      const calls = providerCalls.length;
      const p = await preview("users", "target");
      assert.equal(p.canDelete, true, JSON.stringify(p.blockers));
      assert.equal((await remove(p)).status, 200);
      await newUser("target-again", "target@example.test");
      assert.equal(providerCalls.length, calls);
    });
    await t.test("live database without the SQL role-authority helper still deletes eligible quotes for the superadmin only", async () => {
      // Publish does not install functions; the live database lacked this helper
      // and every confirmation failed with SQLSTATE 42883 (HTTP 503).
      await db.execute(sql`ALTER FUNCTION platform_lock_authority(text,text,text[]) RENAME TO synthetic_absent_lock_authority`);
      try {
        await newQuote("helper-absent");
        await db.execute(sql`INSERT INTO quote_activity_log(id,quote_id,action_type,description,actor_id)
          VALUES('helper-absent-activity','helper-absent','quote_submitted','Synthetic submission','sa')`);
        const p = await preview("quotes", "helper-absent");
        assert.equal(p.canDelete, true, JSON.stringify(p.blockers));
        assert.equal((await remove(p, "ordinary-admin")).status, 403);
        assert.equal((await remove(p, "inactive-sa")).status, 403);
        const deleted = await remove(p);
        assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
        assert.equal(Number((await db.execute(sql`SELECT count(*) n FROM quotes WHERE id='helper-absent'`)).rows[0].n), 0);
      } finally {
        await db.execute(sql`ALTER FUNCTION synthetic_absent_lock_authority(text,text,text[]) RENAME TO platform_lock_authority`);
      }
    });
    await t.test("commercial schema drift does not require activating finance or general writes", async () => {
      await db.execute(sql`ALTER TABLE quote_offer_revisions DROP COLUMN snapshot`);
      await newQuote("legacy-schema");
      const p = await preview("quotes", "legacy-schema");
      assert.equal(p.canDelete, true);
      assert.equal((await remove(p)).status, 200);
      assert.equal((await pool.query("SHOW transaction_read_only")).rows[0].transaction_read_only, "on");
      assert.equal(process.env.MIGRATION_MODE, "true");
      assert.ok(!logs.join("\n").includes("signup-again@example.test"));
      assert.ok(!logs.join("\n").includes("Synthetic origin"));
      assert.ok(await count("admin_deletion_operations") >= 5);
    });
    await t.test("missing audit storage disables deletion without self-migration or granting ordinary users", async () => {
      await db.execute(sql`DROP INDEX admin_deletion_target`);
      await initializeAdminDeletion();
      const capabilities = await request("/admin/deletion-capabilities");
      assert.equal(capabilities.body.canDelete, false);
      assert.equal(capabilities.body.reason, "deletion_schema_not_ready");
      assert.equal((await request("/admin/deletions/users/client")).status, 503);
      assert.equal((await request("/admin/deletion-capabilities", "ordinary-admin")).body.canDelete, false);
      assert.equal((await db.execute(sql`SELECT count(*) AS n FROM pg_indexes WHERE indexname='admin_deletion_target'`)).rows[0].n, "0");
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    restore();
    await service.close();
    await closeAccountDatabase();
    await pool.end();
  }
});
