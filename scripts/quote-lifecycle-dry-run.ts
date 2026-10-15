/**
 * Read-only inventory. No DDL, writes, customer contact data or payment links.
 * Run explicitly: npx tsx scripts/quote-lifecycle-dry-run.ts
 * Production inventory requires its separately approved read-only process.
 */
import { Pool } from "pg";
import { classifyHistoricalQuote } from "../shared/quoteLifecycle";
if (process.env.NODE_ENV === "production" || process.env.REPLIT_DEPLOYMENT === "1")
  throw new Error("Use the separately approved production read-only inventory process");
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: "-c default_transaction_read_only=on", statement_timeout: 15000 });
try {
  const { rows } = await pool.query(`
    SELECT q.id, q.workflow_status, q.is_partial, to_jsonb(q)->>'commercial_stage' AS commercial_stage,
      EXISTS(SELECT 1 FROM quote_offer_revisions o JOIN quote_customer_decisions d ON d.offer_revision_id=o.id
        WHERE o.quote_id=q.id AND d.quote_id=q.id AND o.version=q.price_proposal_version
          AND o.amount=q.price_proposal_amount AND o.currency=q.price_proposal_currency AND d.decision IN ('offer_sent','offer_resent')) AS current_send,
      EXISTS(SELECT 1 FROM operational_services s JOIN service_collections c ON c.service_id=s.id
        JOIN quote_offer_revisions o ON o.id=to_jsonb(c)->>'offer_revision_id'
        WHERE s.quote_id=q.id AND o.quote_id=q.id AND o.version=q.price_proposal_version AND c.status='verified' AND c.verified_at IS NOT NULL
          AND coalesce(q.price_proposal_amount,q.final_price)>0 AND c.amount>=coalesce(q.price_proposal_amount,q.final_price)
          AND c.currency=coalesce(q.price_proposal_currency,q.estimated_currency)) AS fully_paid
    FROM quotes q ORDER BY q.id`);
  const records = rows.map(q => ({
    id: q.id, rawStage: q.workflow_status,
    ...classifyHistoricalQuote({ isPartial: q.is_partial, workflowStatus: q.workflow_status, commercialStage: q.commercial_stage },
      { currentSend: q.current_send, fullyPaid: q.fully_paid }),
    disposition: "review_only_no_writes",
  }));
  console.log(JSON.stringify({ dryRun: true, writes: 0, total: records.length, ambiguous: records.filter(r => r.ambiguous).length,
    requiresRecordLevelApproval: true, records }, null, 2));
} finally { await pool.end(); }
