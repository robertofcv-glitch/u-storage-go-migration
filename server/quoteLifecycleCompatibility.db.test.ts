import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { pool } from "./db";

test("compatibility inventory is read-only and never infers sent or paid from labels", async () => {
  const client = await pool.connect();
  try {
    // This test is run only through scripts/run-isolated-tests.mjs.
    const quoteIds: string[] = [];
    for (const [status, partial] of [
      ["solicited", false], ["closed_won", false], ["closed_lost", false],
      ["custom_unknown", false], ["intake", true],
    ] as const) {
      const { rows: [q] } = await client.query(
        `INSERT INTO quotes (from_address,to_address,home_size,service_mode,
          workflow_status,is_partial,contact_email,admin_notes)
         VALUES ('Synthetic origin','Synthetic destination','medium',
          'general_point_to_point',$1,$2,'private@example.test','Private note')
         RETURNING id`, [status, partial],
      );
      quoteIds.push(q.id);
    }
    const paidLostId = quoteIds[2];
    const { rows: [offer] } = await client.query(
      `INSERT INTO quote_offer_revisions (quote_id,version,amount)
       VALUES ($1,1,2500) RETURNING id`, [paidLostId],
    );
    await client.query(
      `INSERT INTO quote_customer_decisions (quote_id,offer_revision_id,decision)
       VALUES ($1,$2,'offer_sent'),($1,$2,'offer_resent')`, [paidLostId, offer.id],
    );
    const { rows: [service] } = await client.query(
      `INSERT INTO operational_services (quote_id,snapshot)
       VALUES ($1,'{}') RETURNING id`, [paidLostId],
    );
    const { rows: [collection] } = await client.query(
      `INSERT INTO service_collections
         (service_id,method,status,amount,verified_at,evidence_reference)
       VALUES ($1,'manual','pending',2500,NULL,'private-evidence-ref') RETURNING id`,
      [service.id],
    );
    // A current pending status cannot hide historical verified money.
    await client.query(
      `INSERT INTO service_collection_events (collection_id,from_status,to_status)
       VALUES ($1,'verified','refunded'),($1,'refunded','pending')`, [collection.id],
    );
    const snapshotSql = `SELECT
      (SELECT jsonb_agg(to_jsonb(q) ORDER BY id) FROM quotes q) AS quotes,
      (SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM operational_services s) AS services,
      (SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM service_collections c) AS collections,
      (SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM service_collection_events e) AS events`;
    const before = await client.query(snapshotSql);
    const reportSql = await readFile("docs/quote-lifecycle-compatibility.sql", "utf8");
    const results = await client.query(reportSql);
    const statements = Array.isArray(results) ? results : [results];
    const report = statements.find(result => result.command === "SELECT")!;
    assert.ok(report);
    assert.ok(statements.every(result => ["BEGIN", "SET", "SELECT", "ROLLBACK"].includes(result.command)));
    assert.equal(report.rows.filter(row => quoteIds.includes(row.quote_id)).length, 5);
    for (const row of report.rows) {
      assert.equal(row.report_transaction_read_only, "on");
      assert.equal(row.mapping_status, "review_required");
      assert.equal(row.approved_target_stage, null);
      assert.match(row.actual_send_evidence, /^unproven/);
      assert.match(row.verified_required_payment, /^unproven/);
    }
    const paidLost = report.rows.find(row => row.quote_id === paidLostId)!;
    assert.equal(paidLost.callback_send_marker_count, "2");
    assert.equal(paidLost.existing_service_count, "1");
    assert.equal(paidLost.historical_money_indicator, true);
    assert.ok(paidLost.review_flags.includes("paid_loss_conflict"));
    assert.equal(paidLost.offer_evidence.length, 1);
    assert.equal(paidLost.collection_evidence[0].events.length, 2);
    assert.equal(report.rows.find(row => row.quote_id === quoteIds[3])!.review_family, "unknown_status_review");
    assert.equal(report.rows.find(row => row.quote_id === quoteIds[4])!.review_family, "draft_candidate");
    assert.doesNotMatch(JSON.stringify(report.rows), /private@example\.test|Private note|private-evidence-ref|Synthetic origin/);
    assert.deepEqual((await client.query(snapshotSql)).rows, before.rows);
  } finally {
    // Protect connection state even when an assertion or SQL statement fails.
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
});
