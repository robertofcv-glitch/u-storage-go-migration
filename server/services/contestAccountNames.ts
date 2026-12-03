import { sql } from "drizzle-orm";

/** Current account parts take precedence. Never split a legacy display name.
 * Only use for live projections, not stored photos or prepared messages. */
export const contestAccountName = (alias: "u" | "users", fallback = "Sin nombre") => {
  const column = (name: string) => sql.raw(`${alias}.${name}`);
  return sql`coalesce(nullif(concat_ws(' ',nullif(trim(${column("first_name")}),''),
    nullif(trim(${column("last_name")}),'')),''),nullif(trim(${column("full_name")}),''),${fallback})`;
};
