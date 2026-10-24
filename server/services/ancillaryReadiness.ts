import { sql } from "drizzle-orm";
import { ancillaryConfigInput, BASELINE_ADD_ONS } from "@shared/ancillaryServices";

/** No writes, provider calls, database names, connection strings or customer data. */
export async function ancillaryReadiness(tx: any) {
  const columns = await tx.execute(sql`select column_name, data_type from information_schema.columns
    where table_schema='public' and table_name='ancillary_service_config'`);
  const expected: Record<string, string> = { id: "text", identity: "text", configuration: "jsonb",
    version: "integer", updated_by: "text", updated_at: "timestamp with time zone" };
  const missingRequirements: string[] = [];
  for (const [name, type] of Object.entries(expected)) {
    const column = columns.rows.find((c: any) => c.column_name === name);
    if (!column) missingRequirements.push(`ancillary_service_config.${name}`);
    else if (column.data_type !== type) missingRequirements.push(`ancillary_service_config.${name}: expected ${type}`);
  }
  const originals = await tx.execute(sql`select id from add_ons order by id`);
  const originalIds = new Set(originals.rows.map((r: any) => r.id));
  const potentialDuplicateLegacyIds: string[] = [];
  const aliasConflicts: string[] = [];
  const rows = missingRequirements.length ? [] : (await tx.execute(sql`select id, identity, configuration, version from ancillary_service_config`)).rows;
  const owners = new Map<string, string>();
  const flags = new Map<string, string>();
  for (const row of rows) {
    const parsed = ancillaryConfigInput.safeParse(row.configuration);
    if (!parsed.success || parsed.data.identity !== row.identity || row.version < 1) {
      missingRequirements.push(`invalid configuration: ${row.id}`);
      continue;
    }
    if (!originalIds.has(row.id)) missingRequirements.push(`add_ons row: ${row.id}`);
    if (parsed.data.legacyFlag) {
      if (flags.has(parsed.data.legacyFlag)) missingRequirements.push(`duplicate legacy flag: ${parsed.data.legacyFlag} (${flags.get(parsed.data.legacyFlag)}, ${row.id})`);
      flags.set(parsed.data.legacyFlag, row.id);
    }
    for (const alias of parsed.data.legacyAliases || []) {
      if (owners.has(alias) || rows.some((r: any) => r.id === alias) || !originalIds.has(alias))
        aliasConflicts.push(alias);
      owners.set(alias, row.id);
    }
  }
  for (const legacy of BASELINE_ADD_ONS) {
    const row = rows.find((r: any) => r.id === legacy.id);
    if (!row) missingRequirements.push(`canonical configuration: ${legacy.id}`);
    else if (row.identity !== legacy.identity || row.configuration?.legacyFlag !== legacy.legacyFlag)
      missingRequirements.push(`canonical mapping: ${legacy.id}`);
  }
  // Unclassified IDs are candidates for exact-ID review, NOT guessed matches.
  for (const id of originalIds) if (!rows.some((r: any) => r.id === id) && !owners.has(id as string))
    potentialDuplicateLegacyIds.push(id as string);
  return { ready: missingRequirements.length === 0 && aliasConflicts.length === 0,
    missingRequirements, aliasConflicts: [...new Set(aliasConflicts)], potentialDuplicateLegacyIds };
}
