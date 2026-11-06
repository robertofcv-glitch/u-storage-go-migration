import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { db } from "./db";
import { activityLogs, adminPermissions, platformRoles, platformRoleModules, userRoles, users } from "@shared/schema";
import { retireManagedRole, roleImpact, updateManagedRole } from "./platformRoleManagement";
import { previewPlatformRoleReconciliation } from "./platformRoleReconciliation";

test("replaying actual role bootstrap SQL preserves edits, revocations and retired identities", async () => {
  await db.insert(users).values([{ id: "seed-root" }, { id: "seed-member" }, { id: "seed-compat" }]);
  await db.insert(userRoles).values([{ userId: "seed-root", role: "admin" }, { userId: "seed-member", role: "operations" },
    { userId: "seed-compat", role: "admin" }]);
  await db.insert(adminPermissions).values({ userId: "seed-root", isSuperAdmin: true });
  await db.insert(userRoles).values({ userId: "seed-root", role: "super_admin" });
  await db.update(adminPermissions).set({ isSuperAdmin: false }).where(eq(adminPermissions.userId, "seed-root"));
  const original = await readFile("migrations/0003_platform_roles.sql", "utf8");
  const ventasMigration = await readFile("migrations/0011_assisted_sales_quotes.sql", "utf8");
  const ventas = ventasMigration.slice(ventasMigration.indexOf("WITH created AS"), ventasMigration.indexOf("UPDATE admin_workspace_sections"));
  // The synthetic fixture already has some builtins. Bootstrap the absent
  // compatibility identity once, then verify repeated real SQL is non-restoring.
  await db.execute(sql.raw(original));
  const [legacy] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "legacy_admin"));
  assert.ok(legacy);
  const compatibility = await db.select().from(userRoles).where(eq(userRoles.userId, "seed-compat"));
  assert.equal(compatibility.filter(row => row.role === "legacy_admin" && row.isActive).length, 1);
  const actor = { id: "seed-root", activeRole: "super_admin" };
  const [operations] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "operations"));
  const operationsImpact = await db.transaction(tx => roleImpact(tx, operations.id));
  await updateManagedRole(actor, operations.id, { revision: operationsImpact.role.revision, name: "Reviewed dispatch", modules: [] });
  const legacyImpact = await db.transaction(tx => roleImpact(tx, legacy.id));
  await updateManagedRole(actor, legacy.id, { revision: legacyImpact.role.revision, name: "Legacy Admin" });
  const retiredImpact = await db.transaction(tx => roleImpact(tx, legacy.id));
  await retireManagedRole(actor, legacy.id, { digest: retiredImpact.digest, confirmSlug: legacy.slug, resolveReferences: true });
  const [sales] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "ventas"));
  const salesImpact = await db.transaction(tx => roleImpact(tx, sales.id));
  await retireManagedRole(actor, sales.id, { digest: salesImpact.digest, confirmSlug: sales.slug });
  const before = {
    definitions: await db.select().from(platformRoles).orderBy(platformRoles.id),
    modules: await db.select().from(platformRoleModules).orderBy(platformRoleModules.id),
    assignments: await db.select().from(userRoles).orderBy(userRoles.id),
    audit: await db.select().from(activityLogs).orderBy(activityLogs.id),
  };
  for (let run = 0; run < 2; run++) {
    await db.execute(sql.raw(original));
    await db.execute(sql.raw(ventas));
    await db.execute(sql.raw(await readFile("migrations/0006_rename_legacy_admin.sql", "utf8")));
  }
  assert.deepEqual(await db.select().from(platformRoles).orderBy(platformRoles.id), before.definitions);
  assert.deepEqual(await db.select().from(platformRoleModules).orderBy(platformRoleModules.id), before.modules);
  assert.deepEqual(await db.select().from(userRoles).orderBy(userRoles.id), before.assignments);
  assert.deepEqual(await db.select().from(activityLogs).orderBy(activityLogs.id), before.audit);
  assert.deepEqual((await previewPlatformRoleReconciliation()).changes, []);
});
