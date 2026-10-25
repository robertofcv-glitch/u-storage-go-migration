import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";
import { migrationFilesInOrder } from "./migration-order";

test("supported migration manifest installs execution prerequisites before commercial outcome guards", async () => {
  const files = await migrationFilesInOrder(resolve("migrations"));
  const execution = files.indexOf("0062_service_execution.sql");
  const outcomes = files.indexOf("0063_commercial_outcomes.sql");
  assert.ok(execution >= 0 && outcomes > execution);
  assert.equal(files.includes("0060_commercial_outcomes.sql"), false);
  assert.deepEqual(files, [...files].sort());
});
