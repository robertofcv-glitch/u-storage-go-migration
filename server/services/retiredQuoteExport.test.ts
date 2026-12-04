import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { quoteExportDelivery } from "./quoteExportDelivery";

test("retired export filters select Nueva and retain source evidence in CSV", async () => {
  const rows = [
    { id: "conflicted", commercialState: "needs_review", commercialStage: "completed", isPartial: false },
    { id: "new-quote", commercialState: "submitted_new", isPartial: false },
    { id: "verified-booking-marker", commercialState: "confirmed", isPartial: false },
    { id: "draft-quote", commercialState: "draft", isPartial: true },
  ];
  const before = JSON.stringify(rows);
  const audits: any[] = [];
  const app = express();
  app.get("/export", quoteExportDelivery({
    actor: async () => ({ id: "actor", canManage: true, impersonating: false }),
    quotes: async () => rows,
    related: async () => ({}),
    audit: async log => { audits.push(log); },
    reportFailure: error => { throw error; },
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  try {
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    for (const status of ["needs_review", "submitted_new"]) {
      const response = await fetch(`${base}/export?status=${status}`);
      assert.equal(response.status, 200);
      const csv = await response.text();
      assert.match(csv, /conflicted/);
      assert.match(csv, /new-quote/);
      assert.doesNotMatch(csv, /verified-booking-marker|draft-quote|Registro histórico — requiere revisión|Historical record — review required/);
      assert.match(csv, /Nueva/);
      const prepared = audits.filter(a => a.action === "quote.csv_export_prepared").at(-1);
      assert.equal(prepared.details.rowCount, 2);
      assert.equal(prepared.details.statusFilter, "submitted_new");
    }
    assert.equal(JSON.stringify(rows), before);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
