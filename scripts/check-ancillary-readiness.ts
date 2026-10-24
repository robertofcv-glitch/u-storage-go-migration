/**
 * Target-specific READ ONLY check. Uses the existing configured target, never
 * changes its schema, aliases, approvals, launch mode or provider safeguards.
 */
import { db, pool } from "../server/db";
import { sql } from "drizzle-orm";
import { ancillaryReadiness } from "../server/services/ancillaryReadiness";

try {
  const result = await db.transaction(async tx => {
    await tx.execute(sql`set transaction read only`);
    return ancillaryReadiness(tx);
  });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ready) process.exitCode = 2;
} catch {
  console.error("Catalog readiness could not be checked. Verify target access and schema; no changes were made.");
  process.exitCode = 1;
} finally { await pool.end(); }
