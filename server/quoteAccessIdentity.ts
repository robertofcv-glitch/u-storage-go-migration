import type { RequestHandler } from "express";
import { createHmac } from "node:crypto";
import { clerkClient } from "@clerk/express";
import { eq, lt, sql } from "drizzle-orm";
import { quoteAccessRateLimits } from "@shared/schema";
import { quoteAccessCopy, quoteAccessRequestSchema } from "@shared/quoteSubmission";
import { db } from "./db";

const windowMs = 15 * 60_000;
const providerCodes = (error: unknown) =>
  (error as { errors?: Array<{ code?: string }> })?.errors?.map(item => item.code || "") || [];

/** Persistent, atomic limits shared by workers. Never retain raw email/IP. */
export async function allowQuoteIdentityRequest(email: string, ip: string, now = new Date()) {
  if (!process.env.SESSION_SECRET) throw new Error("QUOTE_ACCESS_LIMITER_UNAVAILABLE");
  const key = (kind: string, value: string) =>
    createHmac("sha256", process.env.SESSION_SECRET!).update(`${kind}:${value}`).digest("hex");
  const buckets = [
    { key: key("quote-email", email), max: 5, cooldown: 60_000 },
    { key: key("quote-ip", ip), max: 20, cooldown: 0 },
  ].sort((a, b) => a.key.localeCompare(b.key));
  return db.transaction(async tx => {
    // Stable ordering avoids deadlocks when requests share just one bucket.
    for (const bucket of buckets) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${bucket.key}, 0))`);
    const updates = [];
    for (const bucket of buckets) {
      const [row] = await tx.select().from(quoteAccessRateLimits).where(eq(quoteAccessRateLimits.key, bucket.key));
      const active = row && now.getTime() - row.windowStartedAt.getTime() < windowMs;
      if (row && now.getTime() - row.lastAttemptAt.getTime() < bucket.cooldown) return false;
      if (active && row.attempts >= bucket.max) return false;
      updates.push({
        key: bucket.key,
        windowStartedAt: active ? row.windowStartedAt : now,
        lastAttemptAt: now, attempts: active ? row.attempts + 1 : 1,
      });
    }
    for (const update of updates) await tx.insert(quoteAccessRateLimits).values(update)
      .onConflictDoUpdate({ target: quoteAccessRateLimits.key, set: update });
    await tx.delete(quoteAccessRateLimits).where(lt(quoteAccessRateLimits.windowStartedAt, new Date(now.getTime() - 86_400_000)));
    return true;
  });
}

/**
 * Creates no local user, ownership or role. The reserved provider email is
 * explicitly UNVERIFIED; Clerk's normal email-code sign-in must prove control.
 * No quote lookup occurs here, so this route cannot reveal quote existence.
 */
export const prepareQuoteIdentity: RequestHandler = async (req, res) => {
  const copy = quoteAccessCopy[req.get("accept-language")?.startsWith("en") ? "en" : "es"];
  res.set("Cache-Control", "no-store");
  const parsed = quoteAccessRequestSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: copy.denied }); return; }
  try {
    if (!await allowQuoteIdentityRequest(parsed.data.email, req.ip || req.socket.remoteAddress || "unknown")) {
      res.set("Retry-After", "60").status(429).json({ message: copy.throttled }); return;
    }
    const existing = await clerkClient.users.getUserList({ emailAddress: [parsed.data.email], limit: 1 });
    if (!existing.data.length) {
      try {
        await clerkClient.users.createUser({
          emailAddress: [parsed.data.email],
          emailAddressIdentificationStatus: ["reserved"],
          skipPasswordRequirement: true,
        });
      } catch (error) {
        // A concurrent normal Clerk signup may have won. Never modify it.
        const codes = providerCodes(error);
        if (!codes.some(code => ["form_identifier_exists", "email_address_exists"].includes(code))) throw error;
        const winner = await clerkClient.users.getUserList({ emailAddress: [parsed.data.email], limit: 1 });
        if (!winner.data.length) throw error;
      }
    }
    res.json({ ok: true });
  } catch (error) {
    if (providerCodes(error).some(code => /rate|too_many/.test(code))) {
      res.set("Retry-After", "60").status(429).json({ message: copy.throttled }); return;
    }
    res.status(503).json({ message: copy.unavailable });
  }
};
