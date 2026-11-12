import test from "node:test";
import assert from "node:assert/strict";
import { quoteValidationMessages, quoteValidationStep, quoteDateIssueMessage, availabilityIsPast } from "./quoteValidation";

test("summaries identify every missing field without exposing entered data", () => {
  const errors = { fromAddress: { message: "Completa el origen", ref: { value: "private" } },
    toAddress: { message: "Completa el destino" }, availabilityStart: { message: "Elige fecha" },
    availabilityEnd: { message: "Completa el rango" } };
  assert.deepEqual(quoteValidationMessages(errors, true), [
    "Origen: Completa el origen", "Destino: Completa el destino",
    "Fecha inicial: Elige fecha", "Fecha final: Completa el rango",
  ]);
  assert.equal(quoteValidationMessages({ contactEmail: { message: "Invalid email" } }, false)[0], "Contact email: Invalid email");
  assert.match(quoteValidationMessages({ addOnIds: {} }, true)[0], /Revisa y completa/);
  assert.doesNotMatch(quoteValidationMessages(errors, false).join(" "), /private/);
});

test("invalid final submissions return to the relevant capture section", () => {
  assert.equal(quoteValidationStep("fromAddress"), "details");
  assert.equal(quoteValidationStep("blockedDates"), "details");
  assert.equal(quoteValidationStep("homeSize"), "inventory");
  assert.equal(quoteValidationStep("addOnIds"), "services");
  assert.equal(quoteValidationStep("contactEmail"), "contact");
  assert.equal(quoteValidationStep("email"), "account");
});

test("date errors explain the actual range or preference problem", () => {
  assert.match(quoteDateIssueMessage("At least one date must remain available", true), /al menos un día/);
  assert.match(quoteDateIssueMessage("Availability cannot exceed 14 calendar days", true), /14 días/);
  assert.match(quoteDateIssueMessage("A preferred date cannot also be blocked", true), /no puede estar marcada/);
  assert.equal(quoteDateIssueMessage("Invalid calendar date", false), "Invalid calendar date");
});

test("dates selected first are validated against pickup time, not the viewer or an invented city", () => {
  const now = new Date("2030-07-16T06:30:00Z");
  assert.equal(availabilityIsPast("2030-07-15", null, now), false);
  assert.equal(availabilityIsPast("2030-07-15", "unknown", now), false);
  assert.equal(availabilityIsPast("2030-07-15", "America/Tijuana", now), false);
  assert.equal(availabilityIsPast("2030-07-15", "America/Cancun", now), true);
  assert.equal(availabilityIsPast("2030-07-16", "America/Cancun", now), false);
});
