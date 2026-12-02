import test from "node:test";
import assert from "node:assert/strict";
import { projectSalesAttribution } from "./quoteSalesAttribution";

test("closing an unsubmitted Started opportunity never creates staff submission credit", () => {
  const records = [{ id: "started-loss", isPartial: true, commercialStage: "lost",
    quoteOrigin: "assisted", createdByAdminId: "original" }];
  assert.deepEqual(projectSalesAttribution(records, [], "original"), {
    mine: [], unknown: [], scope: "all_available_history",
  });
  const genuineSubmission = { id: "submission", quoteId: "started-loss", actorId: "original",
    actorType: "admin", actionType: "quote_submitted", createdAt: "2026-12-01T10:00:00Z" };
  assert.deepEqual(projectSalesAttribution(records, [genuineSubmission], "original").mine, ["started-loss"],
    "real earlier submission evidence is retained for historical stale partial flags");
});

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

test("exact-revision event-time staff evidence resolves its generic audit without claiming unrelated history", () => {
  const audit = { id: "audit", quoteId: "phone", revision: 3, actorId: "operator", actorType: "user",
    eventType: "quotes.update", createdAt: "2026-10-01T10:00:00Z", changes: { commercial_stage: { after: "submitted_new" } } };
  const event = { id: "event", quoteId: "phone", actorId: "operator", actorType: "admin", actionType: "quote_submitted",
    createdAt: "2026-10-01T10:00:01Z", metadata: { submissionRevision: 3 } };
  assert.deepEqual(projectSalesAttribution([{ id: "phone" }], [event], "operator", [audit]).mine, ["phone"]);
  assert.deepEqual(projectSalesAttribution([{ id: "phone" }], [{ ...event, metadata: { submissionRevision: 4 } }], "operator", [audit]).unknown, ["phone"]);
});

test("historical initialization never credits its reviewer/creator, while genuine submission revisions retain credit", () => {
  const records = [{ id: "historical", quoteOrigin: "manual_admin", createdByAdminId: "reviewer" },
    { id: "genuine", quoteOrigin: "manual_admin", createdByAdminId: "reviewer" }];
  const audit = (quoteId: string, revision: number) => ({ id: `${quoteId}-${revision}`, quoteId, revision,
    actorId: "reviewer", actorType: "user", eventType: "quotes.update", createdAt: "2026-10-01",
    changes: { commercial_stage: { before: null, after: "submitted_new" } } });
  const initialization = { id: "initialization", quoteId: "historical", actorId: "reviewer", actorType: "admin",
    actionType: "commercial.classification_initialized", createdAt: "2026-10-01", metadata: { initializedVersion: 1 } };
  const audits = [audit("historical", 1), audit("genuine", 1)];
  assert.deepEqual(projectSalesAttribution(records, [initialization], "reviewer", audits), {
    mine: ["genuine"], unknown: ["historical"], scope: "all_available_history",
  }, "the marker is quote-specific even when both audit revisions have the same number");
  assert.deepEqual(projectSalesAttribution(records, [initialization], "reviewer", [...audits, audit("historical", 3)]).mine,
    ["historical", "genuine"], "a different genuine submission revision must not be excluded");
});
