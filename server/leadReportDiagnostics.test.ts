import test from "node:test";
import assert from "node:assert/strict";
import { createLeadReportDiagnostics, leadReportDependencyReason } from "./leadReportDiagnostics";
import { installPrivateConsole, logEvent } from "./privateLogging";

test("report diagnostics retain original nested classification, authored stage and opaque reference without private payloads", async () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  const reference = "12345678-1234-4234-8234-123456789abc";
  const original = Object.assign(new Error("private customer SQL and credential"), {
    code: "42P01", table: "untrusted_table", query: "secret SQL", parameters: ["private email"],
  });
  const wrapped = new Error("private wrapper", { cause: new Error("wrapper", { cause: original }) });
  try {
    const diagnostics = createLeadReportDiagnostics(reference);
    await assert.rejects(diagnostics.read("lead-report-receipts", async () => { throw wrapped; }));
    assert.equal(diagnostics.sectionFailed("lead-report-finance", { code: "25P02" }), "schema_or_access_required");
    assert.equal(lines.length, 1, "rollback errors do not overwrite the original query");
    const entry = JSON.parse(lines[0]);
    assert.equal(entry.code, "42P01");
    assert.equal(entry.stage, "lead-report-receipts");
    assert.equal(entry.supportReference, reference);
    assert.match(entry.databaseTargetReference, /^[0-9a-f-]{36}$/);
    assert.deepEqual(entry.reportDependencies, ["quote_payment_receipts"]);
    diagnostics.transactionFailed({ code: "08006" });
    assert.equal(JSON.parse(lines[1]).stage, "lead-report-transaction", "later transaction failure is independently diagnosed");
    logEvent("lead_report.failed", { stage: "private stage", reportDependencies: ["private customer", "quotes"],
      supportReference: "caller-controlled private data", error: { code: "private code", message: "secret" } });
    assert.deepEqual(JSON.parse(lines[2]).reportDependencies, ["quotes"]);
    assert.equal(JSON.parse(lines[2]).stage, undefined);
    assert.equal(JSON.parse(lines[2]).supportReference, undefined);
    assert.equal(/private|secret|untrusted_table|parameters|query/.test(lines.join("\n")), false);
    assert.equal(leadReportDependencyReason({ cause: { code: "42703" } }), "schema_or_access_required");
    assert.equal(leadReportDependencyReason({ cause: { code: "42501" } }), "schema_or_access_required");
    assert.equal(leadReportDependencyReason({ code: "57014" }), "dependency_unavailable");
  } finally { restore(); }
});
