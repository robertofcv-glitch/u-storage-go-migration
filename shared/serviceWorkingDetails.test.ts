import test from "node:test";
import assert from "node:assert/strict";
import { serviceBlockerLabel } from "./servicePreparationLabels";
import { serviceExecutionCommand, serviceCommandPermissions } from "./servicePreparation";
import { effectiveServiceAppointment, serviceAppointmentLabel, initialServiceWorkingDetails, normalizeServiceWorkingDetails, serviceWorkingSchemas } from "./serviceWorkingDetails";
import { canAccessServiceRequest } from "./serviceLifecycle";
import { PLATFORM_CAPABILITIES as C } from "./platformAdmin";

test("current appointment follows explicit working authority, including earlier dates and zone changes, without changing originals", () => {
  const service = { updatedAt: "2099-01-01T00:00:00Z", quote: { serviceStart: "2098-01-01T00:00:00Z" },
    snapshot: { serviceStart: "2042-10-01T21:00:00Z", timezone: "America/Mexico_City",
      commercialTerms: { snapshot: { agreedServiceStart: "2042-09-01T21:00:00Z", serviceTimezone: "America/Mexico_City" } } } };
  const original = JSON.stringify(service);
  assert.equal(effectiveServiceAppointment(service).source, "accepted_offer");
  const stored = { appointment: { serviceStart: "2020-01-01T06:30:00Z", timezone: "America/Tijuana", city: "Tijuana", cityId: "tj" },
    price: { serviceStart: "2090-01-01T06:30:00Z", timezone: "UTC", proposedTotal: "", currency: "MXN" } };
  const current = effectiveServiceAppointment(service, stored);
  assert.equal(current.source, "working_appointment");
  assert.equal(current.serviceStart, stored.appointment.serviceStart);
  assert.equal(current.timezone, "America/Tijuana");
  assert.equal(current.valid, true);
  assert.match(serviceAppointmentLabel({ ...service, currentAppointment: current }, "en"), /Dec 31, 2019.*22:30.*America\/Tijuana/);
  assert.equal(effectiveServiceAppointment(service, { price: stored.price }).source, "working_price");
  assert.equal(effectiveServiceAppointment(service, { price: stored.price }).serviceStart, stored.price.serviceStart);
  const invalid = effectiveServiceAppointment(service, { appointment: { ...stored.appointment, serviceStart: "" } });
  assert.equal(invalid.valid, false, "an explicit clear must not fall back to frozen evidence");
  assert.equal(invalid.serviceStart, "");
  const unavailable = effectiveServiceAppointment(service, null, false);
  assert.equal(unavailable.available, false);
  assert.equal(unavailable.source, "unavailable");
  assert.equal(unavailable.serviceStart, "");
  assert.equal(JSON.stringify(service), original);
});

test("new appointment edits require explicit instants and zones while historical missing values remain unknown", () => {
  const base = { serviceStart: "2020-01-01T06:30:00Z", timezone: "America/Tijuana", city: "", cityId: "" };
  for (const serviceStart of ["", "2020-01-01", "2020-01-01T06:30", "not-a-date"])
    assert.equal(serviceWorkingSchemas.appointment.safeParse({ ...base, serviceStart }).success, false);
  for (const timezone of ["", "Not/AZone"])
    assert.equal(serviceWorkingSchemas.appointment.safeParse({ ...base, timezone }).success, false);
  assert.equal(serviceWorkingSchemas.appointment.safeParse(base).success, true);
  const unknown = effectiveServiceAppointment({ snapshot: {}, updatedAt: "2026-12-01T00:00:00Z" });
  assert.equal(unknown.valid, false);
  assert.equal(unknown.timezone, "");
  assert.equal(unknown.serviceStart, "");
});

