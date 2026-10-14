import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const preserveHistory = new Set(["conversations", "conversation_assignments", "messages",
  "whatsapp_conversations", "whatsapp_messages"]);
export const INVENTORY_SETUP_TABLES = [
  "inventory_catalog_items", "inventory_categories", "inventory_rooms",
  "inventory_category_keywords", "inventory_room_keywords",
  "preset_inventory_sets", "preset_inventory_items",
];
const ident = value => {
  if (!/^[a-z_][a-z0-9_]*$/.test(value)) throw new Error("Unsafe schema metadata");
  return value;
};
const literal = value => `'${String(value).replaceAll("'", "''")}'`;
const fingerprint = (table, scope = "TRUE") =>
  `(SELECT md5(COALESCE(string_agg(to_jsonb(t)::text,E'\\n' ORDER BY to_jsonb(t)::text),'')) FROM public.${ident(table)} t WHERE ${scope})`;

// A single PostgreSQL statement for editors that do not submit full SQL batches.
// The DO statement is atomic: a failing guard rolls back every enclosed write.
export function asSingleStatementCleanup(sql) {
  const start = sql.indexOf("\nBEGIN;\n");
  if (start < 0 || !sql.endsWith("COMMIT;\n")) throw new Error("Expected complete cleanup transaction");
  let body = sql.slice(start + "\nBEGIN;\n".length, -"COMMIT;\n".length);
  for (const tag of ["review", "empty", "protected"]) {
    const opening = `DO $${tag}$ BEGIN\n`, closing = `END $${tag}$;`;
    if (body.split(opening).length !== 2 || body.split(closing).length !== 2) {
      throw new Error("Unexpected cleanup block");
    }
    body = body.replace(opening, "BEGIN\n").replace(closing, "END;");
  }
  return `DO $approved_quote_cleanup$\nBEGIN\n${body}END;\n$approved_quote_cleanup$;\n`;
}

export function reviewQuoteDependencies(edges) {
  const tables = new Set(["quotes"]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of edges) if (tables.has(edge.parent_table) && !tables.has(edge.child_table)) {
      tables.add(ident(edge.child_table)); changed = true;
    }
  }
  function scope(table, alias = "t", visited = []) {
    if (table === "quotes") return "TRUE";
    if (visited.includes(table)) throw new Error("Cyclic dependency requires manual review");
    return "(" + edges.filter(e => e.child_table === table && tables.has(e.parent_table))
      .map((e, i) => {
        const parent = `p${visited.length}_${i}`;
        return `EXISTS (SELECT 1 FROM public.${ident(e.parent_table)} ${parent} WHERE ${parent}.${ident(e.parent_column)} = ${alias}.${ident(e.child_column)} AND ${scope(e.parent_table, parent, [...visited, table])})`;
      }).join(" OR ") + ")";
  }
  return {edges, scopes: Object.fromEntries([...tables].map(t => [t, scope(t)]))};
}

