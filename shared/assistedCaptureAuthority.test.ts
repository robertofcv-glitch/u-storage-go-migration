import assert from "node:assert/strict";
import test from "node:test";
import { canCaptureAssistedQuotes, canContinueAssistedQuote } from "./platformAdmin";

test("capture owns creation and creator-only draft continuation, not assignment or a role name", () => {
  const policy = ["module:quotes", "capability:quotes:assisted"];
  const own = { quoteOrigin: "assisted", createdByAdminId: "employee" };
  assert.equal(canCaptureAssistedQuotes(policy), true);
  assert.equal(canContinueAssistedQuote(policy, "employee", own), true);
  assert.equal(canContinueAssistedQuote(policy, "other", own), false);
  const assigned = { ...own, followUpOwnerId: "other" };
  assert.equal(canContinueAssistedQuote(policy, "other", assigned), false);
  assert.equal(canContinueAssistedQuote(policy, "employee", { quoteOrigin: "public", createdByAdminId: null }), false);
  assert.equal(canContinueAssistedQuote(policy, "employee", { quoteOrigin: "assisted", createdByAdminId: null }), false);
  assert.equal(canContinueAssistedQuote(["module:quotes"], "employee", own), false);
  assert.equal(canContinueAssistedQuote(["capability:quotes:assisted"], "employee", own), false);
});

test("current quote management can continue any creator's lead but does not implicitly create new leads", () => {
  const policy = ["module:quotes", "action:quotes:manage"];
  assert.equal(canCaptureAssistedQuotes(policy), false);
  for (const quoteOrigin of ["public", "assisted"])
    assert.equal(canContinueAssistedQuote(policy, "manager", { quoteOrigin, createdByAdminId: "other" }), true);
  assert.equal(canContinueAssistedQuote(["action:quotes:manage"], "manager", { quoteOrigin: "public" }), false);
  assert.equal(canContinueAssistedQuote(policy, undefined, { quoteOrigin: "public" }), false);
  assert.equal(canCaptureAssistedQuotes(["*"]), true);
  assert.equal(canContinueAssistedQuote(["*"], "root", { quoteOrigin: "public" }), true);
});
