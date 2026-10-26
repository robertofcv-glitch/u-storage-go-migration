import { and, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "../db";
import { companyMemberships, users } from "@shared/schema";
import { eligibleMoverOwner } from "./adminMoverCreation";

/** Company-access search, not a public account directory. Call only after authorization. */
export async function companyMemberOptions(companyId: string, input: unknown) {
  const term = typeof input === "string" ? input.trim().slice(0, 100) : "";
  if (term.length < 2) return { users: [], emailExists: false };
  const exact = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(term)
    ? await db.select({ id: users.id }).from(users).where(and(eligibleMoverOwner(), sql`lower(${users.email})=lower(${term})`)).limit(1) : [];
  const pattern = `%${term.replace(/[\\%_]/g, "\\$&")}%`;
  return { emailExists: exact.length > 0, users: await db.select({ id: users.id, fullName: users.fullName,
    firstName: users.firstName, lastName: users.lastName, email: users.email })
    .from(users).where(and(eligibleMoverOwner(),
      or(ilike(users.fullName, pattern), ilike(users.email, pattern),
        ilike(sql`concat_ws(' ', ${users.firstName}, ${users.lastName})`, pattern)),
      sql`NOT EXISTS (SELECT 1 FROM ${companyMemberships} m
        WHERE m.company_id = ${companyId} AND (m.user_id = ${users.id}
          OR lower(m.invited_email) = lower(${users.email})))`,
    )).orderBy(sql`CASE WHEN lower(${users.email})=lower(${term}) THEN 0 ELSE 1 END`, users.fullName, users.email, users.id).limit(20) };
}
