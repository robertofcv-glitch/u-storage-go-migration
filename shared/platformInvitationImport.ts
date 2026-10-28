import { z } from "zod";
import { isStaffEmail } from "./staffAccess";

export interface InvitationImportRow {
  line: number;
  fullName: string;
  email: string;
  roleSlug: string;
  errors: string[];
}
export interface InvitationImportResult {
  rows: InvitationImportRow[];
  error?: string;
}
export const MAX_INVITATION_IMPORT_BYTES = 256 * 1024;
export const MAX_INVITATION_IMPORT_ROWS = 100;

/** Parse a bounded CSV without evaluating formulas or retaining file contents.
 * This is a preview, not an authorization decision: existing APIs validate
 * corporate addresses, role policy and duplicates again when saving/sending. */
export function parsePlatformInvitationCsv(
  text: string, roles: string[], existingEmails: string[],
): InvitationImportResult {
  const fail = (error: string): InvitationImportResult => ({ rows: [], error });
  if (new TextEncoder().encode(text).length > MAX_INVITATION_IMPORT_BYTES) return fail("TOO_LARGE");
  text = text.replace(/^\uFEFF/, "");
  if (!text.trim()) return fail("EMPTY");
  const delimiter = text.split(/\r?\n/, 1)[0].includes(";") ? ";" : ",";
  const records: { line: number; cells: string[] }[] = [];
  let cells: string[] = [], cell = "", quoted = false, closed = false, line = 1, recordLine = 1;
  const finishCell = () => { cells.push(cell.trim()); cell = ""; closed = false; };
  const finishRecord = () => {
    finishCell();
    if (cells.some(Boolean)) records.push({ line: recordLine, cells });
    cells = [];
  };
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { cell += '"'; index++; }
        else { quoted = false; closed = true; }
      } else { cell += char; if (char === "\n") line++; }
      continue;
    }
    if (char === delimiter) finishCell();
    else if (char === "\r" || char === "\n") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      finishRecord(); line++; recordLine = line;
      if (records.length > MAX_INVITATION_IMPORT_ROWS + 1) return fail("TOO_MANY_ROWS");
    } else if (char === '"' && !cell && !closed) quoted = true;
    else if (char === '"' || (closed && char.trim())) return fail("INVALID_CSV");
    else if (!closed) cell += char;
  }
  if (quoted) return fail("INVALID_CSV");
  if (cell || cells.length || closed) finishRecord();
  if (!records.length) return fail("EMPTY");
  const headers = records.shift()!.cells;
  if (headers.length !== 3 || new Set(headers).size !== 3 ||
      !["fullName", "email", "roleSlug"].every(key => headers.includes(key))) return fail("INVALID_HEADERS");
  if (!records.length) return fail("EMPTY");
  if (records.length > MAX_INVITATION_IMPORT_ROWS) return fail("TOO_MANY_ROWS");
  if (records.some(record => record.cells.length !== 3)) return fail("INVALID_CSV");
  const values = records.map(record => ({
    line: record.line,
    fullName: record.cells[headers.indexOf("fullName")],
    email: record.cells[headers.indexOf("email")].toLowerCase(),
    roleSlug: record.cells[headers.indexOf("roleSlug")],
  }));
  const counts = new Map<string, number>();
  for (const row of values) counts.set(row.email, (counts.get(row.email) || 0) + 1);
  const existing = new Set(existingEmails.map(email => email.trim().toLowerCase()));
  return { rows: values.map(row => {
    const errors: string[] = [];
    if (row.fullName.length < 2 || row.fullName.length > 120) errors.push("NAME_INVALID");
    if (row.email.length > 254 || !z.email().safeParse(row.email).success) errors.push("EMAIL_INVALID");
    else if (!isStaffEmail(row.email)) errors.push("STAFF_EMAIL_NOT_ALLOWED");
    if (!roles.includes(row.roleSlug)) errors.push("ROLE_NOT_ASSIGNABLE");
    if ((counts.get(row.email) || 0) > 1) errors.push("DUPLICATE_EMAIL");
    if (existing.has(row.email)) errors.push("PENDING_INVITATION_EXISTS");
    return { ...row, errors };
  }) };
}
