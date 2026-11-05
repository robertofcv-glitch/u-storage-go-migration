import test from "node:test";
import assert from "node:assert/strict";
import { assistedWriteStage, assistedWriteFailureStage } from "./services/assistedWriteDiagnostics";
import { logEvent, installPrivateConsole } from "./privateLogging";

test("assisted write diagnostics retain the original error and emit only authored stages", async () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  const error = Object.assign(new Error("SELECT private@example.test token secret"), { code: "P0001" });
  try {
    await assert.rejects(assistedWriteStage("assisted-start-audit", () =>
      assistedWriteStage("assisted-quote-insert", async () => { throw error; })), caught => caught === error);
    assert.equal(assistedWriteFailureStage(error), "assisted-quote-insert");
    logEvent("quote.persistence_failed", { error, stage: "assisted-start", writeStage: assistedWriteFailureStage(error) });
    logEvent("quote.persistence_failed", { writeStage: "private@example.test" });
    logEvent("http.error", { writeStage: "assisted-quote-insert" });
    const records = lines.map(line => JSON.parse(line));
    assert.equal(records[0].writeStage, "assisted-quote-insert");
    assert.equal(records[0].code, "P0001");
    assert.equal(records[1].writeStage, undefined);
    assert.equal(records[2].writeStage, undefined);
    assert.doesNotMatch(lines.join("\n"), /SELECT|private@example|token|secret/);
    assert.equal(assistedWriteFailureStage({ writeStage: "assisted-quote-insert" }), undefined);
  } finally { restore(); }
});
