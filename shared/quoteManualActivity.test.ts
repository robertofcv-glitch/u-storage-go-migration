import test from "node:test";
import assert from "node:assert/strict";
import { manualActivityCommand, manualActivityInput, manualActivityStates, manualActivityTypes } from "./quoteManualActivity";

const activity = { type: "call", classification: "commercial", channel: "phone", outcome: "contacted",
  notes: "Customer requested a callback tomorrow.", occurredAt: "2025-01-01T10:00:00Z" };
test("manual activity types validate relevant fields without inventing contact evidence", () => {
  for (const type of manualActivityTypes) {
    const contact = !["change_request", "service_update", "other"].includes(type);
    const input = { ...activity, type, ...(contact ? { outcome: type === "unanswered_call" ? "no_answer" : "contacted" } : { channel: undefined, outcome: undefined }) };
    assert.ok(manualActivityInput.safeParse(input).success, type);
  }
  for (const fields of [{ notes: "tiny" }, { channel: undefined }, { outcome: undefined }, { channel: "email" },
    { occurredAt: new Date(Date.now() + 3_600_000).toISOString() }]) {
    assert.equal(manualActivityInput.safeParse({ ...activity, ...fields }).success, false);
  }
  assert.ok(manualActivityInput.parse({ ...activity, classification: "customer_service" }));
});
test("correction and void commands require reasons and preserve append-only states", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  assert.ok(manualActivityCommand.parse({ key: "record-unique", operation: "record", activity }));
  assert.equal(manualActivityCommand.safeParse({ key: "record-unique", operation: "correct", targetId: id, activity }).success, false);
  assert.equal(manualActivityCommand.safeParse({ key: "record-unique", operation: "void", targetId: id, reason: "Mistaken entry", activity }).success, false);
  const rows = [
    { id, metadata: { ...activity, operation: "record" } },
    { id: "corrected", metadata: { ...activity, operation: "correct", targetId: id, reason: "Correcting occurrence" } },
    { id: "void-receipt", metadata: { operation: "void", targetId: "corrected", reason: "Wrong activity" } },
  ];
  const projected = manualActivityStates(rows);
  assert.deepEqual(projected.map(row => row.state), ["superseded", "voided", "active"]);
  assert.equal(projected[0].metadata.notes, activity.notes);
  assert.equal(rows[0].metadata.operation, "record");
});
