import test from "node:test";
import assert from "node:assert/strict";
import { installPrivateConsole, logEvent } from "./privateLogging";
import { quoteReadStage } from "./quoteReadDiagnostics";
import { pool } from "./db";
import { databaseTargetReference } from "./db";
import { paymentSetupFailure } from "./services/quotePaymentReadiness";
import { sentSectionFailure } from "./quoteFeatureReadFailure";

test("quote diagnostics reject arbitrary identifiers and preserve unexpected errors", async () => {
  const logs: string[] = [];
  const restore = installPrivateConsole(line => logs.push(line));
  try {
    logEvent("quote.read_failed", {
      stage: "quote-base",
      missingIdentifiers: ["quotes.commercial_stage", "customer@example.test", "SELECT secret", "unknown.private"],
      error: { code: "42703", message: "private customer SQL", query: "private SQL" },
    }, "error");
    assert.deepEqual(JSON.parse(logs[0]).missingIdentifiers, ["quotes.commercial_stage"]);
    const error = new Error("private unexpected failure");
    await assert.rejects(quoteReadStage("quote-evidence", async () => { throw error; }), actual => actual === error);
    logEvent("quote.read_failed", { stage: "customer@example.test", missingIdentifiers: ["private"] });
    assert.equal(JSON.parse(logs.at(-1)!).stage, undefined);
    assert.ok(!logs.join("\n").includes("private"));
    assert.ok(!logs.join("\n").includes("customer@example.test"));
    const readFailure = sentSectionFailure({ code: "42P01", query: "private SQL" }, "quote-adjustments");
    assert.equal(readFailure.status, "unavailable");
    assert.throws(() => paymentSetupFailure("settlement"), (error: any) => {
      const readLog = JSON.parse(logs.at(-2)!);
      const commandLog = JSON.parse(logs.at(-1)!);
      assert.equal(readLog.databaseTargetReference, databaseTargetReference);
      assert.equal(commandLog.databaseTargetReference, readLog.databaseTargetReference);
      assert.equal(commandLog.stage, "quote-payment-setup");
      assert.equal(commandLog.supportReference, error.details.supportReference);
      assert.notEqual(commandLog.supportReference, readLog.supportReference);
      return error.status === 503;
    });
    assert.ok(!logs.join("\n").includes("private SQL"));
  } finally {
    restore();
    await pool.end();
  }
});
