import { getTableConfig } from "drizzle-orm/pg-core";
import {
  users, userRoles, adminPermissions, sessions, authIdentities, initialAdminClaims,
  platformRoles, platformRoleModules, moverProfiles, companies, companyMemberships,
  partnerCompanyMemberships, existingStaffSignupExemptions,
} from "@shared/schema";

// Account loading / authorization must not expand its SQL projection whenever
// an unrelated partner-team feature adds a column. Never invent personnel
// bindings or weaken role/status checks to work around an uninstalled feature.
export const partnerMembershipAccountColumns = {
  id: partnerCompanyMemberships.id,
  companyId: partnerCompanyMemberships.companyId,
  userId: partnerCompanyMemberships.userId,
  invitedEmail: partnerCompanyMemberships.invitedEmail,
  role: partnerCompanyMemberships.role,
  status: partnerCompanyMemberships.status,
  invitationTokenHash: partnerCompanyMemberships.invitationTokenHash,
  invitationExpiresAt: partnerCompanyMemberships.invitationExpiresAt,
  invitedAt: partnerCompanyMemberships.invitedAt,
  acceptedAt: partnerCompanyMemberships.acceptedAt,
  invitedBy: partnerCompanyMemberships.invitedBy,
  updatedBy: partnerCompanyMemberships.updatedBy,
  updatedAt: partnerCompanyMemberships.updatedAt,
};
const definitions = [
  users, userRoles, adminPermissions, sessions, authIdentities, initialAdminClaims,
  platformRoles, platformRoleModules, moverProfiles, companies, companyMemberships,
  partnerCompanyMemberships, existingStaffSignupExemptions,
].map(getTableConfig);
const partnerFields = new Set(Object.values(partnerMembershipAccountColumns).map(column => column.name));
export const accountSchemaDefinitions = definitions.map(table => table.name === "partner_company_memberships"
  ? { ...table, columns: table.columns.filter(column => partnerFields.has(column.name)) }
  : table);

// Authored schema metadata only, not identifiers extracted from SQL errors.
export const accountSchemaLogIdentifiers = new Set(definitions.flatMap(table => [
  table.name, ...table.columns.map(column => `${table.name}.${column.name}`),
]));
