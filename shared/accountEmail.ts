import { sql, type SQLWrapper } from "drizzle-orm";

/** Account uniqueness only; this is never evidence authorizing an account claim. */
export const normalizeAccountEmail = (email: string) => email.trim().toLowerCase();
/** Internationalized intake contacts are retained separately, not account IDs. */
export const isSupportedAccountEmail = (email: string) => /^[\x20-\x7e]*$/.test(email.trim());

/** Match JavaScript trim (including non-ASCII whitespace), independent of DB locale. */
export function normalizedAccountEmailSql(column: SQLWrapper) {
  // Static literal, not user input. Unlike U& escapes this also lets old
  // SQL_ASCII rehearsal databases read ordinary ASCII accounts before rollout.
  // UTF-8 fixtures remain required to test actual Unicode character semantics.
  const whitespace = sql.raw("'\u0009\u000a\u000b\u000c\u000d \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'");
  // Only printable ASCII account addresses are supported. Explicit C collation
  // keeps ASCII I/i stable even when the database locale is Turkish.
  return sql`lower(btrim(${column}, ${whitespace}) COLLATE "C")`;
}
export const supportedAccountEmailSql = (column: SQLWrapper) =>
  sql`${normalizedAccountEmailSql(column)} ~ '^[ -~]*$'`;
