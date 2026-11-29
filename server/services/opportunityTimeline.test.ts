import test from "node:test";
import assert from "node:assert/strict";
import { buildOpportunityTimeline, normalizeTimeline, safeTimelineText, type TimelineSources } from "./opportunityTimeline";

const at = "2026-10-20T10:00:00.000Z";
const quote = { id: "q", createdAt: "2026-10-19T10:00:00Z", createdByAdminId: "creator", quoteOrigin: "assisted" };
const people = [{ id: "creator", fullName: "Original operator" }, { id: "actor", fullName: "Acting employee" },
  { id: "owner", fullName: "New owner" }, { id: "customer", fullName: "Customer" }];
const input = (partial: Partial<TimelineSources> = {}): TimelineSources => ({ activity: [], audit: [], history: [], platform: [], ...partial });
const row = (id: string) => ({ id, quoteId: "q", createdAt: at, actorId: "actor", actorType: "admin" });
test("scheduled closure corrections display the removed USG, actual actor, timestamp and reason without claiming a refund", () => {
  const result = normalizeTimeline(quote, input({ activity: [{
    ...row("scheduled-correction"), actionType: "commercial.scheduled_closure_corrected",
    metadata: { serviceNumber: "USG-000999", reason: "Programada por error", correctionId: "private-archive" },
  }] }), people);
  const event = result.find(e => e.id === "activity:scheduled-correction")!;
  assert.equal(event.title.es, "Corrigió un cierre Programada por error");
  assert.equal(event.actor.name, "Acting employee");
  assert.equal(event.occurredAt, at);
  assert.match(JSON.stringify(event.details), /USG-000999/);
  assert.match(JSON.stringify(event.details), /Programada por error/);
  assert.match(JSON.stringify(event.details), /No es un reembolso/);
  assert.equal(JSON.stringify(event).includes("private-archive"), false);
});

test("preparation completion has an explicit shared-history label and preserves the actual actor", () => {
  const result = normalizeTimeline(quote, input({ activity: [
    { ...row("prepared"), actionType: "service.complete_preparation", metadata: {
      after: { preparationCompletion: { fingerprint: "private-proof" } },
    } },
    { ...row("appointment"), actionType: "service.review_section", metadata: { section: "appointment", reviewed: true } },
  ] }), people);
  assert.equal(result.find(event => event.id === "activity:prepared")?.title.es, "Finalizó la preparación del servicio");
  assert.equal(result.find(event => event.id === "activity:prepared")?.actor.name, "Acting employee");
  assert.ok(result.find(event => event.id === "activity:appointment")?.details.some(detail => detail.es === "Fecha y hora"));
  assert.equal(JSON.stringify(result).includes("private-proof"), false);
});

test("shared service history reads original events once, keeps quote scope, and never exposes working payloads", async () => {
  const result = await buildOpportunityTimeline(quote, {
    activity: async () => [], history: async () => [], audit: async () => [], platform: async () => [],
    service: async () => [
      { ...row("service-one"), actionType: "service.save_details", metadata: { section: "contact",
        before: { email: "private@example.test" }, after: { phone: "private-phone" } } },
      { ...row("another-quote"), quoteId: "other", actionType: "service.begin_preparation" },
    ],
    actors: async () => people,
  });
  const services = result.events.filter(event => event.id.startsWith("activity:service:"));
  assert.equal(services.length, 1);
  assert.equal(services[0].title.en, "Updated service preparation");
  assert.equal(services[0].category, "operational");
  assert.equal(services[0].actor.name, "Acting employee");
  assert.equal(JSON.stringify(result).includes("private@example.test"), false);
  assert.equal(JSON.stringify(result).includes("private-phone"), false);
  const missing = await buildOpportunityTimeline(quote, { activity: async () => [row("quote-event")], history: async () => [],
    audit: async () => [], platform: async () => [], service: async () => { throw new Error("not installed"); }, actors: async () => people });
  assert.equal(missing.sources.service, "unavailable");
  assert.ok(missing.events.some(event => event.id === "activity:quote-event"));
});

test("manual entries sort by occurrence, preserve audit time and author snapshots, and never invent stage or sends", () => {
  const recorded = { ...row("manual"), actorId: "retired-actor", actorName: "Original recorder", actionType: "quote.manual_activity",
    metadata: { type: "change_request", operation: "record", classification: "commercial", notes: "Customer requested a new scope.", occurredAt: "2026-10-01T09:00:00Z" } };
  const correction = { ...row("correction"), actionType: "quote.manual_activity", metadata: { ...recorded.metadata,
    operation: "correct", targetId: "manual", reason: "The original scope description was incomplete." } };
  const result = normalizeTimeline(quote, input({ activity: [recorded, correction] }), people);
  const original = result.find(event => event.id === "activity:manual")!;
  assert.equal(original.occurredAt, "2026-10-01T09:00:00.000Z");
  assert.equal(original.actor.name, "Original recorder");
  assert.equal(original.actor.availability, "recorded");
  assert.ok(original.details.some(detail => detail.en.includes(`Recorded: ${at}`)));
  assert.ok(original.details.some(detail => detail.en.includes("SUPERSEDED")));
  assert.ok(original.details.some(detail => detail.en.includes("does not change stage")));
  assert.ok(original.details.some(detail => detail.en.includes("does not prove platform sending")));
  assert.equal(result.filter(event => event.category === "commercial").length, 0);
});

