import { and, eq, isNull, sql } from "drizzle-orm";
import { users, userRoles, authIdentities, adminPermissions, moverProfiles, companyMemberships,
  partnerCompanyMemberships, clientProspects, quoteProspects, quoteClientIntakes, guestQuoteSubmissions, customerCommercialContacts, type Quote } from "@shared/schema";
import { quoteContactEmailSchema } from "@shared/quoteSubmission";
import type { db } from "../db";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac } from "node:crypto";
import type { RequestHandler } from "express";
import { quoteAccessRateLimits } from "@shared/schema";
import { lockAccountEmail, accountEmailCandidates } from "../accountEmail";
import { isSupportedAccountEmail, normalizeAccountEmail } from "@shared/accountEmail";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const intakeContext = new AsyncLocalStorage<{ guest: boolean; ip: string }>();
export const prospectIntakeContext: RequestHandler = (req, _res, next) =>
  intakeContext.run({ guest: !(req as any).clerkLocalUserId, ip: req.ip || req.socket.remoteAddress || "unknown" }, next);
async function allocateBudget(tx: Transaction) {
  const context = intakeContext.getStore();
  if (!context?.guest) return;
  if (!process.env.SESSION_SECRET) throw new Error("Prospect allocation limiter unavailable");
  const key = createHmac("sha256", process.env.SESSION_SECRET).update(`prospect-intake:${context.ip}`).digest("hex");
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
  const [row] = await tx.select().from(quoteAccessRateLimits).where(eq(quoteAccessRateLimits.key, key));
  const now = new Date();
  const active = row && now.getTime() - row.windowStartedAt.getTime() < 15 * 60_000;
  if (active && row.attempts >= 40) throw Object.assign(new Error("Contact capture temporarily unavailable"), { status: 429 });
  const update = { key, windowStartedAt: active ? row.windowStartedAt : now, lastAttemptAt: now, attempts: active ? row.attempts + 1 : 1 };
  await tx.insert(quoteAccessRateLimits).values(update).onConflictDoUpdate({ target: quoteAccessRateLimits.key, set: update });
}
export function prospectContact(contact: { contactEmail?: string | null; contactPhone?: string | null }) {
  const parsed = quoteContactEmailSchema.safeParse(contact.contactEmail);
  const digits = (contact.contactPhone || "").slice(0, 100).replace(/\D/g, "");
  return { email: parsed.success ? parsed.data : null,
    phone: digits.length >= 10 && digits.length <= 15 ? digits : null };
}
export async function lockProspectEmail(tx: Transaction, email: string) {
  // Shared with Clerk provisioning, including a signup racing the first intake.
  await lockAccountEmail(tx, email);
}
export async function eligibleUnclaimedProspect(tx: Transaction, userId: string, email: string | null) {
  const [profile] = await tx.select().from(clientProspects).where(eq(clientProspects.userId, userId)).for("update");
  const [user] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
  if (!profile || profile.source !== "quote_intake_v1" || profile.state !== "unclaimed" ||
      profile.email !== email || !user?.isActive || user.userType !== "client" || user.password ||
      (user.email?.trim().toLowerCase() || null) !== email) return false;
  const roles = await tx.select().from(userRoles).where(eq(userRoles.userId, userId));
  // Even inactive privileged grants/history require review.
  if (roles.some(r => r.role !== "client") || !roles.some(r => r.role === "client" && r.isActive)) return false;
  for (const [table, column] of [
    [authIdentities, authIdentities.userId], [adminPermissions, adminPermissions.userId],
    [moverProfiles, moverProfiles.userId], [companyMemberships, companyMemberships.userId],
    [partnerCompanyMemberships, partnerCompanyMemberships.userId],
  ] as const) {
    if ((await tx.select({ id: column }).from(table).where(eq(column, userId)).limit(1)).length) return false;
  }
  return true;
}

/**
 * Runs within the quote transaction and its existing write scope. No provider,
 * company, invitation, workflow or ownership changes occur here.
 * Snapshot corrections allocate/reuse a different prospect; they never mutate
 * another intake's user, even when the prior profile is still unclaimed.
 */
