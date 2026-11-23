import test from "node:test";
import assert from "node:assert/strict";
import { serviceBlockerLabel } from "./servicePreparationLabels";
import { serviceExecutionCommand, serviceCommandPermissions } from "./servicePreparation";
import { initialServiceWorkingDetails, serviceWorkingSchemas } from "./serviceWorkingDetails";
import { canAccessServiceRequest } from "./serviceLifecycle";
import { PLATFORM_CAPABILITIES as C } from "./platformAdmin";

test("entry and working review use the existing Operations or CX capability, not quote or finance authority", () => {
  for (const command of ["begin_preparation", "save_details", "review_section"]) {
    assert.deepEqual(serviceCommandPermissions(command), [C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_CX_PREPARE]);
    for (const cap of [C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_CX_PREPARE, "*"])
      assert.equal(canAccessServiceRequest([cap], "POST", `/admin/services/id/commands/${command}`), true);
    for (const cap of ["module:quotes", "action:quotes:manage", "module:payments", C.SERVICE_CX_CLOSE, C.SERVICE_READ])
      assert.equal(canAccessServiceRequest([cap], "POST", `/admin/services/id/commands/${command}`), false);
  }
  assert.equal(canAccessServiceRequest([C.SERVICE_CX_PREPARE], "POST", "/admin/services/id/commands/depart"), false);
});

test("entry needs no approval evidence, and section review cannot accept forged details or reviewer identity", () => {
  const base = { expectedVersion: 0, key: "synthetic-command-key" };
  assert.ok(serviceExecutionCommand.safeParse({ ...base, command: "begin_preparation" }).success);
  assert.ok(serviceExecutionCommand.safeParse({ ...base, command: "save_details", section: "delivery", details: { note: "" } }).success);
  for (const extra of [
    { command: "review_section", section: "contact" },
    { command: "review_section", section: "contact", reviewed: true, actorId: "forged" },
    { command: "review_section", section: "contact", reviewed: true, details: {} },
    { command: "begin_preparation", section: "contact" },
    { command: "save_details", section: "unknown", details: {} },
    { command: "depart", items: {} },
  ]) assert.equal(serviceExecutionCommand.safeParse({ ...base, ...extra }).success, false);
});

test("working records preserve saved inventory quantities and do not fabricate review or payment evidence", () => {
  const service = { quoteId: "synthetic", snapshot: {
    contact: { name: "Saved contact", email: "saved@example.test" },
    addresses: { from: "Saved origin", to: "Saved destination" },
    inventory: [{ itemName: "Box", quantity: 29, category: "boxes" }],
    serviceStart: "2026-10-01T15:00:00-06:00", timezone: "America/Mexico_City",
    commercialTerms: { amount: "1000.00", currency: "MXN" },
  } };
  const before = JSON.stringify(service);
  const result = initialServiceWorkingDetails(service, {});
  assert.equal(result.inventory.items[0].quantity, 29);
  assert.equal(result.contact.name, "Saved contact");
  assert.deepEqual(result.reviews, {});
  assert.equal(result.price.proposedTotal, "1000.00");
  assert.equal(JSON.stringify(service), before);
  assert.equal("paid" in result, false);
});

test("backdated service dates and optional notes are valid; malformed dates, quantities and prices are not", () => {
  assert.ok(serviceWorkingSchemas.price.safeParse({ serviceStart: "2020-01-01T15:00:00-06:00",
    timezone: "America/Mexico_City", proposedTotal: "", currency: "MXN" }).success);
  assert.ok(serviceWorkingSchemas.delivery.safeParse({ note: "" }).success);
  assert.ok(serviceWorkingSchemas.allocation.safeParse({ method: "manual", note: "" }).success);
  assert.equal(serviceWorkingSchemas.price.safeParse({ serviceStart: "2026-12-01T15:00", timezone: "",
    proposedTotal: "NaN", currency: "MXN" }).success, false);
  assert.equal(serviceWorkingSchemas.inventory.safeParse({ items: [{ id: "x", itemName: "Box", category: null, room: null, quantity: -1 }] }).success, false);
});

test("the initial appointment is the confirmed quote appointment, never creation/confirmation time or requested date", () => {
  const result = initialServiceWorkingDetails({ quoteId: "synthetic", createdAt: "2026-11-22T12:00:00Z",
    snapshot: { serviceStart: "2026-12-20T10:00:00Z", timezone: "UTC",
      commercialTerms: { snapshot: { agreedServiceStart: "2026-12-01T15:00:00-06:00", serviceTimezone: "America/Mexico_City" } } } },
    { moveDate: "2026-12-09", commercialConfirmedAt: "2026-11-22T11:00:00Z" });
  assert.equal(result.price.serviceStart, "2026-12-01T15:00:00-06:00");
  assert.equal(result.price.timezone, "America/Mexico_City");
  const unknown = initialServiceWorkingDetails({ snapshot: { commercialTerms: { snapshot: { agreedServiceStart: null } } } },
    { moveDate: "2026-12-09", commercialConfirmedAt: "2026-11-22T11:00:00Z" });
  assert.equal(unknown.price.serviceStart, "");
  assert.match(serviceBlockerLabel("working_inventory_capacity_incomplete", "es"), /antes de autorizar la salida/);
  assert.match(serviceBlockerLabel("working_inventory_does_not_fit", "en"), /updated item does not fit/);
});