test("actors, immutable creation and owners are separate; no present-day role guessing", () => {
  const events = normalizeTimeline(quote, input({
    activity: [
      { ...row("edit"), actionType: "data_update", metadata: { ownerId: "owner" } },
      { ...row("client"), actorId: "customer", actorType: "client", actionType: "quote.viewed" },
      { ...row("partner"), actorId: "customer", actorType: "mover", actionType: "bid_received" },
      { ...row("automated"), actorId: null, actorType: "system", actionType: "quote.delivered" },
      { ...row("deleted"), actorId: "gone", actorName: "Stale name", actionType: "note_added" },
      { ...row("missing"), actorId: null, actorType: null, actionType: "data_update" },
      { ...row("placeholder"), actorId: null, actorName: "Admin", actionType: "data_update" },
    ],
    audit: [{ ...row("unattributed-write"), actorId: null, actorType: "system", eventType: "quotes.update" }],
  }), people);
  assert.equal(events.find(e => e.id === "creation:q")?.actor.name, "Original operator");
  assert.match(events.find(e => e.id === "creation:q")!.title.en, /on behalf/);
  assert.equal(events.find(e => e.id === "activity:edit")?.actor.name, "Acting employee");
  assert.equal(events.find(e => e.id === "activity:client")?.actor.kind, "customer");
  assert.equal(events.find(e => e.id === "activity:partner")?.actor.kind, "partner");
  assert.equal(events.find(e => e.id === "activity:automated")?.actor.kind, "system");
  assert.deepEqual(events.find(e => e.id === "activity:deleted")?.actor, { kind: "staff", name: null, availability: "unavailable" });
  assert.equal(events.find(e => e.id === "activity:missing")?.actor.availability, "unknown");
  assert.equal(events.find(e => e.id === "activity:placeholder")?.actor.availability, "unknown");
  assert.equal(events.find(e => e.id === "audit:unattributed-write")?.actor.kind, "unknown");
  const historical = normalizeTimeline({ id: "old", createdAt: at }, input(), people)[0];
  assert.equal(historical.actor.availability, "unknown");
});

test("commercial transitions combine exact companion identities regardless of audit order and preserve separate actions", () => {
  const data = input({
    history: [{ ...row("h"), fromStatus: "submitted_new", toStatus: "under_review", note: "Validated inventory" }],
    activity: [
      { ...row("attempt"), actionType: "quote.final_offer_send_attempt" },
      { ...row("note-1"), actionType: "note_added", description: "First independent call" },
      { ...row("note-2"), actionType: "note_added", description: "Second independent call" },
    ],
    audit: [
      { ...row("change"), actorType: "user", eventType: "quotes.update", changes: { commercial_stage: { before: "submitted_new", after: "under_review" } } },
      { ...row("mirror"), actorType: "user", eventType: "quote_status_history.insert", entityId: "h" },
      { ...row("attempt-mirror"), actorType: "user", eventType: "quote_activity_log.insert", entityId: "attempt" },
    ],
  });
  const events = normalizeTimeline(quote, data, people);
  const stage = events.find(e => e.category === "commercial")!;
  assert.equal(stage.actor.kind, "staff");
  assert.ok(stage.details.some(d => d.en === "New → In review" && d.es === "Nueva → En revisión"));
  assert.ok(stage.details.some(d => d.en.includes("Validated inventory")));
  assert.deepEqual(stage.sources.sort(), ["audit:change", "audit:mirror", "history:h"]);
  assert.equal(events.filter(e => e.id.includes("note-")).length, 2);
  assert.equal(events.filter(e => e.id === "activity:attempt").length, 1);
  assert.equal(events.some(e => e.id === "audit:attempt-mirror"), false);
  assert.deepEqual(events, normalizeTimeline(quote, { ...data, audit: [...data.audit].reverse() }, people));
});

test("legacy and operational status do not become commercial confirmations", () => {
  const events = normalizeTimeline(quote, input({
    history: [{ ...row("legacy"), fromStatus: "selection", toStatus: "confirmed" }],
    activity: [{ ...row("dispatch"), actionType: "dispatch.assignment_proposed" }],
  }), people);
  assert.equal(events.find(e => e.id === "history:legacy")?.category, "legacy");
  assert.match(events.find(e => e.id === "history:legacy")!.details[0].en, /legacy/);
  assert.equal(events.find(e => e.id === "activity:dispatch")?.category, "operational");
});

