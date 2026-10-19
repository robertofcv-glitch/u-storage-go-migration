import type { Request, Response } from "express";
import { clerkClient } from "@clerk/express";
import { and, eq, inArray, ne } from "drizzle-orm";
import { authIdentities, userRoles, companyMemberships, companies } from "@shared/schema";
import { getAccountDatabase } from "./db";

export type StaffSignInEvidence = {
  id: string;
  passwordEnabled?: boolean;
  primaryEmailAddressId: string | null;
  emailAddresses: Array<{ id: string; emailAddress: string; verification: { status: string } | null }>;
  externalAccounts?: Array<{ provider: string; emailAddress: string; verification: { status: string } | null }>;
};

/** Clerk authenticates identity; the app owns approval and roles. Do not
 * impose a second password, OAuth-link or profile-completion requirement. */
export function hasStaffSignInCredential(provider: StaffSignInEvidence): boolean {
  const primary = provider.emailAddresses.find(email => email.id === provider.primaryEmailAddressId);
  return !!primary?.emailAddress && primary.verification?.status === "verified";
}

export async function staffSignupReady(userId: string, providerEvidence?: StaffSignInEvidence): Promise<boolean> {
  const db = getAccountDatabase();
  const [identity] = await db.select().from(authIdentities).where(eq(authIdentities.userId, userId));
  if (!identity) return false;
  const provider = providerEvidence ?? await clerkClient.users.getUser(identity.subject);
  return provider.id === identity.subject && hasStaffSignInCredential(provider);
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
    code: "VERIFIED_SIGNIN_REQUIRED", completionUrl: "/sign-in",
    message: req.get("accept-language")?.startsWith("en")
      ? "Sign in with a verified email. Staff access approval and role permissions are managed by the app."
      : "Inicia sesión con tu correo verificado. La aprobación de acceso y los permisos se administran en la aplicación.",
  });
}

/** Returns false only after writing an explicit error response. */
export async function requireCompletedStaffSignup(req: Request, res: Response, userId: string) {
  if (await staffSignupReady(userId)) return true;
  staffSignupResponse(req, res);
  return false;
}
