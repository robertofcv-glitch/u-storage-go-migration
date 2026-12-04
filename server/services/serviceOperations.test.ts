import assert from "node:assert/strict";
import test from "node:test";
import { canTransitionService } from "./serviceOperations";

test("service stage controls cannot bypass preparation and guarded execution commands", () => {
  assert.equal(canTransitionService("confirmed", "scheduled"), false);
  assert.equal(canTransitionService("scheduled", "team_assigned"), false);
  assert.equal(canTransitionService("team_assigned", "en_route"), false);
  assert.equal(canTransitionService("en_route", "in_progress"), false);
  assert.equal(canTransitionService("in_progress", "finished"), false);
  assert.equal(canTransitionService("confirmed", "on_hold"), false);
  assert.equal(canTransitionService("on_hold", "confirmed"), true);
  assert.equal(canTransitionService("confirmed", "team_assigned"), false);
  assert.equal(canTransitionService("finished", "confirmed"), false);
});