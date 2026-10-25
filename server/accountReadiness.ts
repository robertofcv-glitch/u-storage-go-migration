import { sql } from "drizzle-orm";
import { db } from "./db";
import { accountSchemaDefinitions } from "./accountSchemaContract";

// Read-only startup validation. Never creates tables, seeds data, or pretends
// that an existing database received a clean-launch import.
export interface AccountSchemaReadiness {
  ready: boolean;
  missingTables: string[];
  missingColumns: { table: string; count: number; columns?: string[] }[];
  missingConstraints: string[];
}

export async function inspectAccountSchema(): Promise<AccountSchemaReadiness> {
  const required = accountSchemaDefinitions;
  const columns = await db.execute(sql`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN (${sql.join(required.map(t => sql`${t.name}`), sql`, `)})
  `);
  const available = new Set(columns.rows.map(row => `${row.table_name}.${row.column_name}`));
  const tables = new Set(columns.rows.map(row => row.table_name));
  const missingTables = required.filter(t => !tables.has(t.name)).map(t => t.name);
  const missingColumns = required.filter(t => tables.has(t.name)).flatMap(t => {
    const columns = t.columns.filter(c => !available.has(`${t.name}.${c.name}`)).map(c => c.name);
    return columns.length ? [{ table: t.name, count: columns.length, columns }] : [];
  });
  const constraints = await db.execute(sql`
    SELECT c.relname, array_agg(a.attname::text ORDER BY k.ordinality) AS fields
    FROM pg_constraint p JOIN pg_class c ON c.oid = p.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL unnest(p.conkey) WITH ORDINALITY k(attnum, ordinality)
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
    WHERE n.nspname = 'public' AND c.relname IN ('auth_identities', 'initial_admin_claims')
      AND p.contype IN ('p', 'u')
    GROUP BY c.relname, p.oid
  `);
  const missingConstraints = [["auth_identities", "subject"], ["auth_identities", "user_id"],
    ["initial_admin_claims", "key"]].filter(([table, field]) =>
      !constraints.rows.some(row => row.relname === table &&
        Array.isArray(row.fields) && row.fields.length === 1 && row.fields[0] === field))
    .map(([table, field]) => `${table}.${field}`);
  return {
    ready: !missingTables.length && !missingColumns.length && !missingConstraints.length,
    missingTables, missingColumns, missingConstraints,
  };
}

export async function existingAccountSchemaReady(): Promise<boolean> {
  return (await inspectAccountSchema()).ready;
}
