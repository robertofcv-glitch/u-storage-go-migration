import test from "node:test";
import assert from "node:assert/strict";
import { sameResourceFailure } from "./resourceErrors";

test("personnel coalesces only the same explicit schema cause", () => {
  const first = { status: 503, code: "DISPATCH_SCHEMA_UNAVAILABLE", problemKey: "a".repeat(24), supportReference: "first" };
  assert.equal(sameResourceFailure(first, { ...first, supportReference: "second" }), true);
  for (const other of [undefined, {}, { ...first, problemKey: undefined }, { ...first, problemKey: "b".repeat(24) },
    { ...first, status: 403 }, { ...first, code: "PARTNER_TEAM_SCHEMA_UNAVAILABLE" }])
    assert.equal(sameResourceFailure(first, other), false);
});
