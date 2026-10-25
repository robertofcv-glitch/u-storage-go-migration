/** Canonical, transport-safe organization contracts shared by server guards and consumers. */
export type OrganizationClassification = "client" | "partner" | "both";
export type OrganizationStatus = "active" | "suspended" | "inactive" | "pending" | "documents_review";
export type OrganizationMembershipRole = "owner" | "admin" | "operative" | "dispatcher" | "fleet_manager" | "accountant" | "member" | "viewer";
export type OrganizationMembershipStatus = "invited" | "active" | "suspended" | "revoked";

/** Capabilities are not exclusive types; "both" keeps one durable identity. */
export const clientCapable = (classification: string) => classification === "client" || classification === "both";
export const moverCapable = (classification: string) => classification === "partner" || classification === "both";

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