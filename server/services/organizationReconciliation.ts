import { db } from "../db";
import { companies, companyMemberships, moverProfiles, partnerCompanyMemberships, users } from "@shared/schema";

export type ReconciliationExecutor = Pick<typeof db, "select">;
export type OrganizationReconciliationReport = {
  generatedAt: string;
  legacyCompanies: number;
  generalizedCompanies: number;
  missingGeneralizedCompanies: string[];
  missingGeneralizedMemberships: string[];
  missingLegacyMemberships: string[];
  ambiguousCompanies: Array<{ legacyCompanyId: string; generalizedCompanyIds: string[]; reason: string }>;
  parity: "ok" | "review";
  readOnly: true;
  ownerConflicts: Array<{ companyId: string; userId?: string; reason: string }>;
  orphanedRelationships: Array<{ companyId: string; userId?: string; membershipId?: string; reason: string }>;
  pendingInvitations: Array<{ companyId: string; membershipId: string; reason: string }>;
};

/** Read-only parity report. It never inserts, updates, deletes, or guesses a match. */
export async function buildOrganizationReconciliationReport(executor: ReconciliationExecutor = db): Promise<OrganizationReconciliationReport> {
  const [legacyCompanies, generalizedCompanies, legacyMemberships, generalizedMemberships, accounts] = await Promise.all([
    executor.select({
      id: moverProfiles.id, userId: moverProfiles.userId,
      companyName: moverProfiles.companyName, partnerStatus: moverProfiles.partnerStatus,
    }).from(moverProfiles),
    executor.select({
      id: companies.id, moverProfileId: companies.moverProfileId,
      classification: companies.classification, ownerUserId: companies.ownerUserId,
      name: companies.name, isActive: companies.isActive,
    }).from(companies),
    // Team personnel linkage is separately rolled out and is not parity evidence.
    executor.select({
      id: partnerCompanyMemberships.id, companyId: partnerCompanyMemberships.companyId,
      userId: partnerCompanyMemberships.userId, role: partnerCompanyMemberships.role,
      status: partnerCompanyMemberships.status,
    }).from(partnerCompanyMemberships),
    executor.select({
      id: companyMemberships.id, companyId: companyMemberships.companyId,
      userId: companyMemberships.userId, role: companyMemberships.role,
      status: companyMemberships.status, invitationExpiresAt: companyMemberships.invitationExpiresAt,
    }).from(companyMemberships),
    executor.select({ id: users.id }).from(users),
  ]);
  const generalizedByMover = new Map<string, string[]>();
  for (const company of generalizedCompanies) {
    if (company.moverProfileId) generalizedByMover.set(company.moverProfileId, [...(generalizedByMover.get(company.moverProfileId) || []), company.id]);
  }
  const missingGeneralizedCompanies = legacyCompanies.map((x) => x.id).filter((id) => !generalizedByMover.has(id));
  const legacyMembershipIds = new Set(legacyMemberships.map((x) => x.id));
  const generalizedMembershipIds = new Set(generalizedMemberships.map((x) => x.id));
  const missingGeneralizedMemberships = Array.from(legacyMembershipIds).filter((id) => !generalizedMembershipIds.has(id)).sort();
  // A client membership, including client access in a both-capable company,
  // intentionally has no operational partner counterpart.
  const partnerOnly = new Set(generalizedCompanies.filter(row => row.classification === "partner").map(row => row.id));
  const missingLegacyMemberships = generalizedMemberships.filter(row => partnerOnly.has(row.companyId) && !legacyMembershipIds.has(row.id)).map(row => row.id).sort();
  const ambiguousCompanies = Array.from(generalizedByMover.entries())
    .filter(([, ids]) => ids.length > 1)
    .map(([legacyCompanyId, ids]) => ({ legacyCompanyId, generalizedCompanyIds: ids.sort(), reason: "Multiple generalized companies reference one legacy mover profile" }));
  const ownerConflicts: OrganizationReconciliationReport["ownerConflicts"] = [];
  const orphanedRelationships: OrganizationReconciliationReport["orphanedRelationships"] = [];
  const accountIds = new Set(accounts.map(row => row.id));
  const companyIds = new Set(generalizedCompanies.map(row => row.id));
  for (const company of generalizedCompanies) {
    const owners = generalizedMemberships.filter(row => row.companyId === company.id && row.role === "owner" && row.status === "active");
    if (!company.ownerUserId || !owners.some(row => row.userId === company.ownerUserId))
      ownerConflicts.push({ companyId: company.id, userId: company.ownerUserId || undefined, reason: "Owner reference is missing or does not match an active owner membership" });
    if (company.moverProfileId) {
      const profile = legacyCompanies.find(row => row.id === company.moverProfileId);
      if (!profile || profile.userId !== company.ownerUserId || profile.id !== company.id)
        ownerConflicts.push({ companyId: company.id, reason: "Missing or conflicting canonical/mover owner mapping" });
      else if (profile.companyName !== company.name || (profile.partnerStatus === "suspended") === company.isActive)
        orphanedRelationships.push({ companyId: company.id, reason: "Canonical/mover name or active-state discrepancy" });
    }
  }
  for (const row of generalizedMemberships) {
    if (!companyIds.has(row.companyId) || (row.userId && !accountIds.has(row.userId)) ||
        (!row.userId && row.status !== "invited"))
      orphanedRelationships.push({ companyId: row.companyId, membershipId: row.id, userId: row.userId || undefined, reason: "Missing company/account or non-invitation without an account" });
    const mirror = legacyMemberships.find(other => other.id === row.id);
    if (mirror && (mirror.companyId !== row.companyId || mirror.userId !== row.userId || mirror.role !== row.role || mirror.status !== row.status))
      orphanedRelationships.push({ companyId: row.companyId, membershipId: row.id, userId: row.userId || undefined, reason: "Canonical and compatibility membership values disagree" });
  }
  const pendingInvitations = generalizedMemberships.filter(row => row.status === "invited").map(row => ({
    companyId: row.companyId, membershipId: row.id,
    reason: row.invitationExpiresAt && row.invitationExpiresAt < new Date() ? "Expired invitation; review or recreate explicitly" : "Pending invitation",
  }));
  return {
    generatedAt: new Date().toISOString(),
    legacyCompanies: legacyCompanies.length,
    generalizedCompanies: generalizedCompanies.length,
    missingGeneralizedCompanies: missingGeneralizedCompanies.sort(),
    missingGeneralizedMemberships,
    missingLegacyMemberships,
    ambiguousCompanies,
    parity: missingGeneralizedCompanies.length || missingGeneralizedMemberships.length || missingLegacyMemberships.length || ambiguousCompanies.length || ownerConflicts.length || orphanedRelationships.length ? "review" : "ok",
    readOnly: true,
    ownerConflicts, orphanedRelationships, pendingInvitations,
  };
}