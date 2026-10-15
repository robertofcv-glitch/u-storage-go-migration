import type { Request, Response } from "express";
import { clerkClient } from "@clerk/express";
import { and, eq, inArray, ne } from "drizzle-orm";
import { authIdentities, existingStaffSignupExemptions, userRoles, companyMemberships, companies } from "@shared/schema";
import { getAccountDatabase } from "./db";

/** Provider evidence only. Browser metadata and local legacy password hashes
 * are never evidence of a completed Clerk password setup. */
export async function staffSignupReady(userId: string, providerPasswordEnabled?: boolean): Promise<boolean> {
  const db = getAccountDatabase();
  const [existing] = await db.select().from(existingStaffSignupExemptions)
    .where(eq(existingStaffSignupExemptions.userId, userId));
  if (existing) return true;
  if (providerPasswordEnabled !== undefined) return providerPasswordEnabled === true;
  const [identity] = await db.select().from(authIdentities).where(eq(authIdentities.userId, userId));
  if (!identity) return false;
  const provider = await clerkClient.users.getUser(identity.subject);
  return provider.id === identity.subject && provider.passwordEnabled === true;
}

export async function hasStaffPrivileges(userId: string): Promise<boolean> {
  const db = getAccountDatabase();
  const [role] = await db.select({ id: userRoles.id }).from(userRoles)
    .where(and(eq(userRoles.userId, userId), eq(userRoles.isActive, true), ne(userRoles.role, "client"))).limit(1);
  if (role) return true;
  const [membership] = await db.select({ id: companyMemberships.id }).from(companyMemberships)
    .innerJoin(companies, eq(companies.id, companyMemberships.companyId))
    .where(and(eq(companyMemberships.userId, userId), eq(companyMemberships.status, "active"),
      inArray(companies.classification, ["partner", "both"]))).limit(1);
  return Boolean(membership);
}

export function staffSignupResponse(req: Request, res: Response) {
  return res.status(403).json({
    code: "STAFF_SIGNUP_REQUIRED", completionUrl: "/account",
    message: req.get("accept-language")?.startsWith("en")
      ? "Partners and admins must set a Clerk password and complete full onboarding before receiving access."
      : "Socios y administradores deben configurar una contraseña en Clerk y completar el registro antes de obtener acceso.",
  });
}

/** Returns false only after writing an explicit error response. */
export async function requireCompletedStaffSignup(req: Request, res: Response, userId: string) {
  if (await staffSignupReady(userId)) return true;
  staffSignupResponse(req, res);
  return false;
}
