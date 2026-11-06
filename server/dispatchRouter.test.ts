import assert from "node:assert/strict";
import test from "node:test";
import { dispatchErrors, projectCalendarResourceRows, toCustomerOfferRevision } from "./dispatchRouter";
import { installPrivateConsole } from "./privateLogging";

test("dispatch failures preserve nested SQL classifications without leaking database values", () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    for (const code of ["42703", "42P01", "25006"]) {
      const res = { statusCode: 200, body: {} as any,
        status(value: number) { this.statusCode = value; return this; },
        json(value: unknown) { this.body = value; return this; } };
      dispatchErrors(res, new Error("private-customer@example.invalid", {
        cause: { code, message: "private SQL", query: "private SQL", parameters: ["private"] },
      }));
      // A genuine read-only database outage keeps its own explained mapping.
      assert.equal(res.statusCode, code === "25006" ? 423 : 503);
      assert.equal(res.body.code, code === "25006" ? "DISPATCH_READ_ONLY" : "DISPATCH_SCHEMA_UNAVAILABLE");
      if (code === "25006") assert.match(res.body.message, /temporarily not accepting changes/);
      const record = JSON.parse(lines.at(-1)!);
      assert.equal(record.event, "dispatch.operation_failed");
      assert.equal(record.code, code);
      assert.equal(record.status, res.statusCode);
      assert.equal(JSON.stringify([record, res.body]).includes("private"), false);
    }
  } finally { restore(); }
});

test("calendar resource projection keeps vehicle and crew rows explicitly nested", () => {
  const vehicleWindow = { id: "vehicle-window", startsAt: new Date("2039-01-01T08:00:00Z") };
  const vehicle = { id: "vehicle-1", name: "Van 1" };
  const crewWindow = { id: "crew-window", startsAt: new Date("2039-01-01T08:00:00Z") };
  const crew = { id: "crew-1", name: "Crew 1" };

  assert.deepEqual(projectCalendarResourceRows([{ window: vehicleWindow, resource: vehicle }], "vehicle"), [
    { window: vehicleWindow, vehicle },
  ]);
  assert.deepEqual(projectCalendarResourceRows([{ window: crewWindow, resource: crew }], "crew"), [
    { window: crewWindow, crew },
  ]);
});

test("customer offer projection hides drafts and removes internal metadata", () => {
  const offer = {
    id: "offer-1",
    quoteId: "quote-1",
    version: 2,
    amount: "1950.00",
    currency: "MXN",
    terms: "Valid for this move",
    paymentTerms: "Bank transfer",
    deadline: new Date("2039-01-10T00:00:00Z"),
    note: "Customer-facing note",
    sentAt: new Date(),
    sentBy: "internal-admin-id",
  };

  assert.equal(toCustomerOfferRevision(offer, "under_review"), null);
  assert.deepEqual(toCustomerOfferRevision(offer, "sent"), {
    id: offer.id,
    version: offer.version,
    amount: offer.amount,
    currency: offer.currency,
    terms: offer.terms,
    paymentTerms: offer.paymentTerms,
    deadline: offer.deadline,
    note: offer.note,
  });
});