import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { getAccountDatabase } from "../db";
import { activityLogs, companies, companyMemberships, moverProfiles, users } from "@shared/schema";
import { hasRevokedPartnerProfile } from "../companyAuthorization";
import { recordMoverApplication } from "./moverLifecycle";

// Shared account lifecycle check. Historical membership maintenance is not
// permission to designate an unregistered record as a new company owner.
export const eligibleOrganizationAccount = () => and(
  eq(users.isActive, true),
  sql`NOT EXISTS (SELECT 1 FROM admin_deletion_operations d
    WHERE d.kind = 'users' AND d.target_id = ${users.id})`,
);

// A retained historical account or an unclaimed intake prospect is not a
// registered owner. Require the canonical binding, not an email/role heuristic.
// Deletion recovery can retain both rows, so the lifecycle check still applies.
export const eligibleMoverOwner = () => and(
  eligibleOrganizationAccount(),
  sql`EXISTS (SELECT 1 FROM auth_identities a WHERE a.user_id = ${users.id})`,
);

export class MoverOwnerUnavailable extends Error {}
export class MoverCreationFailure extends Error {
  constructor(public readonly stage: string, public readonly cause: unknown) {
    super("Mover creation failed");
  }
}

export class MoverProvisioningError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
type SelfServiceCreation = { requestId: string; profile: Partial<typeof moverProfiles.$inferInsert> };

export async function createAdminMover(name: string, ownerUserId: string, actorId: string, self?: SelfServiceCreation) {
  if (typeof name !== "string" || !name.trim() || name.trim().length > 200)
    throw new MoverProvisioningError(400, "Company name required (maximum 200 characters)");
  name = name.trim();
  let stage = "mover-owner-check";
  // Both authorized admin assignment and self-service onboarding provision an
  // account relationship. Use the scoped account writer, not the general pool
  // which intentionally remains read-only during the existing-platform launch.
  return getAccountDatabase().transaction(async tx => {
    // Serializes against the deletion workflow's user UPDATE / final DELETE.
    const [owner] = await tx.select({ id: users.id }).from(users)
      .where(and(eq(users.id, ownerUserId), eligibleMoverOwner())).for("update");
    if (!owner) throw new MoverOwnerUnavailable();
    if (self) {
      if (await hasRevokedPartnerProfile(ownerUserId, tx))
        throw new MoverProvisioningError(403, "Mover profile is suspended; contact support");
      const [previous] = await tx.select().from(activityLogs).where(and(
        eq(activityLogs.userId, ownerUserId), eq(activityLogs.action, "mover.self.created"),
        sql`${activityLogs.details}->>'requestId' = ${self.requestId}`));
      if (previous) {
        if ((previous.details as any)?.name !== name)
          throw new MoverProvisioningError(409, "This request already created a different Mover");
        const [created] = await tx.select().from(companies).where(eq(companies.id, previous.entityId!));
        if (!created) throw new MoverProvisioningError(409, "The previously created Mover is no longer available");
        return created;
      }
    }
    const id = randomUUID();
    // Author only core company fields. A missing optional onboarding column must
    // not make administrative creation depend on INSERT DEFAULT / RETURNING *
    // for every field in the evolving ORM profile.
    stage = "mover-profile-insert";
    await tx.execute(sql`INSERT INTO mover_profiles (id, user_id, company_name, partner_status)
      VALUES (${id}, ${ownerUserId}, ${name}, 'pending')`);
    if (self) await tx.update(moverProfiles).set({
      ...self.profile, userId: ownerUserId, companyName: name, onboardingComplete: true,
      partnerStatus: "pending", verified: false,
    }).where(eq(moverProfiles.id, id));
    stage = "mover-company-insert";
    const [company] = await tx.insert(companies).values({
      id, name, classification: "partner", moverProfileId: id, ownerUserId,
    }).returning();
    const membership = { id: randomUUID(), companyId: id, userId: ownerUserId,
      role: "owner", status: "active", acceptedAt: new Date(), invitedBy: actorId, updatedBy: actorId };
    // Support both an ORM-created database and the reviewed bidirectional sync
    // triggers. Use the same identity; never create two owner relationships.
    stage = "mover-membership-insert";
    // Drizzle expands INSERT to every mapped column (including DEFAULT for
    // omitted values). Keep core ownership independent of optional team rollout.
    await tx.execute(sql`INSERT INTO partner_company_memberships
      (id, company_id, user_id, role, status, accepted_at, invited_by, updated_by)
      VALUES (${membership.id}, ${id}, ${ownerUserId}, 'owner', 'active',
        ${membership.acceptedAt}, ${actorId}, ${actorId})`);
    await tx.insert(companyMemberships).values(membership).onConflictDoNothing({ target: companyMemberships.id });
    stage = "mover-audit-insert";
    await tx.insert(activityLogs).values({
      userId: actorId, action: self ? "mover.self.created" : "company.created", entityType: "company", entityId: id,
      companyId: id, details: { classification: "partner", ownerUserId, ...(self ? { requestId: self.requestId, name } : {}) },
    });
    await recordMoverApplication(tx, id, actorId, !!self);
    return company;
  }).catch(error => {
    if (error instanceof MoverOwnerUnavailable || error instanceof MoverProvisioningError) throw error;
    throw new MoverCreationFailure(stage, error);
  });
}