test("entry and working review use the existing Operations or CX capability, not quote or finance authority", () => {
  for (const command of ["begin_preparation", "save_details", "review_section", "complete_preparation"]) {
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

test("service scheduling carries the accepted city and appointment without inventing missing city context", () => {
  const appointment = initialServiceWorkingDetails({ snapshot: { commercialTerms: { snapshot: {
    agreedServiceStart: "2026-10-01T21:00:00Z", serviceTimezone: "America/Monterrey",
    appointmentContext: { pickup: { cityId: "synthetic-monterrey", city: "Monterrey", timezone: "America/Monterrey" } },
  } } } }, {}).appointment;
  assert.deepEqual(appointment, { serviceStart: "2026-10-01T21:00:00Z", timezone: "America/Monterrey",
    city: "Monterrey", cityId: "synthetic-monterrey" });
  const missing = initialServiceWorkingDetails({ snapshot: {} }, { moveDate: "2026-12-01" }).appointment;
  assert.deepEqual(missing, { serviceStart: "", timezone: "", city: "", cityId: "" });
  assert.equal(serviceWorkingSchemas.appointment.safeParse({ ...missing, serviceStart: "2020-01-01T12:30:00-06:00" }).success, false);
  assert.ok(serviceWorkingSchemas.appointment.safeParse({ ...missing, timezone: "America/Mexico_City", serviceStart: "2020-01-01T12:30:00-06:00" }).success);
  assert.equal(serviceWorkingSchemas.appointment.safeParse({ ...missing, serviceStart: "2026-12-01T12:30" }).success, false);
  assert.ok(serviceWorkingSchemas.price.safeParse({ proposedTotal: "1500.00", currency: "MXN" }).success,
    "financial edits do not require re-entering the appointment");
});

test("legacy combined reviews and edited dates survive section separation without mutating the saved record", () => {
  const original = { snapshot: { serviceStart: "2026-10-01T21:00:00Z", timezone: "America/Mexico_City" } };
  const legacy = { price: { serviceStart: "2026-09-01T18:30:00Z", timezone: "America/Mexico_City",
    proposedTotal: "1500.00", currency: "MXN" },
    reviews: { price: { actorId: "synthetic-reviewer", at: "2026-09-01T17:00:00Z", activeRole: "fixture-cx" } } };
  const before = JSON.stringify(legacy);
  const normalized = normalizeServiceWorkingDetails(original, {}, legacy);
  assert.equal(normalized.appointment.serviceStart, legacy.price.serviceStart);
  assert.equal(normalized.price.proposedTotal, "1500.00");
  assert.deepEqual(normalized.reviews.appointment, legacy.reviews.price);
  assert.equal(JSON.stringify(legacy), before);
  const split = normalizeServiceWorkingDetails(original, {}, { ...normalized,
    appointment: { ...normalized.appointment, serviceStart: "2026-09-02T18:30:00Z" }, reviews: { price: legacy.reviews.price } });
  assert.equal(split.price.serviceStart, split.appointment.serviceStart, "legacy aliases cannot override the separate appointment");
  assert.equal(split.reviews.appointment, undefined, "a changed appointment never resurrects a legacy price confirmation");
});

test("service route retains frozen Google and branch identities instead of later quote edits", () => {
  const service = { snapshot: { addresses: { from: "Original origin", to: "Official branch address" },
    endpointIdentities: { fromPlaceId: "original-google", fromBranchId: null, toPlaceId: "branch-google", toBranchId: "official-branch" } } };
  const laterQuote = { fromAddress: "Later origin", fromPlaceId: "later-google", fromBranchId: "later-branch",
    toAddress: "Later destination", toPlaceId: "later-to-google", toBranchId: "later-to-branch" };
  const route = initialServiceWorkingDetails(service, laterQuote).route;
  assert.equal(route.fromAddress, "Original origin");
  assert.equal(route.fromPlaceId, "original-google");
  assert.equal(route.fromBranchId, "");
  assert.equal(route.toBranchId, "official-branch");
  assert.equal(route.toPlaceId, "branch-google");
  assert.equal(route.toAddress, "Official branch address");
  const accepted = initialServiceWorkingDetails({ snapshot: { ...service.snapshot,
    commercialTerms: { snapshot: { quote: { fromAddress: "Accepted origin", fromPlaceId: null, fromBranchId: null } } } } }, laterQuote).route;
  assert.equal(accepted.fromAddress, "Accepted origin");
  assert.equal(accepted.fromPlaceId, "");
  assert.equal(accepted.fromBranchId, "");
  const unknown = initialServiceWorkingDetails({ snapshot: { addresses: { from: "Historical origin" } } }, laterQuote).route;
  assert.equal(unknown.fromPlaceId, "", "never attach current quote identities to a different saved service address");
});

const legacyBranch = (id: string) => ({ id, brand: "U-Storage", name: `Sucursal ${id}`,
  address: `Official address ${id}`, googlePlaceId: `google-${id}` });

test("frozen legacy move-in, move-out and transfer branches retain their endpoint association", () => {
  const a = legacyBranch("a"), b = legacyBranch("b");
  for (const source of ["offer", "handoff", "context"] as const) {
    for (const direction of ["into_storage", "out_of_storage", "transfer"] as const) {
      const storage = { serviceMode: "branch_connected", storageMoveType: direction,
        storageBranchSnapshot: direction === "transfer" ? { transfer: { origin: a, destination: b } } : a };
      const frozen = source === "offer" ? { commercialTerms: { snapshot: { quote: storage } } }
        : source === "context" ? { moveContext: { serviceMode: "branch_connected",
          originBranch: direction !== "into_storage" ? a : null,
          destinationBranch: direction !== "out_of_storage" ? (direction === "transfer" ? b : a) : null } }
        : { serviceMode: storage.serviceMode, storage };
      const service = { snapshot: { ...frozen, addresses: { from: "Saved origin", to: "Saved destination" } } };
      const before = JSON.stringify(service);
      const route = initialServiceWorkingDetails(service, { ...storage, storageBranchSnapshot: legacyBranch("later") }).route;
      assert.equal(route.fromBranchId, direction === "into_storage" ? "" : "a", `${source}/${direction}/from`);
      assert.equal(route.toBranchId, direction === "out_of_storage" ? "" : direction === "transfer" ? "b" : "a");
      assert.equal(route.fromPlaceId, direction === "into_storage" ? "" : "google-a");
      assert.equal(route.toPlaceId, direction === "out_of_storage" ? "" : direction === "transfer" ? "google-b" : "google-a");
      assert.equal(JSON.stringify(service), before);
    }
  }
});

test("explicit accepted clears and unknown legacy identity never borrow from the mutable quote", () => {
  const storage = { serviceMode: "branch_connected", storageMoveType: "into_storage", storageBranchSnapshot: legacyBranch("a") };
  const later = { ...storage, toAddress: "Same street", toBranchId: "later", toPlaceId: "later-google" };
  const saved = { snapshot: { addresses: { to: "Same street" }, storage,
    endpointIdentities: { toBranchId: null, toPlaceId: null } } };
  assert.equal(initialServiceWorkingDetails(saved, later).route.toBranchId, "");
  assert.equal(initialServiceWorkingDetails(saved, later).route.toPlaceId, "");
  const unknown = { snapshot: { addresses: { to: "Same street" } } };
  assert.equal(initialServiceWorkingDetails(unknown, later).route.toBranchId, "");
  assert.equal(initialServiceWorkingDetails(unknown, later).route.toPlaceId, "");
  const partial = initialServiceWorkingDetails({ snapshot: { storage: {
    storageMoveType: "out_of_storage", storageBranchId: "retired-id",
  } } }, later).route;
  assert.equal(partial.fromBranchId, "retired-id", "an unresolved saved identity is not silently discarded");
  assert.equal(partial.toBranchId, "");
});

test("old operational routes inherit only unchanged endpoint identities and preserve deliberate clears", () => {
  const service = { snapshot: { addresses: { from: "Saved origin", to: "Saved destination" },
    storage: { serviceMode: "branch_connected", storageBranchSnapshot: {
      transfer: { origin: legacyBranch("a"), destination: legacyBranch("b") },
    } } } };
  const initial = initialServiceWorkingDetails(service, {});
  const normalize = (route: any) => normalizeServiceWorkingDetails(service, {}, { route }).route;
  const legacy = { fromAddress: "Saved origin", toAddress: "Saved destination", originAccess: "New notes", destinationAccess: "" };
  const before = JSON.stringify(legacy);
  assert.deepEqual(normalize(legacy), { ...initial.route, originAccess: "New notes" });
  assert.equal(JSON.stringify(legacy), before);
  for (const changed of [
    { fromAddress: "Replacement" }, { fromAddress: "" },
    { fromPlaceId: "replacement-google" }, { fromPlaceId: "" },
    { fromBranchId: "" }, { fromBranchId: null },
  ]) {
    const route = normalize({ ...legacy, ...changed });
    assert.equal(route.fromBranchId, "");
    assert.equal(route.fromPlaceId, "fromPlaceId" in changed ? changed.fromPlaceId : "");
    assert.equal(route.toBranchId, "b");
    assert.equal(route.toPlaceId, "google-b");
  }
  const replacement = normalize({ ...legacy, fromBranchId: "replacement", fromPlaceId: "replacement-google" });
  assert.equal(replacement.fromBranchId, "replacement");
  assert.equal(replacement.fromPlaceId, "replacement-google");
  assert.deepEqual(normalize(replacement), replacement, "save/reload cannot resurrect accepted identities");
  assert.ok(serviceWorkingSchemas.route.safeParse(normalize(legacy)).success);
});
