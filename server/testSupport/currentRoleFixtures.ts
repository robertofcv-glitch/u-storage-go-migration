import { eq } from "drizzle-orm";
import { db } from "../db";
import { platformRoles, platformRoleModules } from "@shared/schema";

/** Explicit isolated-fixture policy, never production seeding or a flag adapter. */
export async function grantFixtureRolePermissions(slug: string, permissions: string[], database: any = db) {
  let [role] = await database.select().from(platformRoles).where(eq(platformRoles.slug, slug));
  if (!role) [role] = await database.insert(platformRoles).values({ slug, name: `Fixture ${slug}` }).returning();
  const existing = await database.select().from(platformRoleModules).where(eq(platformRoleModules.roleId, role.id));
  const missing = [...new Set(permissions)].filter(key => !existing.some((row: any) => row.moduleKey === key));
  if (missing.length) await database.insert(platformRoleModules).values(missing.map(moduleKey => ({ roleId: role.id, moduleKey })));
  return role;
}
