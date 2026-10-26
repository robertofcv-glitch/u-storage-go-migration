import { and, eq } from "drizzle-orm";
import { getAccountDatabase } from "../db";
import { activityLogs, companies, companyMemberships, users } from "@shared/schema";
import { eligibleMoverOwner, MoverOwnerUnavailable } from "./adminMoverCreation";

/** Deliberate administrative creation, not personal-history or profile provisioning. */
export async function createAdminClientCompany(name: string, ownerUserId: string, actorId: string) {
  return getAccountDatabase().transaction(async tx => {
    const [owner] = await tx.select({ id: users.id }).from(users)
      .where(and(eq(users.id, ownerUserId), eligibleMoverOwner())).for("update");
    if (!owner) throw new MoverOwnerUnavailable();
    const [company] = await tx.insert(companies).values({
      name, classification: "client", ownerUserId, isActive: true,
    }).returning();
    await tx.insert(companyMemberships).values({
      companyId: company.id, userId: ownerUserId, role: "owner", status: "active",
      acceptedAt: new Date(), invitedBy: actorId, updatedBy: actorId,
    });
    await tx.insert(activityLogs).values({
      userId: actorId, action: "company.created", entityType: "company", entityId: company.id,
      companyId: company.id, details: { classification: "client", ownerUserId },
    });
    return company;
  });
}
