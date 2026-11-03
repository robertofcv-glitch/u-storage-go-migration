import type { Request, Response, NextFunction } from "express";
import { and, asc, eq, or, notInArray, inArray, sql, isNull } from "drizzle-orm";
import { db } from "./db";
import { moverProfiles, partnerCompanyMemberships, companyMemberships, companies, users, userRoles, COMPANY_MEMBER_ROLES, COMPANY_MEMBER_STATUSES } from "@shared/schema";
import { getActiveUserId } from "./authMiddleware";
import { partnerPermissionsForRole, partnerProfileAccessRevoked, type PartnerPermission } from "@shared/partnerAccess";
import { partnerMembershipAccountColumns } from "./accountSchemaContract";

export type CompanyPermission = PartnerPermission;

export function permissionsForRole(role: string): CompanyPermission[] {
  return partnerPermissionsForRole(role);
}

export async function hasRevokedPartnerProfile(userId: string, executor: Pick<typeof db, "select"> = db, lock = false) {
  const query = executor.select().from(userRoles).where(eq(userRoles.userId, userId));
  const roles = lock ? await query.for("share") : await query;
  return partnerProfileAccessRevoked(roles);
}

export async function getCompanyMemberships(userId: string) {
  if (await hasRevokedPartnerProfile(userId)) return [];
  return eligibleMemberships(userId);
}

/** Bulk identity projections use the same live company rules as authorization. */
export async function eligibleMoverUserIds() {
  const rows = await eligibleMemberships();
  return new Set(rows.map(row => row.membership.userId!));
}

function eligibleMemberships(userId?: string) {
  return db.select({ company: moverProfiles, membership: partnerMembershipAccountColumns })
    .from(partnerCompanyMemberships)
    .innerJoin(moverProfiles, eq(partnerCompanyMemberships.companyId, moverProfiles.id))
    .innerJoin(companies, eq(companies.id, moverProfiles.id))
    .innerJoin(users, eq(users.id, partnerCompanyMemberships.userId))
    .leftJoin(companyMemberships, and(eq(companyMemberships.companyId, companies.id), eq(companyMemberships.userId, users.id)))
    .where(and(
      userId ? eq(partnerCompanyMemberships.userId, userId) : undefined,
      eq(companies.moverProfileId, moverProfiles.id),
      or(isNull(companyMemberships.id), and(eq(companyMemberships.status, "active"), eq(companyMemberships.role, partnerCompanyMemberships.role))),
      // Historical inactive profile rows remain explicit suspensions. Ordinary
      // relationship removal never writes such a row.
      sql`(NOT EXISTS (SELECT 1 FROM user_roles denied WHERE denied.user_id = ${users.id}
        AND denied.role = 'mover' AND denied.is_active IS NOT TRUE)
        OR EXISTS (SELECT 1 FROM user_roles allowed WHERE allowed.user_id = ${users.id}
          AND allowed.role IN ('mover', 'admin') AND allowed.is_active = true))`,
      eq(users.isActive, true),
      eq(partnerCompanyMemberships.status, COMPANY_MEMBER_STATUSES.ACTIVE),
      inArray(partnerCompanyMemberships.role, Object.values(COMPANY_MEMBER_ROLES)),
      eq(companies.isActive, true),
      inArray(moverProfiles.partnerStatus, ["pending", "documents_review", "approved", "active", "applied", "under_review"]),
      or(eq(companies.classification, "partner"), eq(companies.classification, "both")),
    ))
    .orderBy(asc(partnerCompanyMemberships.invitedAt));
}

export async function resolveActiveCompany(req: Request) {
  const userId = getActiveUserId(req);
  if (!userId) return undefined;
  const memberships = await getCompanyMemberships(userId);
  if (!memberships.length) return undefined;
  const selected = requestedPartnerCompany(req) || (req as any).session?.activePartnerCompanyId;
  // A revoked selected company must not silently resolve to another company.
  return selected ? memberships.find(x => x.company.id === selected) : memberships[0];
}

/** Explicit request scope wins over a session shared by multiple tabs. */
export function requestedPartnerCompany(req: Request): string | undefined {
  return req.get?.("X-Partner-Company") ||
    (typeof req.query?.partnerCompany === "string" ? req.query.partnerCompany : undefined) ||
    (typeof req.body?.expectedCompanyId === "string" ? req.body.expectedCompanyId : undefined);
}

export function requireCompanyPermission(permission: CompanyPermission) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const active = await resolveActiveCompany(req);
      if (!active) return res.status(403).json({ message: "An active company membership is required" });
      if (req.method !== "GET" && req.body?.expectedCompanyId && req.body.expectedCompanyId !== active.company.id)
        return res.status(409).json({ message: "Active company changed. Reopen this editor." });
      if (["suspended", "inactive", "deactivated"].includes(active.company.partnerStatus || "")) {
        return res.status(403).json({ message: "This company is not active" });
      }
      const operatingOverride = active.company.partnerStatus === "active" && active.company.operatingToolsOverride === true;
      if (!operatingOverride && ["own:read", "assigned-jobs:read"].includes(permission) && active.company.partnerStatus !== "active")
        return res.status(403).json({ message: "Operational access requires an active approved company" });
      if (!operatingOverride && ["pending", "documents_review", "approved", "applied", "under_review"].includes(active.company.partnerStatus || "") &&
          !["company:read", "company:manage"].includes(permission)) {
        return res.status(403).json({ message: "This company must be approved before using operational tools" });
      }
      if (!operatingOverride && ["fleet:manage", "availability:manage", "dispatch:manage", "own:read", "assigned-jobs:read"].includes(permission) &&
          active.company.onboardingComplete !== true) {
        return res.status(403).json({ message: "Complete the company onboarding profile before using operational tools" });
      }
      const allowed = permissionsForRole(active.membership.role).includes(permission);
      if (!allowed) return res.status(403).json({ message: "Insufficient company permissions" });
      (req as any).company = active.company;
      (req as any).companyMembership = active.membership;
      (req as any).companyPermissions = permissionsForRole(active.membership.role);
      next();
    } catch (error) {
      console.error("Company authorization error:", error);
      res.status(500).json({ message: "Company authorization failed" });
    }
  };
}

export function companyPermission(role: string, permission: CompanyPermission) {
  return permissionsForRole(role).includes(permission);
}

export const companyRoles = COMPANY_MEMBER_ROLES;
export const companyStatuses = COMPANY_MEMBER_STATUSES;