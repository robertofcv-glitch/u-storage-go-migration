import { db, pool } from "../server/db";
import { truckTypes, ustorageBranches, ustorageSettings, platformRoles, platformRoleModules, cityServiceCoverage } from "../shared/schema";
import { PLATFORM_ROLE_PERMISSIONS } from "../shared/platformAdmin";

// Synthetic fixtures only. Never import customer backups or run application seeds.
try {
  if (process.env.ISOLATED_FIXTURE_PROFILE !== "missing-platform-roles") {
    const roles = await db.insert(platformRoles).values(
      Object.keys(PLATFORM_ROLE_PERMISSIONS).map(slug => ({
        slug, name: slug === "super_admin" ? "Super Admin" : slug,
        isSystem: true, isActive: true,
      })),
    ).returning();
    await db.insert(platformRoleModules).values(roles.flatMap(role =>
      (role.slug === "super_admin" ? ["*"] : PLATFORM_ROLE_PERMISSIONS[role.slug]).map(moduleKey => ({
        roleId: role.id, moduleKey,
      })),
    ));
  }
  await db.insert(truckTypes).values({
    name: "Fixture truck", nameEs: "Camión de prueba", capacityTons: "3.50",
    capacityKg: 3500, capacityM3: "20.00", includedMovers: 2,
    baseRate: "1500.00", hourlyRate: "300.00", perKmRate: "10.00", isActive: true,
  });
  await db.insert(ustorageBranches).values({
    externalId: "fixture-branch", googlePlaceId: "fixture-place",
    name: "Synthetic test branch", address: "Synthetic branch address",
    lat: "19.4000000", lng: "-99.1000000",
    url: "https://u-storage.com.mx/fixture", catalogStatus: "official", isActive: true,
  });
  await db.insert(cityServiceCoverage).values({id:"platform"}).onConflictDoNothing();
  await db.insert(ustorageSettings).values({
    branchMovesEnabled: true, generalMovesEnabled: true,
    intoStorageEnabled: true, outOfStorageEnabled: true,
  });
} finally {
  await pool.end();
}
