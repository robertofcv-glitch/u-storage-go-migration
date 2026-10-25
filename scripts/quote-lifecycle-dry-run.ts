/**
 * Read-only inventory. No DDL, writes, customer contact data or payment links.
 * Run explicitly: npx tsx scripts/quote-lifecycle-dry-run.ts
 * Production inventory requires its separately approved read-only process.
 */
import { classifyHistoricalQuote } from "../shared/quoteLifecycle";
import { db, pool } from "../server/db";
import { quotes } from "../shared/schema";
import { commercialEvidence } from "../server/services/quoteLifecycle";
import { sql } from "drizzle-orm";
if (process.env.NODE_ENV === "production" || process.env.REPLIT_DEPLOYMENT === "1")
  throw new Error("Use the separately approved production read-only inventory process");
try {
  const records = await db.transaction(async tx => {
    await tx.execute(sql`set transaction isolation level repeatable read, read only`);
    await tx.execute(sql`set local statement_timeout = '15s'`);
    const rows = await tx.select().from(quotes);
    const result = [];
    for (const q of rows) result.push({
      id: q.id, rawStage: q.workflowStatus,
      ...classifyHistoricalQuote(q, await commercialEvidence(tx, q)),
      disposition: "classification_only_no_writes",
    });
    return result;
  });
  console.log(JSON.stringify({ dryRun: true, writes: 0, total: records.length, ambiguous: records.filter(r => r.ambiguous).length,
    initialization: "explicit_claim_review_only", records }, null, 2));
} finally { await pool.end(); }
