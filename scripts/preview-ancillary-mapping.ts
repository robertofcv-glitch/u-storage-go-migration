/**
 * Read-only preview. Input is an owner-reviewed JSON identity -> exact old IDs.
 * Output is SQL for separate approval; this command never applies it.
 */
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "../server/db";
import { addOns, ancillaryServiceConfig } from "../shared/schema";
import { LEGACY_ADD_ONS } from "../shared/ancillaryServices";

const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;
try {
  const file = process.argv[2];
  if (!file) throw new Error("Usage: npx tsx scripts/preview-ancillary-mapping.ts reviewed-id-mapping.json");
  const mapping = JSON.parse(await readFile(file, "utf8"));
  if (!mapping || Array.isArray(mapping) || typeof mapping !== "object") throw new Error("Expected an identity to exact-ID mapping object");
  const table = await db.execute(sql`select to_regclass('public.ancillary_service_config') as name`);
  const configs = table.rows[0]?.name ? await db.select().from(ancillaryServiceConfig) : [];
  const seen = new Set<string>();
  const currentOwners = new Map<string, string>();
  for (const row of configs) for (const alias of (row.configuration as any)?.legacyAliases || []) {
    if (currentOwners.has(alias)) throw new Error(`Existing conflicting alias requires review: ${alias}`);
    currentOwners.set(alias, row.id);
  }
  const statements = [];
  for (const [identity, ids] of Object.entries(mapping)) {
    const canonical = LEGACY_ADD_ONS.find(s => s.identity === identity);
    if (!canonical || !Array.isArray(ids) || ids.some(id => typeof id !== "string" || !id))
      throw new Error("Mapping must contain only the four stable identities and arrays of exact existing IDs");
    for (const id of ids) {
      if (seen.has(id) || LEGACY_ADD_ONS.some(s => s.id === id) || configs.some(s => s.id === id))
        throw new Error("Duplicate or configured ID in alias mapping");
      if (currentOwners.has(id) && currentOwners.get(id) !== canonical.id) throw new Error(`Alias already belongs to another identity: ${id}`);
      seen.add(id);
      const [row] = await db.select().from(addOns).where(eq(addOns.id, id));
      if (!row) throw new Error(`Unknown catalog ID: ${id}`);
      statements.push(`-- Reviewed alias ${id}: ${row.name.replace(/[\r\n]/g, " ")}. Existing sample price is NOT approved and is NOT changed.`);
    }
    const existing = configs.find(row => row.id === canonical.id);
    const merged = [...new Set([...((existing?.configuration as any)?.legacyAliases || []), ...ids])];
    const expected = JSON.stringify((existing?.configuration as any)?.legacyAliases || []);
    statements.push(`-- Existing aliases ${expected}; proposed aliases ${JSON.stringify(merged)}. No aliases are removed.`);
    statements.push(`DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM ancillary_service_config WHERE id=${literal(canonical.id)} AND identity=${literal(identity)}
   AND COALESCE(configuration->'legacyAliases','[]'::jsonb)=${literal(expected)}::jsonb${existing ? ` AND version=${existing.version}` : ""})
 THEN RAISE EXCEPTION 'Mapping target changed or migration missing; re-run preview'; END IF;
END $$;
UPDATE ancillary_service_config SET configuration = jsonb_set(configuration, '{legacyAliases}', ${literal(JSON.stringify(merged))}::jsonb), version=version+1, updated_at=now() WHERE id=${literal(canonical.id)};`);
  }
  console.log("-- PREVIEW ONLY: review identities, catalog references and audit attribution before separate execution.\nBEGIN;\nSELECT pg_advisory_xact_lock(hashtextextended('ancillary-catalog',0));\n" +
    statements.join("\n") + "\n-- Record this approved mapping and its authorized operator in the configuration audit.\nCOMMIT;");
} finally { await pool.end(); }