test("attempt, provider acceptance, viewing, delivery and reading remain separate evidence", () => {
  const keys = ["quote.final_offer_send_attempt", "quote.offer_sent", "quote.viewed", "quote.delivered", "quote.read"];
  const events = normalizeTimeline(quote, input({ activity: keys.map((actionType, n) => ({ ...row(String(n)), actionType })) }), people);
  assert.equal(events.length, keys.length + 1);
  assert.match(events.find(e => e.id === "activity:0")!.details[0].en, /not confirmed/);
  assert.match(events.find(e => e.id === "activity:1")!.details[0].en, /does not establish delivery or reading/);
  assert.equal(new Set(events.map(e => e.title.en)).size, events.length);
  const reconciled = normalizeTimeline(quote, input({ activity: [
    { ...row("reconcile"), actionType: "quote.offer_sent", metadata: { acceptanceSource: "reconciliation" } },
  ] }), people).find(e => e.id === "activity:reconcile")!;
  assert.equal(reconciled.title.en, "Verified provider acceptance of an earlier send");
});

test("unknown actions remain visible and sensitive metadata never appears; important fields have readable names", () => {
  const events = normalizeTimeline(quote, input({ activity: [
    { ...row("unknown"), actionType: "secret-provider-token", description: "Bearer private", metadata: { secret: "DO_NOT_SHOW", link: "https://pay.test?token=private" } },
    { ...row("edit"), actionType: "quote.review_workspace_updated", metadata: { changes: ["intake.fromAddress", "inventory.item-1", "inventory.item-2", "adminNotes"], before: { password: "DO_NOT_SHOW" }, after: { contactEmail: "private@example.test" }, reason: "Updated agreed scope" } },
    { ...row("unsafe-note"), actionType: "note_added", description: "https://pay.test?token=private" },
  ] }), people);
  const serialized = JSON.stringify(events);
  for (const forbidden of ["DO_NOT_SHOW", "Bearer", "private@example.test", "https://", "secret-provider-token"]) assert.ok(!serialized.includes(forbidden));
  assert.match(events.find(e => e.id === "activity:unknown")!.title.en, /Another opportunity activity/);
  const details = events.find(e => e.id === "activity:edit")!.details;
  assert.ok(details.some(d => d.en === "Origin: updated"));
  assert.equal(details.filter(d => d.en === "Inventory: updated").length, 1);
  assert.equal(safeTimelineText('{"token":"private"}'), null);
  assert.equal(safeTimelineText("Customer postponed until Friday"), "Customer postponed until Friday");
});

test("ownership audit and newly attributed action combine, with old/new owner display not actor substitution", () => {
  const data = input({
    activity: [{ ...row("assignment"), actionType: "follow_up_assigned", metadata: { previousOwnerId: "creator", followUpOwnerId: "owner", reason: "Team handoff" } }],
    audit: [
      { ...row("update"), actorType: "user", eventType: "quotes.update", changes: { follow_up_owner_id: { before: "creator", after: "owner" } } },
      { ...row("mirror"), eventType: "quote_activity_log.insert", entityId: "assignment" },
    ],
  });
  const events = normalizeTimeline(quote, data, people);
  const assigned = events.find(e => e.id === "audit:update")!;
  assert.equal(assigned.actor.name, "Acting employee");
  assert.ok(assigned.details.some(d => d.en === "Follow-up owner: Original operator → New owner"));
  assert.equal(events.length, 2);
});

test("source failures are explicit, actors resolve once in a batch, foreign quote evidence is excluded", async () => {
  let calls = 0;
  const result = await buildOpportunityTimeline(quote, {
    activity: async () => [{ ...row("note"), actionType: "note_added" }, { ...row("foreign"), quoteId: "other", actionType: "note_added" }],
    history: async () => { throw new Error("secret database failure"); },
    audit: async () => [{ ...row("owner"), eventType: "quotes.update", changes: { follow_up_owner_id: { before: "creator", after: "owner" } } }],
    platform: async () => [],
    actors: async ids => { calls++; assert.deepEqual([...ids].sort(), ["actor", "creator", "owner"]); return people; },
  });
  assert.equal(calls, 1);
  assert.equal(result.sources.history, "unavailable");
  assert.equal(result.sources.activity, "ok");
  assert.ok(!JSON.stringify(result).includes("secret database failure"));
  assert.ok(!result.events.some(e => e.id.includes("foreign")));
  const failed = await buildOpportunityTimeline(quote, {
    activity: async () => [{ ...row("note"), actionType: "note_added" }], history: async () => [], audit: async () => [], platform: async () => [],
    actors: async () => { throw new Error("lookup failed"); },
  });
  assert.equal(failed.sources.actors, "unavailable");
  assert.equal(failed.events.find(e => e.id === "activity:note")?.actor.availability, "unavailable");
});
