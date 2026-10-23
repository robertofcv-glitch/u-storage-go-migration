/**
 * Read-only preview. Input is an owner-reviewed JSON identity -> exact old IDs.
 * Output is SQL for separate approval; this command never applies it.
 */
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { db, pool } from "../server/db";
import { addOns } from "../shared/schema";
import { LEGACY_ADD_ONS } from "../shared/ancillaryServices";

const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;
try {
  const file = process.argv[2];
  if (!file) throw new Error("Usage: npx tsx scripts/preview-ancillary-mapping.ts reviewed-id-mapping.json");
  const mapping = JSON.parse(await readFile(file, "utf8"));
  const seen = new Set<string>();
  const statements = [];
  for (const [identity, ids] of Object.entries(mapping)) {
    const canonical = LEGACY_ADD_ONS.find(s => s.identity === identity);
    if (!canonical || !Array.isArray(ids) || ids.some(id => typeof id !== "string" || !id))
      throw new Error("Mapping must contain only the four stable identities and arrays of exact existing IDs");
    for (const id of ids) {
      if (seen.has(id) || LEGACY_ADD_ONS.some(s => s.id === id)) throw new Error("Duplicate or canonical ID in alias mapping");
      seen.add(id);
      const [row] = await db.select().from(addOns).where(eq(addOns.id, id));
      if (!row) throw new Error(`Unknown catalog ID: ${id}`);
      statements.push(`-- Reviewed alias ${id}: ${row.name.replace(/[\r\n]/g, " ")}. Existing sample price is NOT approved and is NOT changed.`);
    }
    statements.push(`UPDATE ancillary_service_config SET configuration = jsonb_set(configuration, '{legacyAliases}', ${literal(JSON.stringify(ids))}::jsonb), version=version+1, updated_at=now() WHERE id=${literal(canonical.id)};`);
  }
  console.log("-- PREVIEW ONLY: review identities, catalog references and audit attribution before separate execution.\nBEGIN;\nSELECT pg_advisory_xact_lock(hashtextextended('ancillary-catalog',0));\n" +
    statements.join("\n") + "\n-- Record this approved mapping and its authorized operator in the configuration audit.\nCOMMIT;");
} finally { await pool.end(); }