export async function captureQuoteProspect(tx: Transaction, quote: Quote, previous?: Quote) {
  if (previous && !previous.isPartial) return;
  if (previous) {
    const [intake] = await tx.select().from(quoteClientIntakes).where(eq(quoteClientIntakes.quoteId, quote.id));
    if (!intake) return; // Historical draft edits are not a backfill or new-intake proof.
  } else {
    await tx.insert(quoteClientIntakes).values({ quoteId: quote.id });
  }
  const { email, phone } = prospectContact(quote);
  const unsupportedAccountEmail = typeof quote.contactEmail === "string" && !isSupportedAccountEmail(quote.contactEmail);
  const [prior] = await tx.select().from(quoteProspects).where(eq(quoteProspects.quoteId, quote.id));
  if (prior && prior.email === email && prior.phone === phone) return;
  if (!email && !phone) {
    if (prior) await tx.delete(quoteProspects).where(eq(quoteProspects.quoteId, quote.id));
    return;
  }
  // Phone first consistently; Clerk only locks email, so cannot invert the order.
  if (phone) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`prospect-phone:${phone}`}))`);
  if (email) await lockProspectEmail(tx, email);
  let userId: string | undefined;
  let review = false;
  const selectedProspectId = quote.quoteOrigin === "assisted" && quote.actingEmployeeId ? quote.leadCustomerId : null;
  if (quote.userId || selectedProspectId) {
    // This is already authorized ownership, not ownership inferred from contact.
    // An explicit staff customer selection may associate an existing profile,
    // including a shared phone, but still never sets quote.userId.
    userId = quote.userId || selectedProspectId!;
    if (!quote.userId) {
      const [selected] = await tx.select().from(users).where(eq(users.id, userId));
      review = !selected || (email !== (selected.email?.trim().toLowerCase() || null));
    }
  } else {
    const emailUsers = email ? await accountEmailCandidates(tx, email) : [];
    const phoneUsers = phone ? await tx.select().from(users)
      .where(sql`regexp_replace(coalesce(${users.phone}, ''), '[^0-9]', '', 'g') = ${phone}`).limit(3) : [];
    const verified = emailUsers.length === 1 && emailUsers[0].isActive && emailUsers[0].userType === "client"
      ? await tx.select().from(authIdentities).where(eq(authIdentities.userId, emailUsers[0].id)) : [];
    const roles = verified.length ? await tx.select().from(userRoles).where(eq(userRoles.userId, emailUsers[0].id)) : [];
    if (!unsupportedAccountEmail && verified.length === 1 && roles.length && roles.every(r => r.role === "client") &&
        (!phone || !emailUsers[0].phone || prospectContact({ contactPhone: emailUsers[0].phone }).phone === phone) &&
        phoneUsers.every(u => u.id === emailUsers[0].id)) {
      userId = emailUsers[0].id;
    } else if (!unsupportedAccountEmail && emailUsers.length === 1 && await eligibleUnclaimedProspect(tx, emailUsers[0].id, email) &&
        (!phone || !emailUsers[0].phone || prospectContact({ contactPhone: emailUsers[0].phone }).phone === phone) &&
        phoneUsers.every(u => u.id === emailUsers[0].id)) {
      userId = emailUsers[0].id;
    } else if (!unsupportedAccountEmail && !email && phoneUsers.length === 1 &&
        await eligibleUnclaimedProspect(tx, phoneUsers[0].id, null)) {
      userId = phoneUsers[0].id;
    } else {
      review = emailUsers.length > 0 || phoneUsers.length > 0 || unsupportedAccountEmail;
      const [reviewCandidate] = review ? await tx.select().from(clientProspects).where(and(
        eq(clientProspects.state, "review"), eq(clientProspects.source, "quote_intake_v1"),
        email ? eq(clientProspects.email, email) : isNull(clientProspects.email),
        phone ? eq(clientProspects.phone, phone) : isNull(clientProspects.phone),
      )).limit(1) : [];
      if (reviewCandidate) userId = reviewCandidate.userId;
      else {
        await allocateBudget(tx);
        // Conflicts keep genuine submitted contacts in explicit review metadata;
        // no fake email, overwrite or merge of an existing account.
        const [user] = await tx.insert(users).values({
          email: review ? null : email, phone, fullName: quote.contactName?.slice(0, 300) || null,
          userType: "client", password: null,
        }).returning();
        userId = user.id;
        await tx.insert(userRoles).values({ userId, role: "client" });
        await tx.insert(clientProspects).values({
          userId, state: review ? "review" : "unclaimed", source: "quote_intake_v1", email, phone,
        });
      }
    }
  }
  await tx.insert(quoteProspects).values({
    quoteId: quote.id, userId, state: review ? "review" : "associated", email, phone,
  }).onConflictDoUpdate({ target: quoteProspects.quoteId, set: { userId, state: review ? "review" : "associated", email, phone } });
}

/** Only a newly finalized, explicitly associated intake can opt into the
 * existing verified reference flow. Never call as a historical backfill. */
export async function registerProspectReturn(tx: Transaction, quote: Quote) {
  if (quote.isPartial || quote.userId) return;
  const [intake] = await tx.select().from(quoteClientIntakes).where(eq(quoteClientIntakes.quoteId, quote.id));
  if (!intake) return;
  const [link] = await tx.select().from(quoteProspects).where(eq(quoteProspects.quoteId, quote.id));
  if (!link?.email || link.state !== "associated") return;
  const [profile] = await tx.select().from(clientProspects).where(eq(clientProspects.userId, link.userId));
  if (profile) {
    if (profile.source !== "quote_intake_v1" || profile.state === "review" || profile.email !== link.email) return;
  } else {
    const [identity] = await tx.select().from(authIdentities).where(eq(authIdentities.userId, link.userId));
    if (!identity || identity.initialVerifiedEmail !== link.email) return;
  }
  await tx.insert(guestQuoteSubmissions).values({ quoteId: quote.id, contactEmail: link.email }).onConflictDoNothing();
}

export async function prospectAdminMetadata(database: typeof db) {
  const installed = await database.execute(sql`SELECT to_regclass('public.client_prospects') IS NOT NULL AS ready`);
  const profiles = installed.rows[0]?.ready ? await database.select().from(clientProspects) : [];
  const identities = await database.select({ userId: authIdentities.userId }).from(authIdentities);
  const accounts = await database.select({ id: users.id, email: users.email }).from(users);
  const groups = new Map<string, string[]>(), unsupported = new Set<string>();
  for (const account of accounts) {
    if (account.email == null) continue;
    const key = normalizeAccountEmail(account.email);
    groups.set(key, [...(groups.get(key) || []), account.id]);
    if (!isSupportedAccountEmail(account.email)) unsupported.add(account.id);
  }
  const conflicted = new Set([...groups.values()].filter(ids => ids.length > 1).flat());
  const verified = new Set(identities.map(row => row.userId));
  const profilesById = new Map(profiles.map(row => [row.userId, row]));
  const contactReady = await database.execute(sql`SELECT to_regclass('public.customer_commercial_contacts') IS NOT NULL AS ready`);
  const commercial = new Map((contactReady.rows[0]?.ready ? await database.select().from(customerCommercialContacts) : [])
    .map(row => [row.userId, row]));
  return (userId: string) => {
    const profile = profilesById.get(userId);
    return { clientAccessState: verified.has(userId) ? "verified" : profile?.state === "unclaimed" ? "unclaimed" : "review",
      accountEmailConflict: conflicted.has(userId),
      accountEmailUnsupported: unsupported.has(userId),
      identityMetadataAvailable: Boolean(installed.rows[0]?.ready),
      commercialContact: commercial.get(userId) ? {
        name: commercial.get(userId)!.contactName, email: commercial.get(userId)!.contactEmail,
        phone: commercial.get(userId)!.contactPhone,
      } : null,
      intakeEmail: profile?.email, intakePhone: profile?.phone };
  };
}
