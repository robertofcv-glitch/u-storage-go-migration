import assert from "node:assert/strict";
import test from "node:test";
import { getDashboardRoles } from "./dashboardNavigation";

test("admin and super-admin share one dashboard link without changing roles", () => {
  const roles = ["client", "mover", "admin", "super_admin"];
  assert.deepEqual(getDashboardRoles(roles), ["client", "mover", "admin"]);
  assert.deepEqual(roles, ["client", "mover", "admin", "super_admin"]);
});

test("super-admin alone still has an admin dashboard link", () => {
  assert.deepEqual(getDashboardRoles(["super_admin"]), ["admin"]);
  assert.deepEqual(getDashboardRoles(["super_admin", "admin"]), ["admin"]);
});

test("repeated roles do not create repeated destinations", () => {
  assert.deepEqual(getDashboardRoles(["client", "client", "mover", "mover"]), ["client", "mover"]);
});

test("empty roles have no dashboard links", () => {
  assert.deepEqual(getDashboardRoles([]), []);
});

test("other platform roles retain the existing admin destination", () => {
  assert.deepEqual(getDashboardRoles(["support", "admin"]), ["admin"]);
});
