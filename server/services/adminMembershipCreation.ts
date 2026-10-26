import crypto from "node:crypto";
import { and, eq, or, sql } from "drizzle-orm";
import { db } from "../db";
import { authIdentities, companies, companyMemberships, partnerCompanyMemberships, partnerCrews, users } from "@shared/schema";
import { organizationMembershipRoles } from "@shared/organization";
import { eligibleMoverOwner } from "./adminMoverCreation";

export class MembershipCreationError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Shared by administrative email invitations and explicit account allocations. */
export async function createAdminMembership(tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  companyId: string, input: { role: string; userId?: string | null; email?: string | null; personnelId?: string | null }, actorId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${companyId}))`);
  const [company] = await tx.select().from(companies).where(eq(companies.id, companyId)).for("update");
  if (!company) throw new MembershipCreationError(404, "Company not found");
  if (!company.isActive) throw new MembershipCreationError(409, "Company is suspended");
  if (!organizationMembershipRoles(company.classification).includes(input.role))
    throw new MembershipCreationError(400, "Invalid company access preset");
  const email = input.email?.trim().toLowerCase() || null;
  if (!input.userId && (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254))
    throw new MembershipCreationError(400, "A valid account or invitation email is required");
  const accounts = await tx.select().from(users).where(input.userId
    ? eq(users.id, input.userId) : sql`lower(${users.email}) = ${email}`).for("update");
  if (accounts.length > 1) throw new MembershipCreationError(409, "Account identity requires review; select an existing account explicitly");
  const user = accounts[0];
  if (input.userId && !user) throw new MembershipCreationError(409, "Account unavailable");
  if (user) {
    const [eligible] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, user.id), eligibleMoverOwner()));
    if (!eligible) throw new MembershipCreationError(409, "Account unavailable");
  }
  const [duplicate] = await tx.select({ id: companyMemberships.id }).from(companyMemberships).where(and(
    eq(companyMemberships.companyId, companyId),
    or(user ? eq(companyMemberships.userId, user.id) : undefined,
      email ? sql`lower(${companyMemberships.invitedEmail}) = ${email}` : undefined),
  ));
  if (duplicate) throw new MembershipCreationError(409, "Membership or invitation already exists");
  const partnerAccess = company.classification === "partner" ||
    company.classification === "both" && ["admin", "operative"].includes(input.role);
  if (input.personnelId && !partnerAccess) throw new MembershipCreationError(400, "Personnel association requires Mover access");
  if (partnerAccess && input.role === "operative" && !user && !input.personnelId)
    throw new MembershipCreationError(400, "Operational invitations require an active reviewed individual");
  if (input.personnelId) {
    // Same ownership/non-transfer rules as the Mover team acceptance flow.
    const [person] = await tx.select().from(partnerCrews).where(and(
      eq(partnerCrews.id, input.personnelId), eq(partnerCrews.moverProfileId, companyId))).for("update");
    if (!person || !person.isActive || person.identityKind !== "individual" ||
        person.memberUserId && person.memberUserId !== user?.id ||
        person.accountBindingId && person.accountBindingId !== user?.id)
      throw new MembershipCreationError(409, "Select an active, unallocated reviewed individual; personnel identities cannot be transferred");
    const reserved = await tx.select({ id: partnerCompanyMemberships.id }).from(partnerCompanyMemberships).where(and(
      eq(partnerCompanyMemberships.companyId, companyId), eq(partnerCompanyMemberships.personnelId, person.id),
      sql`${partnerCompanyMemberships.status} <> 'revoked'`));
    if (reserved.length) throw new MembershipCreationError(409, "Personnel identity is already allocated");
    if (user) {
      const [verified] = await tx.select({ id: authIdentities.userId }).from(authIdentities).where(eq(authIdentities.userId, user.id));
      const [other] = await tx.select({ id: partnerCrews.id }).from(partnerCrews).where(and(
        eq(partnerCrews.moverProfileId, companyId), eq(partnerCrews.memberUserId, user.id), eq(partnerCrews.identityKind, "individual")));
      if (!verified || other && other.id !== person.id) throw new MembershipCreationError(409, "A verified account without another personnel identity is required");
      await tx.update(partnerCrews).set({ memberUserId: user.id, accountBindingId: user.id, updatedAt: new Date() }).where(eq(partnerCrews.id, person.id));
    }
  }
  const inviteToken = user ? null : crypto.randomBytes(32).toString("hex");
  const [membership] = await tx.insert(companyMemberships).values({
    companyId, userId: user?.id || null, invitedEmail: user ? null : email, role: input.role,
    status: user ? "active" : "invited", acceptedAt: user ? new Date() : null,
    invitationTokenHash: inviteToken ? crypto.createHash("sha256").update(inviteToken).digest("hex") : null,
    invitationExpiresAt: inviteToken ? new Date(Date.now() + 7 * 86400000) : null,
    invitedBy: actorId, updatedBy: actorId,
  }).returning();
  if (partnerAccess) {
    if (company.moverProfileId !== company.id) throw new MembershipCreationError(409, "Mover identity requires review");
    await tx.insert(partnerCompanyMemberships).values({ ...membership, companyId: company.moverProfileId, personnelId: input.personnelId || null })
      .onConflictDoNothing({ target: partnerCompanyMemberships.id });
  }
  const invitationPath = inviteToken ? `${partnerAccess ? "/mover/invitations/" : "/accept-company-invitation/"}${inviteToken}` : null;
  return { membership, inviteToken, invitationPath, user };
}
