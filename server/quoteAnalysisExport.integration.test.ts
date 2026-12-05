import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createHash } from "node:crypto";
import http from "node:http";
import { sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { activityLogs } from "@shared/schema";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";
import { loadQuoteAnalysisData } from "./services/quoteAnalysisData";
import { quoteExportDelivery } from "./services/quoteExportDelivery";
import { toQuoteAnalysisRow } from "./services/quoteOperationsExport";

test("analysis export batches authorized relations, preserves loss text, protects ledgers and durably audits CSV delivery", async () => {
  assertIsolatedTestTarget(process.env);
  const app = express();
  let failAudit = "", failRead = false, actorPresent = true;
  const failures: unknown[] = [];
  const q = { id: "q1", isPartial: false, commercialState: "lost", commercialClosedReason: "price_declined",
    serviceMode: "general_point_to_point", fromAddress: "Origen", toAddress: "Destino", contactEmail: "PRIVATE_CUSTOMER@example.test",
    estimatedCost: "1000.00", estimatedCostHigh: "1400.00", estimatedCurrency: "MXN", finalPrice: "1200.00",
    utmCampaign: "A", utmContent: "t1-a-ola1" };
  app.get("/export.csv", quoteExportDelivery({
    actor: async () => actorPresent ? { id: "exporter", canManage: true, impersonating: false } : null,
    quotes: async () => { if (failRead) throw new Error("PRIVATE_DATABASE_FAILURE"); return [q]; },
    related: loadQuoteAnalysisData,
    audit: async log => {
      if (log.action === failAudit) throw new Error("PRIVATE_AUDIT_FAILURE");
      await db.insert(activityLogs).values(log);
    },
    reportFailure: error => { failures.push(error); },
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    await pool.query(`INSERT INTO users(id,email,full_name) VALUES('exporter','exporter@example.test','Synthetic Exporter');
      INSERT INTO quotes(id,from_address,to_address,home_size,service_mode,is_partial,commercial_stage) VALUES
        ('q1','Origen','Destino','studio','general_point_to_point',false,'sent'),
        ('q2','Private origin','Private destination','studio','general_point_to_point',false,'sent');
      INSERT INTO quote_activity_log(quote_id,action_type,actor_type,actor_id,description,metadata)
        VALUES('q1','commercial.lost','admin','exporter','Closed lost','{"reasonCode":"price_declined","explanation":"Precio fuera de presupuesto, texto completo."}');
      INSERT INTO quote_finance_events(quote_id,type,actor_id,reason,data) VALUES
        ('q1','quote.lost','exporter','price_declined','{"notes":"Precio fuera de presupuesto, texto completo."}'),
        ('q2','quote.lost','exporter','other','{"notes":"OTHER_QUOTE_SECRET"}');
      INSERT INTO quote_payment_receipts(quote_id,offer_revision_id,key,fingerprint,amount,currency,reference,evidence_reference,effective_at,transaction_fee,fee_evidence,status,actor_id)
        VALUES('q1','offer','test-key','PRIVATE_FINGERPRINT',1200,'MXN','reference','PRIVATE_EVIDENCE',now(),0,'fee','verified','exporter')`);
    const before = (await pool.query("SELECT jsonb_agg(to_jsonb(q) ORDER BY id) AS rows FROM quotes q")).rows[0];
    const data = await loadQuoteAnalysisData(["q1"], true, new Date());
    assert.equal(data.q1.payments!.rows.length, 1);
    assert.equal(data.q1.lossEvents!.length, 1);
    assert.doesNotMatch(JSON.stringify(data), /OTHER_QUOTE_SECRET|PRIVATE_FINGERPRINT|PRIVATE_EVIDENCE/);
    assert.equal(toQuoteAnalysisRow(q, data).loss_explanation, "Precio fuera de presupuesto, texto completo.");
    const readOnly = await loadQuoteAnalysisData(["q1"], false, new Date());
    assert.equal(readOnly.q1.payments!.status, "restricted");
    assert.equal(readOnly.q1.payments!.rows.length, 0);
    assert.equal(toQuoteAnalysisRow(q, readOnly).loss_explanation, "Precio fuera de presupuesto, texto completo.");
    await pool.query("ALTER TABLE quote_documents RENAME TO quote_documents_unavailable");
    assert.equal((await loadQuoteAnalysisData(["q1"], true, new Date())).q1.documents!.status, "unavailable_schema");
    await pool.query("ALTER TABLE quote_documents_unavailable RENAME TO quote_documents");
    const response = await fetch(`${base}/export.csv`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control")!, /no-store/);
    assert.match(response.headers.get("content-disposition")!, /attachment/);
    const content = Buffer.from(await response.arrayBuffer());
    assert.equal(content.subarray(0, 3).toString("hex"), "efbbbf");
    assert.match(content.toString(), /price_range_high/);
    assert.match(content.toString(), /Precio fuera de presupuesto, texto completo/);
    await new Promise(resolve => setTimeout(resolve, 50));
    const logs = (await pool.query("SELECT * FROM activity_logs WHERE action LIKE 'quote.csv_export_%' ORDER BY created_at")).rows;
    assert.equal(logs.length, 3);
    assert.ok(logs.every(log => log.user_id === "exporter"));
    assert.equal(logs[0].action, "quote.csv_export_requested");
    assert.equal(logs[1].action, "quote.csv_export_prepared");
    assert.equal(logs[2].action, "quote.csv_export_response_completed");
    assert.equal(logs[1].details.rowCount, 1);
    assert.equal(logs[1].details.sha256, createHash("sha256").update(content).digest("hex"));
    assert.equal(logs[1].details.bytes, content.length);
    assert.equal(logs[1].entity_id, response.headers.get("x-export-reference"));
    assert.doesNotMatch(JSON.stringify(logs), /PRIVATE_CUSTOMER|Precio fuera|Origen|PRIVATE_FINGERPRINT/);
    const match = await fetch(`${base}/export.csv?campaign=A&content=t1-a-ola1`);
    assert.equal(match.status, 200);
    assert.match(await match.text(), /PRIVATE_CUSTOMER@example.test/);
    const excluded = await fetch(`${base}/export.csv?campaign=B`);
    assert.equal(excluded.status, 200);
    assert.doesNotMatch(await excluded.text(), /PRIVATE_CUSTOMER@example.test/);
    assert.equal((await fetch(`${base}/export.csv?content=PRIVATE_CUSTOMER@example.test`)).status, 400);
    for (const auditAction of ["quote.csv_export_requested", "quote.csv_export_prepared"]) {
      failAudit = auditAction;
      const unavailable = await fetch(`${base}/export.csv`);
      assert.equal(unavailable.status, 503);
      assert.doesNotMatch(await unavailable.text(), /PRIVATE_|quote_id/);
    }
    failAudit = ""; failRead = true;
    assert.equal((await fetch(`${base}/export.csv`)).status, 503);
    failRead = false; actorPresent = false;
    assert.equal((await fetch(`${base}/export.csv`)).status, 401);
    assert.equal((await fetch(`${base}/export.csv`, { method: "HEAD" })).status, 405);
    assert.equal((await fetch(`${base}/export.csv?status=PRIVATE_CUSTOMER@example.test`)).status, 400);
    actorPresent = true;
    (q as any).clientNotes = "Large analytical record. ".repeat(400000);
    const abortedId = await new Promise<string>((resolve, reject) => {
      const request = http.get(`${base}/export.csv`, response => {
        response.once("data", () => {
          const id = String(response.headers["x-export-reference"]);
          response.destroy(); request.destroy(); resolve(id);
        });
        response.on("error", () => {});
      });
      request.on("error", reject);
    });
    delete (q as any).clientNotes;
    let aborted: any[] = [];
    for (let retry = 0; retry < 40; retry++) {
      aborted = (await pool.query("SELECT action,details FROM activity_logs WHERE entity_id=$1", [abortedId])).rows;
      if (aborted.some(row => row.action === "quote.csv_export_response_aborted")) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(aborted.some(row => row.action === "quote.csv_export_prepared"));
    assert.ok(aborted.some(row => row.action === "quote.csv_export_response_aborted"), "a cancelled large download is not recorded as completed");
    assert.ok(!aborted.some(row => row.action === "quote.csv_export_response_completed"));
    assert.deepEqual((await pool.query("SELECT jsonb_agg(to_jsonb(q) ORDER BY id) AS rows FROM quotes q")).rows[0], before);
    assert.ok(failures.length >= 3);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); await closeAccountDatabase(); }
});
