import { eq, sql, or, not } from "drizzle-orm";
import { users } from "@shared/schema";
import { normalizeAccountEmail, normalizedAccountEmailSql, isSupportedAccountEmail, supportedAccountEmailSql } from "@shared/accountEmail";
import type { db } from "./db";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export class AccountEmailConflict extends Error {
  readonly status = 409;
  readonly code = "ACCOUNT_EMAIL_CONFLICT";
  constructor() {
    super("Este correo ya pertenece a otra cuenta. Usa la cuenta existente o solicita una revisión; no se han combinado cuentas.");
  }
}
export class AccountEmailUnsupported extends Error {
  readonly status = 400;
  readonly code = "ACCOUNT_EMAIL_UNSUPPORTED";
  constructor() {
    super("El correo de cuenta debe usar caracteres ASCII. Los contactos internacionales se conservan por separado para revisión.");
  }
}
export function isAccountEmailConflict(error: unknown): boolean {
  if (error instanceof AccountEmailConflict) return true;
  const cause = error as { code?: string; constraint?: string; cause?: unknown } | null;
  return Boolean(cause && ((cause.code === "23505" &&
    ["users_email_unique", "users_account_email_normalized_unique"].includes(cause.constraint || "")) ||
    (cause.cause && cause.cause !== error && isAccountEmailConflict(cause.cause))));
}
export function accountEmailErrorResponse(error: unknown): { status: number; code: string; message: string } | undefined {
  if (isAccountEmailConflict(error)) {
    const conflict = new AccountEmailConflict();
    return { status: conflict.status, code: conflict.code, message: conflict.message };
  }
  const cause = error as { code?: string; constraint?: string; cause?: unknown } | null;
  if (error instanceof AccountEmailUnsupported || (cause?.code === "23514" && cause.constraint === "users_account_email_supported")) {
    const unsupported = new AccountEmailUnsupported();
    return { status: unsupported.status, code: unsupported.code, message: unsupported.message };
  }
  return cause?.cause && cause.cause !== error ? accountEmailErrorResponse(cause.cause) : undefined;
}
export async function lockAccountEmail(tx: Transaction, email: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`clerk-email:${normalizeAccountEmail(email)}`}))`);
}
/** Protect application writes before index rollout too. Never link on email. */
export async function prepareAccountEmail(tx: Transaction, email: string | null | undefined, userId?: string) {
  if (email == null) return email;
  if (!isSupportedAccountEmail(email)) throw new AccountEmailUnsupported();
  const normalized = normalizeAccountEmail(email);
  await lockAccountEmail(tx, normalized);
  const collisions = await accountEmailCandidates(tx, normalized);
  if (collisions.some(user => user.id !== userId)) throw new AccountEmailConflict();
  return normalized;
}
/** Include unsupported historical emails: Unicode case folding can produce an
 * ASCII alias (e.g. Kelvin sign). Those rows must not disappear from review. */
export async function accountEmailCandidates(tx: Pick<typeof db, "select">, normalized: string) {
  const candidates = await tx.select().from(users).where(or(
    eq(normalizedAccountEmailSql(users.email), normalized),
    not(supportedAccountEmailSql(users.email)),
  ));
  return candidates.filter(user => user.email != null && normalizeAccountEmail(user.email) === normalized);
}
