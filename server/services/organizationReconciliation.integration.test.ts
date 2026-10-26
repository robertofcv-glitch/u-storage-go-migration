import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { pool, closeAccountDatabase } from "../db";
import { registerCompanyRouter } from "../companyRouter";
import { buildOrganizationReconciliationReport } from "./organizationReconciliation";

test("organization parity reads only required evidence without optional team columns", async () => {
  const snapshot = async () => {
    const result = await pool.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM users t) AS users,
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM companies t) AS companies,
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM mover_profiles t) AS movers,
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM company_memberships t) AS memberships,
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM partner_company_memberships t) AS legacy`);
    return result.rows[0];
  };
  let server: ReturnType<typeof express.application.listen> | undefined;
  try {
    await pool.query(`
      INSERT INTO users(id,email) VALUES
        ('parity-admin','parity-admin@example.test'),('parity-owner','parity-owner@example.test');
      INSERT INTO admin_permissions(user_id,is_super_admin) VALUES('parity-admin',true);
      INSERT INTO user_roles(user_id,role) VALUES('parity-admin','admin');
      INSERT INTO mover_profiles(id,user_id,company_name,partner_status)
        VALUES('parity-company','parity-owner','Synthetic parity Mover','active');
      INSERT INTO companies(id,name,classification,mover_profile_id,owner_user_id)
        VALUES('parity-company','Synthetic parity Mover','partner','parity-company','parity-owner');
      INSERT INTO partner_company_memberships(id,company_id,user_id,role,status)
        VALUES('parity-membership','parity-company','parity-owner','owner','active');
      INSERT INTO company_memberships(id,company_id,user_id,role,status)
        VALUES('parity-membership','parity-company','parity-owner','owner','active');
    `);
    const complete = await buildOrganizationReconciliationReport();
    assert.equal(complete.parity, "ok");
    assert.equal(complete.readOnly, true);
    // Only this file's disposable database is altered, never a managed database.
    await pool.query("ALTER TABLE partner_company_memberships DROP COLUMN personnel_id");
    const before = await snapshot();
    const compatible = await buildOrganizationReconciliationReport();
    const withoutTime = ({ generatedAt: _generatedAt, ...report }: typeof complete) => report;
    assert.deepEqual(withoutTime(compatible), withoutTime(complete));

    const app = express();
    app.use((req, _res, next) => {
      (req as any).clerkLocalUserId = req.headers["x-test-user"];
      next();
    });
    app.use("/api", registerCompanyRouter());
    server = app.listen(0);
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const { port } = server.address() as { port: number };
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/organization/reconciliation`, {
      headers: { "x-test-user": "parity-admin" },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(withoutTime(await response.json()), withoutTime(complete));
    const forbidden = await fetch(`http://127.0.0.1:${port}/api/admin/organization/reconciliation`, {
      headers: { "x-test-user": "parity-owner" },
    });
    assert.equal(forbidden.status, 403);
    assert.deepEqual(await snapshot(), before, "Reporting never changes company/account evidence");

    await pool.query(`UPDATE partner_company_memberships SET role='viewer';
      INSERT INTO company_memberships(id,company_id,invited_email,role,status,invitation_expires_at)
        VALUES('parity-invitation','parity-company','invite@example.test','viewer','invited','2020-01-01')`);
    const discrepancies = await buildOrganizationReconciliationReport();
    assert.equal(discrepancies.parity, "review");
    assert.ok(discrepancies.orphanedRelationships.some(row => row.membershipId === "parity-membership"));
    assert.ok(discrepancies.pendingInvitations.some(row =>
      row.membershipId === "parity-invitation" && row.reason.startsWith("Expired")));
    assert.ok(discrepancies.missingLegacyMemberships.includes("parity-invitation"));

    await pool.query("ALTER TABLE partner_company_memberships RENAME COLUMN role TO missing_role");
    await assert.rejects(buildOrganizationReconciliationReport(), (error: any) =>
      (error?.cause?.code || error?.code) === "42703",
    "Missing required evidence remains an error, never a healthy or empty report");
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await pool.end();
    await closeAccountDatabase();
  }
});