// Generates files only: no DB client, connection URL, network, or execution.
export function buildQuoteCleanup(backup, review) {
  const tables = Object.keys(backup.tables).sort();
  const protectedTables = Object.keys(backup.preserved).sort();
  for (const table of [...tables, ...protectedTables]) ident(table);
  if (INVENTORY_SETUP_TABLES.some(t => !protectedTables.includes(t) || tables.includes(t))) {
    throw new Error("Catalog and sample inventories must be explicitly protected, never quote-cleanup targets");
  }
  if (!tables.includes("quotes") || !backup.tables.quotes.rows.length) throw new Error("No quotes to review");
  const edges = review.edges.filter(e => tables.includes(e.parent_table) && tables.includes(e.child_table));
  const sorted = [], visited = new Set(), visiting = new Set();
  function visit(table) {
    if (visited.has(table)) return;
    if (visiting.has(table)) throw new Error("Cyclic dependency requires manual review");
    visiting.add(table);
    for (const edge of edges.filter(e => e.child_table === table)) visit(ident(edge.parent_table));
    visiting.delete(table); visited.add(table); sorted.push(table);
  }
  tables.forEach(visit);
  const approval = createHash("sha256").update(JSON.stringify(backup)).digest("hex");
  const locks = [...new Set([...tables, ...protectedTables])].sort().map(t => `public.${t}`).join(", ");
  const guards = [];
  for (const table of tables) {
    const entry = backup.tables[table];
    if (!/^[0-9a-f]{32}$/.test(entry.digest) || !review.scopes[table]) throw new Error("Invalid snapshot");
    guards.push(`IF ${fingerprint(table, review.scopes[table])} <> ${literal(entry.digest)} THEN RAISE EXCEPTION 'Snapshot changed: ${table}; stop and prepare a new review'; END IF;`);
  }
  for (const table of protectedTables) {
    guards.push(`IF ${fingerprint(table)} <> ${literal(backup.preserved[table].digest)} THEN RAISE EXCEPTION 'Protected data changed: ${table}; stop and prepare a new review'; END IF;`);
  }
  const header = `BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
LOCK TABLE ${locks} IN SHARE ROW EXCLUSIVE MODE;
`;
  const protectedGuard = `DO $protected$ BEGIN\n${protectedTables.map(t =>
    `IF ${fingerprint(t)} <> ${literal(backup.preserved[t].digest)} THEN RAISE EXCEPTION 'Protected data changed: ${t}'; END IF;`).join("\n")}\nEND $protected$;\n`;
  const cleanupBody = `DO $review$ BEGIN
IF current_database() <> ${literal(backup.database)} THEN RAISE EXCEPTION 'Wrong database'; END IF;
IF current_setting('u_storage.quote_cleanup_approval',true) IS DISTINCT FROM ${literal(approval)} THEN RAISE EXCEPTION 'Deletion not approved; this file is locked'; END IF;
${guards.join("\n")}
END $review$;
${sorted.filter(t => !preserveHistory.has(t) && t !== "quotes").reverse()
    .map(t => `DELETE FROM public.${t} t WHERE ${review.scopes[t]};`).join("\n")}
UPDATE public.conversations t SET quote_id = NULL WHERE ${review.scopes.conversations};
UPDATE public.whatsapp_conversations t SET linked_quote_id = NULL WHERE ${review.scopes.whatsapp_conversations};
DELETE FROM public.quotes;
DO $empty$ BEGIN
IF EXISTS(SELECT 1 FROM public.quotes) THEN RAISE EXCEPTION 'Quotes were not emptied'; END IF;
END $empty$;
${protectedGuard}`;
  const cleanup = `-- REVIEW ONLY: no deletion is currently authorized.
-- Owner must select PRODUCTION, verify backup, and approve this exact snapshot.
-- Do not enable workers, overwrite development data, reset numbering, or disable constraints.
-- Only after explicit approval replace NOT-APPROVED with the approved snapshot hash.
${header}SET LOCAL u_storage.quote_cleanup_approval = 'NOT-APPROVED';
${cleanupBody}COMMIT;\n`;
  const dryRun = `${header}SET LOCAL u_storage.quote_cleanup_approval = ${literal(approval)};
${cleanupBody}ROLLBACK;\n`;
  const restore = `-- Operator recovery only; do not run against a live/newly populated quote set.
${header}
DO $restore$ BEGIN
IF current_database() <> ${literal(backup.database)} OR EXISTS(SELECT 1 FROM public.quotes) THEN
 RAISE EXCEPTION 'Restore requires the original database and an empty quote table';
END IF;
END $restore$;
${protectedGuard}
${sorted.filter(t => !preserveHistory.has(t) && backup.tables[t].rows.length)
    .map(t => `INSERT INTO public.${t} SELECT * FROM jsonb_populate_recordset(NULL::public.${t}, ${literal(JSON.stringify(backup.tables[t].rows))}::jsonb);`).join("\n")}
${["conversations", "whatsapp_conversations"].map(t => backup.tables[t].rows.map(row =>
    `UPDATE public.${t} SET ${t === "conversations" ? "quote_id" : "linked_quote_id"} = ${literal(row[t === "conversations" ? "quote_id" : "linked_quote_id"])} WHERE id = ${literal(row.id)};`).join("\n")).join("\n")}
DO $verify$ BEGIN
${guards.filter(g => !g.includes("Snapshot changed: messages;") &&
  !g.includes("Snapshot changed: whatsapp_messages;")).join("\n")}
END $verify$;
COMMIT;\n`;
  const counts = Object.fromEntries(tables.map(t => [t, backup.tables[t].rows.length]));
  return { cleanup, dryRun, restore, approval, counts };
}

async function main() {
  const dir = process.argv[2];
  if (!dir) throw new Error("Usage: node scripts/prepare-production-quote-cleanup.mjs PRIVATE_REVIEW_DIRECTORY");
  const backup = JSON.parse(await fs.readFile(path.join(dir, "production-quote-snapshot.json"), "utf8"));
  const review = JSON.parse(await fs.readFile(path.join(dir, "review-input.json"), "utf8"));
  const result = buildQuoteCleanup(backup, review);
  for (const [filename, content] of [["cleanup-LOCKED.sql", result.cleanup],
    ["restore-private.sql", result.restore],
    ["review.json", JSON.stringify({productionUrl: review.productionUrl, capturedAt: backup.captured_at,
      database: backup.database, approvalHash: result.approval, deletionAuthorized: false,
      counts: result.counts, preservedTables: Object.keys(backup.preserved),
      quoteNumberingReset: false, encryptedBackup: "production-quote-snapshot.json.enc"}, null, 2)]]) {
    await fs.writeFile(path.join(dir, filename), content, {mode: 0o600, flag: "wx"});
  }
  console.log(JSON.stringify({prepared: true, deletionAuthorized: false, counts: result.counts}));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
