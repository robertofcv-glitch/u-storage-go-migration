import crypto from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { activityLogs, companies, companyMemberships, moverProfiles, partnerCompanyMemberships, users } from "@shared/schema";

export type RelationshipChange = {
  operation: "add" | "remove" | "move" | "transfer";
  companyId: string;
  membershipId?: string;
  userId?: string;
  targetCompanyId?: string;
  role?: string;
};
export class RelationshipReviewError extends Error {
  status = 409;
  code = "RELATIONSHIP_REVIEW_REQUIRED";
}
const review = (message: string): never => { throw new RelationshipReviewError(message); };
const clientRoles = ["owner", "admin", "member", "viewer"];
const partnerRoles = ["owner", "admin", "dispatcher", "fleet_manager", "accountant", "viewer"];

/** Same lock key as existing member edits; sorted company locks avoid move deadlocks. */
async function inspect(tx: any, input: RelationshipChange) {
  if (!["add", "remove", "move", "transfer"].includes(input.operation)) review("Unsupported relationship operation");
  const ids = [...new Set([input.companyId, input.targetCompanyId].filter(Boolean) as string[])].sort();
  for (const id of ids) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${id}))`);
  const organizations = await tx.select().from(companies).where(inArray(companies.id, ids)).orderBy(companies.id).for("update");
  const company = organizations.find((row: any) => row.id === input.companyId);
  const target = organizations.find((row: any) => row.id === (input.targetCompanyId || input.companyId));
  if (!company || !target || (input.operation !== "remove" && !target.isActive)) review("Source and active destination organizations must exist");
  const memberships = await tx.select().from(companyMemberships).where(inArray(companyMemberships.companyId, ids)).orderBy(companyMemberships.id).for("update");
  const member = memberships.find((row: any) => row.id === input.membershipId && row.companyId === company.id);
  const sourceOwners = memberships.filter((row: any) => row.companyId === company.id && row.role === "owner" && row.status === "active");
  if (!company.ownerUserId || !sourceOwners.some((row: any) => row.userId === company.ownerUserId))
    review("Owner reference conflicts with active owner memberships. Review the organization before editing");
  if (input.operation !== "add" && !member) review("Source membership no longer exists");
  const userId = input.operation === "add" || input.operation === "transfer" ? input.userId : member?.userId;
  const [account] = userId ? await tx.select().from(users).where(eq(users.id, userId)).for("update") : [];
  if (input.operation !== "remove" && !account?.isActive) review("An active existing user is required; pending invitations cannot be moved or made owner");
   const user = account || { id: member?.userId || null, fullName: null, email: null, isActive: false };
  const profileIds = organizations.map((row: any) => row.moverProfileId).filter(Boolean);
  const profiles = profileIds.length ? await tx.select().from(moverProfiles).where(inArray(moverProfiles.id, profileIds)).orderBy(moverProfiles.id).for("update") : [];
  for (const organization of organizations) {
    if (organization.moverProfileId) {
      const profile = profiles.find((row: any) => row.id === organization.moverProfileId);
      if (!profile || organization.id !== profile.id || profile.userId !== organization.ownerUserId)
        review("Canonical and mover owner mappings disagree. Review these records; no automatic merge is safe");
    }
  }
  const mirrors = memberships.length ? await tx.select().from(partnerCompanyMemberships)
    .where(inArray(partnerCompanyMemberships.id, memberships.map((row: any) => row.id))).orderBy(partnerCompanyMemberships.id).for("update") : [];
  const mirror = mirrors.find((row: any) => row.id === member?.id);
  const role = input.role || (input.operation === "move" ? member.role : "viewer");
  const supported = target.classification === "client" ? clientRoles : target.classification === "both" ? [...new Set([...clientRoles, ...partnerRoles])] : partnerRoles;
  if (!supported.includes(role)) review("The destination does not support this membership role");
  if (["add", "move"].includes(input.operation) && role === "owner")
    review("Use an explicit ownership transfer, not an ordinary membership edit");
  if (input.operation === "move") {
    if (company.id === target.id) review("Choose a different destination");
    if (member.role === "owner") review("Transfer ownership before moving an owner membership");
  }
  if (input.operation === "remove" && member.role === "owner") review("Transfer ownership before removing an owner");
  if (["add", "move"].includes(input.operation) && memberships.some((row: any) => row.companyId === target.id && row.userId === user.id))
    review("The user already has a destination membership. Review it instead of merging automatically");
  let nextOwner: any;
  if (input.operation === "transfer") {
    if (member.role !== "owner" || member.status !== "active" || member.userId !== company.ownerUserId)
      review("Select the organization's current referenced active owner");
    nextOwner = memberships.find((row: any) => row.companyId === company.id && row.userId === user.id && row.status === "active");
    if (!nextOwner || nextOwner.id === member.id) review("The new owner must be a different active existing member");
    if (company.moverProfileId && !mirrors.some((row: any) => row.id === nextOwner.id && row.status === "active"))
      review("The new mover owner needs reviewed operational membership in this business first");
  }
  if (mirror && (mirror.companyId !== member.companyId || mirror.userId !== member.userId || mirror.role !== member.role || mirror.status !== member.status))
    review("Compatibility membership disagrees with the canonical membership. Review before applying changes");
  const snapshot = { input, organizations, memberships, mirrors, profiles, user: { id: user.id, isActive: user.isActive } };
  const fingerprint = crypto.createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
  return { company, target, member, mirror, nextOwner, user, role, fingerprint };
}

export async function previewRelationship(input: RelationshipChange) {
  return db.transaction(async tx => {
    const state = await inspect(tx, input);
    return {
      fingerprint: state.fingerprint, operation: input.operation, readOnly: true,
      source: { id: state.company.id, name: state.company.name },
      destination: { id: state.target.id, name: state.target.name },
      user: { id: state.user.id, name: state.user.fullName || [state.user.firstName, state.user.lastName].filter(Boolean).join(" ") || null,
        email: state.user.email || null },
      invitedEmail: state.member?.status === "invited" ? state.member.invitedEmail : null,
      previousOwner: input.operation === "transfer" ? (await tx.select({
        id: users.id, fullName: users.fullName, firstName: users.firstName, lastName: users.lastName, email: users.email,
      }).from(users).where(eq(users.id, state.member.userId)))[0] : null,
      membershipId: state.member?.id || null,
      warnings: [
        "This changes access, not historical quotes, payments, services, fleet, documents or commitments.",
        "Company membership does not grant platform administration or another customer's commercial authority.",
        ...(input.operation === "transfer" ? ["The selected owner is demoted to admin; the new owner and canonical/mover owner references are updated atomically."] : []),
      ],
    };
  });
}

export async function applyRelationship(input: RelationshipChange, fingerprint: string, actorId: string) {
  return db.transaction(async tx => {
    const state = await inspect(tx, input);
    if (!fingerprint || state.fingerprint !== fingerprint) review("The relationship changed after preview. Refresh the impact review and confirm again");
    const { company, target, member, nextOwner, user, role } = state;
    let result: any;
    if (input.operation === "transfer") {
      await tx.update(companyMemberships).set({ role: "owner", updatedBy: actorId, updatedAt: new Date() }).where(eq(companyMemberships.id, nextOwner.id));
      await tx.update(companyMemberships).set({ role: "admin", updatedBy: actorId, updatedAt: new Date() }).where(eq(companyMemberships.id, member.id));
      // Explicit writes also keep compatibility aligned in schemas without triggers.
      await tx.update(partnerCompanyMemberships).set({ role: "owner", updatedBy: actorId, updatedAt: new Date() }).where(eq(partnerCompanyMemberships.id, nextOwner.id));
      await tx.update(partnerCompanyMemberships).set({ role: "admin", updatedBy: actorId, updatedAt: new Date() }).where(eq(partnerCompanyMemberships.id, member.id));
      if (company.moverProfileId) await tx.update(moverProfiles).set({ userId: user.id, updatedAt: new Date() }).where(eq(moverProfiles.id, company.moverProfileId));
      [result] = await tx.update(companies).set({ ownerUserId: user.id, updatedAt: new Date() }).where(eq(companies.id, company.id)).returning();
    } else {
      if (input.operation !== "add") {
        await tx.delete(companyMemberships).where(eq(companyMemberships.id, member.id));
        await tx.delete(partnerCompanyMemberships).where(eq(partnerCompanyMemberships.id, member.id));
      }
      if (input.operation !== "remove") {
        [result] = await tx.insert(companyMemberships).values({
          ...(input.operation === "move" ? { id: member.id } : {}), companyId: target.id,
          userId: user.id, role, status: "active", acceptedAt: new Date(),
          invitedBy: actorId, updatedBy: actorId,
        }).returning();
        if (target.classification === "partner" || (target.classification === "both" && state.mirror)) {
          if (!target.moverProfileId || target.id !== target.moverProfileId) review("Destination has no unambiguous operational mover identity");
          await tx.insert(partnerCompanyMemberships).values({ ...result, companyId: target.moverProfileId })
            .onConflictDoUpdate({ target: partnerCompanyMemberships.id, set: { companyId: target.moverProfileId, userId: user.id, role, status: "active", updatedBy: actorId } });
        }
      }
    }
    await tx.insert(activityLogs).values({ userId: actorId, action: `company.relationship.${input.operation}`,
      entityType: "company", entityId: company.id, companyId: company.id,
      details: { input, beforeFingerprint: fingerprint, resultId: result?.id, affectedUserId: user.id } });
    return { success: true, result };
  }).catch(error => {
    if (error instanceof RelationshipReviewError) throw error;
    if (["23505", "23503", "23514"].includes(error?.code)) review("A compatibility or uniqueness restriction prevented this change. No changes were saved; review the organization mappings");
    throw error;
  });
}
