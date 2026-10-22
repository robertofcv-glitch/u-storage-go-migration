import test from "node:test";
import assert from "node:assert/strict";
import { recordDatabaseView } from "./adminDatabaseAudit";

test("database views retain their audit when writes are permitted", async () => {
  let calls = 0;
  await recordDatabaseView(async () => { calls++; });
  assert.equal(calls, 1);
});

test("read-only audit rejection does not block viewing records or retry a write", async () => {
  let calls = 0;
  await recordDatabaseView(async () => {
    calls++;
    throw Object.assign(new Error("Synthetic query wrapper"), {
      cause: Object.assign(new Error("Synthetic read-only rejection"), { code: "25006" }),
    });
  });
  assert.equal(calls, 1);
});

test("other audit failures are not silently hidden", async () => {
  const failure = Object.assign(new Error("Synthetic connection failure"), { code: "08006" });
  await assert.rejects(recordDatabaseView(async () => { throw failure; }), failure);
});
