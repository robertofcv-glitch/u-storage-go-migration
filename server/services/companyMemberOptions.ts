import { and, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "../db";
import { users } from "@shared/schema";
import { eligibleMoverOwner, eligibleOrganizationAccount } from "./adminMoverCreation";

/** Company-access search, not a public account directory. Call only after authorization. */
export async function companyMemberOptions(companyId: string, input: unknown, after?: unknown) {
  const term = typeof input === "string" ? input.trim().slice(0, 100) : "";
  const cursor = typeof after === "string" ? after.slice(0, 100) : "";
  const associationStatus = sql<string | null>`(SELECT CASE WHEN m.status IN ('invited','pending') THEN 'invited' ELSE 'member' END
      FROM (
        SELECT id,status FROM company_memberships WHERE company_id=${companyId}
          AND (user_id="users"."id" OR lower(invited_email)=lower("users"."email"))
        UNION ALL
        SELECT id,status FROM partner_company_memberships WHERE company_id=${companyId}
          AND (user_id="users"."id" OR lower(invited_email)=lower("users"."email"))
      ) m
      ORDER BY m.id LIMIT 1)`;
  const isExactEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(term);
  const exact = isExactEmail ? await db.select({ id: users.id, associationStatus,
    registered: sql<boolean>`EXISTS (SELECT 1 FROM auth_identities a WHERE a.user_id="users"."id")` })
    .from(users).where(sql`lower(${users.email})=lower(${term})`).limit(2) : [];
  const available = exact.length === 1 ? await db.select({ id: users.id }).from(users)
    .where(and(eq(users.id, exact[0].id), eligibleOrganizationAccount())).limit(1) : [];
  // A retained, active profile without a sign-in binding needs an invitation,
  // not an active access grant. Existing relationships and retired accounts
  // remain unavailable; "email exists" alone is not an access decision.
  const emailStatus = !isExactEmail ? null : !exact.length ? "new" :
    exact.length !== 1 || !available.length ? "unavailable" :
    exact[0].associationStatus === "invited" ? "invited" :
    exact[0].associationStatus ? "member" : exact[0].registered ? "registered" : "registration_required";
  const pattern = `%${term.replace(/[\\%_]/g, "\\$&")}%`;
  const rows = await db.select({ id: users.id, fullName: users.fullName,
    firstName: users.firstName, lastName: users.lastName, email: users.email, associationStatus })
    .from(users).where(and(eligibleMoverOwner(),
      or(ilike(users.fullName, pattern), ilike(users.email, pattern),
        ilike(sql`concat_ws(' ', ${users.firstName}, ${users.lastName})`, pattern)),
      cursor ? sql`${users.id} > ${cursor}` : undefined,
    )).orderBy(users.id).limit(21);
  return { emailExists: exact.length > 0, emailStatus,
    canInviteEmail: emailStatus === "new" || emailStatus === "registration_required", users: rows.slice(0, 20),
    nextCursor: rows.length > 20 ? rows[19].id : null };
}
