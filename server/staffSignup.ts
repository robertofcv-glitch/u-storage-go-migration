import type { Request, Response } from "express";
import { clerkClient } from "@clerk/express";
import { and, eq, inArray, ne } from "drizzle-orm";
import { authIdentities, existingStaffSignupExemptions, userRoles, companyMemberships, companies } from "@shared/schema";
import { getAccountDatabase } from "./db";

export type StaffSignInEvidence = {
  id: string;
  passwordEnabled?: boolean;
  primaryEmailAddressId: string | null;
  emailAddresses: Array<{ id: string; emailAddress: string; verification: { status: string } | null }>;
  externalAccounts?: Array<{ provider: string; emailAddress: string; verification: { status: string } | null }>;
};

/** Only backend Clerk evidence counts. A verified Google identity must match
 * the verified primary address; email codes, metadata and other providers do
 * not satisfy the owner-approved staff credential policy. This grants no role. */
export function hasStaffSignInCredential(provider: StaffSignInEvidence): boolean {
  const primary = provider.emailAddresses.find(email => email.id === provider.primaryEmailAddressId);
  if (primary?.verification?.status !== "verified") return false;
  if (provider.passwordEnabled === true) return true;
  return provider.externalAccounts?.some(account =>
    ["google", "oauth_google"].includes(account.provider) &&
    account.verification?.status === "verified" &&
    account.emailAddress.trim().toLowerCase() === primary.emailAddress.trim().toLowerCase(),
  ) === true;
}

export async function staffSignupReady(userId: string, providerEvidence?: StaffSignInEvidence): Promise<boolean> {
  const db = getAccountDatabase();
  const [existing] = await db.select().from(existingStaffSignupExemptions)
    .where(eq(existingStaffSignupExemptions.userId, userId));
  if (existing) return true;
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
    code: "STAFF_SIGNUP_REQUIRED", completionUrl: "/account",
    message: req.get("accept-language")?.startsWith("en")
      ? "Partners and admins must use verified Google sign-in or a password. Full onboarding and access approval are still required."
      : "Socios y administradores deben usar Google con correo verificado o una contraseña. El registro completo y la aprobación de acceso siguen siendo obligatorios.",
  });
}

/** Returns false only after writing an explicit error response. */
export async function requireCompletedStaffSignup(req: Request, res: Response, userId: string) {
  if (await staffSignupReady(userId)) return true;
  staffSignupResponse(req, res);
  return false;
}
