import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pool } from "../db";

test("review-only additive schema proposal runs and reverses only on a fresh synthetic fixture", async () => {
  // db.ts plus the isolated runner prohibit a restored/customer target.
  // Simulate the six unapplied requirements, not the historical semantic fixes.
  await pool.query(`DROP TABLE delivery_operations,crm_release_approvals,whatsapp_status_receipts,worker_runs;
    DROP INDEX uq_messages_twilio_sid; DROP INDEX uq_wa_messages_twilio_sid`);
  const proposal = await readFile("docs/release-schema-review.sql", "utf8");
  await pool.query(proposal);
  const { rows: tables } = await pool.query(`SELECT count(*)::int AS count FROM information_schema.tables
    WHERE table_schema='public' AND table_name IN ('delivery_operations','crm_release_approvals','whatsapp_status_receipts','worker_runs')`);
  assert.equal(tables[0].count, 4);
  const { rows: indexes } = await pool.query(`SELECT count(*)::int AS count FROM pg_index i
    JOIN pg_class c ON c.oid=i.indexrelid WHERE c.relname IN ('uq_messages_twilio_sid','uq_wa_messages_twilio_sid')
    AND i.indisunique AND i.indisvalid AND i.indisready AND pg_get_expr(i.indpred,i.indrelid) IS NOT NULL`);
  assert.equal(indexes[0].count, 2);
  const { rows: memberships } = await pool.query(`SELECT count(*)::int AS count FROM pg_index i
    JOIN pg_class t ON t.oid=i.indrelid WHERE t.relname IN ('company_memberships','partner_company_memberships')
    AND i.indisunique AND i.indpred IS NOT NULL`);
  assert.equal(memberships[0].count, 6);
  // Before any activation, and only while these fixture tables are empty,
  // reverse this exact additive diff and verify the old schema still works.
  await pool.query(`BEGIN; DROP TABLE delivery_operations,crm_release_approvals,whatsapp_status_receipts,worker_runs;
    DROP INDEX uq_messages_twilio_sid; DROP INDEX uq_wa_messages_twilio_sid; COMMIT`);
  const { rows: quoteCount } = await pool.query("SELECT count(*)::int AS count FROM quotes");
  assert.equal(quoteCount[0].count, 0);
});
