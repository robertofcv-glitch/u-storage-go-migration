import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { fromZodError } from "zod-validation-error";
import { insertQuoteSchema, insertInventoryItemSchema, insertUserSchema } from "./schema";

test("generated insert validators use the application's Zod 3 contract", () => {
  assert.ok(insertQuoteSchema instanceof z.ZodObject);
  assert.ok(insertInventoryItemSchema instanceof z.ZodObject);
  assert.ok(insertUserSchema instanceof z.ZodObject);
  const invalid = insertQuoteSchema.safeParse({});
  assert.equal(invalid.success, false);
  if (!invalid.success) {
    assert.ok(invalid.error instanceof z.ZodError);
    const message = fromZodError(invalid.error).message;
    assert.match(message, /fromAddress/);
    assert.match(message, /toAddress/);
    assert.match(message, /homeSize/);
  }
});

test("insert validators retain numeric, date, nullability and optional default semantics", () => {
  assert.equal(insertQuoteSchema.safeParse({
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "medium",
    estimatedCostHigh: "1000.00", moveDate: new Date("2035-01-01"), userId: null,
  }).success, true);
  assert.equal(insertQuoteSchema.safeParse({
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "medium",
    estimatedCostHigh: 1000,
  }).success, false);
  assert.equal(insertInventoryItemSchema.safeParse({
    quoteId: "synthetic", itemName: "Chair", quantity: 1,
  }).success, true);
  assert.equal(insertInventoryItemSchema.safeParse({
    quoteId: "synthetic", itemName: "Chair", quantity: "1",
  }).success, false);
});
