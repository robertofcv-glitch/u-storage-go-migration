import test from "node:test";
import assert from "node:assert/strict";
import { projectSalesAttribution } from "./quoteSalesAttribution";

test("submission credit is distinct, event-time staff or immutable assisted creator, never owner or customer", () => {
  const records = [
    { id: "assisted", quoteOrigin: "assisted", createdByAdminId: "original", followUpOwnerId: "replacement" },
    { id: "staff", followUpOwnerId: "replacement" }, { id: "customer", userId: "original" },
    { id: "unknown", followUpOwnerId: "original" }, { id: "generic" },
    { id: "cancelled", quoteOrigin: "assisted", createdByAdminId: "original", commercialStage: "cancelled", commercialConfirmedAt: new Date() },
    { id: "draft", isPartial: true, quoteOrigin: "assisted", createdByAdminId: "original" },
    { id: "stale-partial", isPartial: true, commercialStage: "submitted_new", quoteOrigin: "assisted", createdByAdminId: "original" },
    { id: "staff", followUpOwnerId: "replacement" },
    { id: "audit", createdByAdminId: "original" }, { id: "system-default" },
  ];
  const event = (id: string, actorId: string | null, actorType: string | null, time = "2026-10-01") =>
    ({ id: `${id}-${time}`, quoteId: id, actorId, actorType, actionType: "quote_submitted", createdAt: time });
  const events = [event("staff", "original", "admin"), event("staff", "replacement", "admin", "2026-10-02"),
    event("assisted", "replacement", "admin"), event("customer", "original", "client"),
    event("generic", "original", "user"), event("system-default", null, "system")];
  const audit = { id: "audit-event", quoteId: "audit", actorId: "original", actorType: "user", eventType: "quotes.insert",
    createdAt: "2026-10-01", changes: { commercial_stage: { after: "submitted_new" } } };
  assert.deepEqual(projectSalesAttribution(records, events, "original", [audit]), {
    mine: ["assisted", "staff", "cancelled", "stale-partial", "audit"], unknown: ["unknown", "generic", "system-default"], scope: "all_available_history",
  });
  assert.deepEqual(projectSalesAttribution(records, events, "replacement", [audit]).mine, []);
});

test("an unknown first submission is never overwritten by a later staff event", () => {
  const events = [
    { id: "first", quoteId: "x", actorId: null, actorType: null, actionType: "quote_submitted", createdAt: "2026-10-01" },
    { id: "later", quoteId: "x", actorId: "staff", actorType: "admin", actionType: "quote_submitted", createdAt: "2026-10-02" },
  ];
  assert.deepEqual(projectSalesAttribution([{ id: "x" }], events, "staff"), {
    mine: [], unknown: ["x"], scope: "all_available_history",
  });
});
