/** Canonical, transport-safe organization contracts shared by server guards and consumers. */
export type OrganizationClassification = "client" | "partner" | "both";
export type OrganizationStatus = "active" | "suspended" | "inactive" | "pending" | "documents_review";
export type OrganizationMembershipRole = "owner" | "admin" | "operative" | "dispatcher" | "fleet_manager" | "accountant" | "member" | "viewer";
export type OrganizationMembershipStatus = "invited" | "active" | "suspended" | "revoked";

/** Capabilities are not exclusive types; "both" keeps one durable identity. */
export const clientCapable = (classification: string) => classification === "client" || classification === "both";
export const moverCapable = (classification: string) => classification === "partner" || classification === "both";

/** Assignable access presets; historical operational roles are preserved, not reissued. */
export const organizationMembershipRoles = (classification: string): string[] =>
  classification === "client" ? ["admin", "member", "viewer"] :
    classification === "both" ? ["admin", "operative", "member", "viewer"] : ["admin", "operative"];

export function organizationRoleLabel(role: string, es = true): string {
  const labels: Record<string, [string, string]> = {
    owner: ["Propietario", "Owner"], admin: ["Administrador", "Administrator"],
    operative: ["Operativo", "Operative"], member: ["Miembro", "Member"], viewer: ["Lectura", "Viewer"],
    dispatcher: ["Despacho (heredado)", "Dispatcher (legacy)"],
    fleet_manager: ["Flota (heredado)", "Fleet manager (legacy)"], accountant: ["Contabilidad (heredado)", "Accountant (legacy)"],
  };
  return labels[role]?.[es ? 0 : 1] || role.replaceAll("_", " ");
}

export interface CanonicalOrganization {
  id: string;
  name: string;
  classification: OrganizationClassification;
  status: OrganizationStatus;
  ownerUserId: string | null;
  moverProfileId: string | null;
  memberCount: number;
  /** Present only on existing authorized administration projections. */
  owner?: { id: string; fullName: string | null; firstName: string | null; lastName: string | null; email: string | null } | null;
  accountSearch?: string;
}

export interface CanonicalOrganizationMembership {
  id: string;
  organizationId: string;
  userId: string | null;
  invitedEmail: string | null;
  role: OrganizationMembershipRole;
  status: OrganizationMembershipStatus;
}

export interface OrganizationImpactPreview {
  subject: "company" | "user";
  subjectId: string;
  operation: "suspend" | "reactivate" | "delete";
  affectedMemberships: number;
  affectedUsers: number;
  affectedQuotes: number;
  warnings: string[];
  destructive: boolean;
}