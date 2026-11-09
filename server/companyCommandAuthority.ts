import { AsyncLocalStorage } from "node:async_hooks";
import { and, eq } from "drizzle-orm";
import { companies, companyMemberships, moverProfiles, partnerCompanyMemberships, users, userRoles } from "@shared/schema";
import { companyOperationalAccess } from "@shared/companyOperationalAccess";
import { partnerCan, partnerProfileAccessRevoked, type PartnerPermission } from "@shared/partnerAccess";
import { partnerMembershipAccountColumns } from "./accountSchemaContract";

export type CompanyCommandActor = { userId: string; companyId: string; membershipId: string; permission: PartnerPermission };
export const companyCommandContext = new AsyncLocalStorage<CompanyCommandActor>();
export class CompanyCommandError extends Error {
  status = 403;
}

/** Recheck live request authority under row locks until the mutation commits.
 * No context means an internal caller, which must enforce its own staff policy. */
export async function assertCompanyCommand(tx: any, companyId: string, actor = companyCommandContext.getStore()) {
  if (!actor) return;
  const deny = () => { throw new CompanyCommandError("Active authorized company authority required / Se requiere acceso vigente a esta empresa"); };
  if (actor.companyId !== companyId) return deny();
  const [row] = await tx.select({ membership: partnerMembershipAccountColumns, company: companies, profile: moverProfiles, user: users })
    .from(partnerCompanyMemberships)
    .innerJoin(companies, eq(companies.id, partnerCompanyMemberships.companyId))
    .innerJoin(moverProfiles, eq(moverProfiles.id, companies.moverProfileId))
    .innerJoin(users, eq(users.id, partnerCompanyMemberships.userId))
    .where(and(eq(partnerCompanyMemberships.id, actor.membershipId), eq(partnerCompanyMemberships.companyId, companyId),
      eq(partnerCompanyMemberships.userId, actor.userId))).for("share");
  if (!row || row.profile.id !== companyId || !row.user.isActive || row.membership.status !== "active" ||
    !partnerCan(row.membership.role, actor.permission)) return deny();
  const roles = await tx.select().from(userRoles).where(eq(userRoles.userId, actor.userId)).for("share");
  if (partnerProfileAccessRevoked(roles)) return deny();
  const mirrors = await tx.select().from(companyMemberships).where(and(eq(companyMemberships.companyId, companyId),
    eq(companyMemberships.userId, actor.userId))).for("share");
  if (mirrors.some((m: any) => m.status !== "active" || m.role !== row.membership.role)) return deny();
  if (!companyOperationalAccess(row.profile, row.company.isActive &&
    ["partner", "both"].includes(row.company.classification)).allowed) return deny();
}
