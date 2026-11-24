import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { requireAuth, requireAdmin, requirePlatformPermission } from "./authMiddleware";
import { requireQuoteViewing } from "./quoteViewingAccess";
import { projectRecalculation } from "@shared/calculationLogs";

export async function readCalculationLogs(limit: number, offset: number) {
  // Paginate AFTER merging the sources. Unrelated activities cannot push a
  // calculation out of this view. No INSERT, backfill or audit-mirror copies.
  const result = await db.execute(sql`
    select * from (
      select 'activity:' || a.id as id, 'activity' as source, a.id as "activityId",
        a.action, a.created_at as "createdAt", null::text as "quoteId",
        null::text as "quoteNumber", a.user_id as "actorId",
        null::text as "actorName", a.details
      from activity_logs a where a.action = 'estimate.calculated'
      union all
      select 'quote:' || l.id as id, 'quote' as source, null::text as "activityId",
        l.action_type as action, l.created_at as "createdAt", q.id as "quoteId",
        q.quote_number as "quoteNumber", l.actor_id as "actorId",
        l.actor_name as "actorName", l.metadata as details
      from quote_activity_log l join quotes q on q.id = l.quote_id
      where l.action_type in ('quote.estimate_recalculated', 'quote.estimate_recalculation_failed')
        and q.is_partial = false
    ) calculations
    order by "createdAt" desc, id desc limit ${limit + 1} offset ${offset}
  `);
  const rows = result.rows as any[];
  return {
    logs: rows.slice(0, limit).map(row => {
      const createdAt = new Date(row.createdAt).toISOString();
      return row.source === "quote" ? projectRecalculation({ ...row, createdAt }) : {
        // Keep original IDs for the existing link/unlink commands.
        id: row.activityId, source: "activity", action: row.action, createdAt,
        details: row.details,
      };
    }),
    nextOffset: rows.length > limit ? offset + limit : null,
  };
}

export function calculationLogsRouter() {
  const router = Router();
  router.get("/admin/activity-logs/calculations", requireAuth, requireAdmin,
    requirePlatformPermission("module:activity"), requireQuoteViewing, async (req, res) => {
      res.set("Cache-Control", "no-store");
      const limit = Number(req.query.limit ?? 50), offset = Number(req.query.offset ?? 0);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
          !Number.isSafeInteger(offset) || offset < 0) {
        return res.status(400).json({ message: "Invalid calculation page" });
      }
      try {
        res.json(await readCalculationLogs(limit, offset));
      } catch {
        res.status(503).json({ message: "No se pudieron cargar los cálculos. Reintenta." });
      }
    });
  return router;
}
