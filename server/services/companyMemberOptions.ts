import { and, ilike, or, sql } from "drizzle-orm";
import { db } from "../db";
import { users } from "@shared/schema";
import { eligibleMoverOwner } from "./adminMoverCreation";

/** Company-access search, not a public account directory. Call only after authorization. */
export async function companyMemberOptions(companyId: string, input: unknown, after?: unknown) {
  const term = typeof input === "string" ? input.trim().slice(0, 100) : "";
  const cursor = typeof after === "string" ? after.slice(0, 100) : "";
  const exact = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(term)
    ? await db.select({ id: users.id }).from(users).where(sql`lower(${users.email})=lower(${term})`).limit(1) : [];
  const pattern = `%${term.replace(/[\\%_]/g, "\\$&")}%`;
  const rows = await db.select({ id: users.id, fullName: users.fullName,
    firstName: users.firstName, lastName: users.lastName, email: users.email,
    associationStatus: sql<string | null>`(SELECT CASE WHEN m.status IN ('invited','pending') THEN 'invited' ELSE 'member' END
      FROM (
        SELECT id,status FROM company_memberships WHERE company_id=${companyId}
          AND (user_id="users"."id" OR lower(invited_email)=lower("users"."email"))
        UNION ALL
        SELECT id,status FROM partner_company_memberships WHERE company_id=${companyId}
          AND (user_id="users"."id" OR lower(invited_email)=lower("users"."email"))
      ) m
      ORDER BY m.id LIMIT 1)` })
    .from(users).where(and(eligibleMoverOwner(),
      or(ilike(users.fullName, pattern), ilike(users.email, pattern),
        ilike(sql`concat_ws(' ', ${users.firstName}, ${users.lastName})`, pattern)),
      cursor ? sql`${users.id} > ${cursor}` : undefined,
    )).orderBy(users.id).limit(21);
  return { emailExists: exact.length > 0, users: rows.slice(0, 20),
    nextCursor: rows.length > 20 ? rows[19].id : null };
}
