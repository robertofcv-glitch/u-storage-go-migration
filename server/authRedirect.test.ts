import test from "node:test";
import assert from "node:assert/strict";
import { currentStaffWorkspace, roleDashboard, postSignInPath } from "../client/src/lib/authRedirect";

const client = { roles: [{ role: "client" }] };
const sales = { roles: [{ role: "client" }, { role: "admin" }], platformRoles: ["ventas"], effectivePermissions: ["module:quotes"] };
const root = { roles: [{ role: "client" }, { role: "mover" }, { role: "admin" }], platformRoles: ["super_admin"], effectivePermissions: ["*"] };
test("existing invitation entry uses current permissions, never a legacy label or invitation grant", () => {
  assert.equal(currentStaffWorkspace(sales), "/admin/dashboard/quotes");
  assert.equal(currentStaffWorkspace(root), "/admin/dashboard");
  assert.equal(currentStaffWorkspace(client), null);
  assert.equal(currentStaffWorkspace({ ...sales, effectivePermissions: [] }), null);
  assert.equal(currentStaffWorkspace({ roles: [{ role: "admin" }] }), null);
  assert.equal(currentStaffWorkspace({ ...sales, effectivePermissions: ["module:users"] }), "/admin/dashboard/usuarios");
});
test("Vendedor U-Storage enters Sales and assisted capture with its exact two grants", () => {
  const seller = { roles: [{ role: "client" }, { role: "ventas_us" }],
    platformRoles: ["ventas_us"], effectivePermissions: ["capability:quotes:assisted", "module:quotes"] };
  assert.equal(currentStaffWorkspace(seller), "/admin/dashboard/quotes");
  assert.equal(postSignInPath(seller, null), "/admin/dashboard/quotes");
  assert.equal(postSignInPath(seller, "/admin/dashboard/assisted-sales"), "/admin/dashboard/assisted-sales");
  assert.equal(postSignInPath(seller, "/admin/dashboard/quotes/assisted"), "/admin/dashboard/quotes/assisted");
  assert.equal(postSignInPath(seller, "/admin/dashboard/roles"), "/admin/dashboard/quotes");
  assert.equal(postSignInPath(seller, "/admin/dashboard/users"), "/admin/dashboard/quotes");
  assert.equal(currentStaffWorkspace({ ...seller, effectivePermissions: ["capability:quotes:assisted"] }), null);
});
test("signed-in destinations honor active roles and effective module permissions", () => {
  assert.equal(roleDashboard(root), "/admin/dashboard");
  assert.equal(roleDashboard(sales), "/admin/dashboard/quotes");
  assert.equal(roleDashboard({ ...sales, effectivePermissions: ["module:users"] }), "/admin/dashboard/usuarios");
  assert.equal(roleDashboard({ roles: [{ role: "client" }, { role: "mover" }] }), "/mover/dashboard");
  assert.equal(roleDashboard(client), "/dashboard");
  assert.equal(roleDashboard({ roles: [{ role: "admin", isActive: false }, { role: "client" }] }), "/dashboard");
  assert.equal(roleDashboard({ roles: [] }), "/");
});
test("auth/profile return paths cannot trap an authenticated user; only authorized app destinations survive", () => {
  for (const path of [null, "/sign-in", "/sign-in/continue", "/sign-up", "/login", "/account",
    "/auth/continue", "/dashboard", "//attacker.test", "https://attacker.test", "/\\attacker.test"]) {
    assert.equal(postSignInPath(sales, path), "/admin/dashboard/quotes", String(path));
  }
  assert.equal(postSignInPath(sales, "/admin/dashboard/settings"), "/admin/dashboard/quotes");
  assert.equal(postSignInPath(sales, "/admin/dashboard/quotes/q1?tab=history"), "/admin/dashboard/quotes/q1?tab=history");
  assert.equal(postSignInPath(client, "/admin/dashboard"), "/dashboard");
  assert.equal(postSignInPath(client, "/staff-access"), "/staff-access");
  assert.equal(postSignInPath(root, "/staff-access"), "/admin/dashboard");
  assert.equal(postSignInPath(client, "/dashboard/quotes/q1"), "/dashboard/quotes/q1");
  assert.equal(postSignInPath(client, "/admin-invitation"), "/admin-invitation");
  assert.equal(postSignInPath(root, "/admin-invitation"), "/admin-invitation");
});
