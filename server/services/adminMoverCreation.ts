import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { activityLogs, companies, companyMemberships, partnerCompanyMemberships, users } from "@shared/schema";

// Deletion recovery can retain a local row after provider deletion. Never infer
// deletion from email format, membership history, or a revoked profile role.
export const eligibleMoverOwner = () => and(
  eq(users.isActive, true),
  sql`NOT EXISTS (SELECT 1 FROM admin_deletion_operations d
    WHERE d.kind = 'users' AND d.target_id = ${users.id})`,
);

export class MoverOwnerUnavailable extends Error {}
export class MoverCreationFailure extends Error {
  constructor(public readonly stage: string, public readonly cause: unknown) {
    super("Mover creation failed");
  }
}

export async function createAdminMover(name: string, ownerUserId: string, actorId: string) {
  let stage = "mover-owner-check";
  return db.transaction(async tx => {
    // Serializes against the deletion workflow's user UPDATE / final DELETE.
    const [owner] = await tx.select({ id: users.id }).from(users)
      .where(and(eq(users.id, ownerUserId), eligibleMoverOwner())).for("update");
    if (!owner) throw new MoverOwnerUnavailable();
    const id = randomUUID();
    // Author only core company fields. A missing optional onboarding column must
    // not make administrative creation depend on INSERT DEFAULT / RETURNING *
    // for every field in the evolving ORM profile.
    stage = "mover-profile-insert";
    await tx.execute(sql`INSERT INTO mover_profiles (id, user_id, company_name, partner_status)
      VALUES (${id}, ${ownerUserId}, ${name}, 'active')`);
    stage = "mover-company-insert";
    const [company] = await tx.insert(companies).values({
      id, name, classification: "partner", moverProfileId: id, ownerUserId,
    }).returning();
    const membership = { id: randomUUID(), companyId: id, userId: ownerUserId,
      role: "owner", status: "active", acceptedAt: new Date(), invitedBy: actorId, updatedBy: actorId };
    // Support both an ORM-created database and the reviewed bidirectional sync
    // triggers. Use the same identity; never create two owner relationships.
    stage = "mover-membership-insert";
    await tx.insert(partnerCompanyMemberships).values(membership);
    await tx.insert(companyMemberships).values(membership).onConflictDoNothing({ target: companyMemberships.id });
    stage = "mover-audit-insert";
    await tx.insert(activityLogs).values({
      userId: actorId, action: "company.created", entityType: "company", entityId: id,
      companyId: id, details: { classification: "partner", ownerUserId },
    });
    return company;
  }).catch(error => {
    if (error instanceof MoverOwnerUnavailable) throw error;
    throw new MoverCreationFailure(stage, error);
  });
}
