import { randomUUID, createHash } from "node:crypto";
import type { Request, Response } from "express";
import type { InsertActivityLog } from "@shared/schema";
import { quoteOperationsCsvChunks, quoteOperationsHeaders, QUOTE_EXPORT_VERSION, type OperationsQuote } from "./quoteOperationsExport";
import type { QuoteAnalysisData } from "./quoteAnalysisFields";
import { COMMERCIAL_STAGES } from "@shared/quoteLifecycle";
import { normalizeSalesStageFilter, matchesSalesStage } from "@shared/quoteSalesWorkspace";
import { matchesMarketingTag } from "@shared/quoteList";
import { acquisitionTag } from "@shared/quoteAttribution";

type ExportActor = { id: string; canManage: boolean; impersonating: boolean };
type Dependencies = {
  actor: (req: Request) => Promise<ExportActor | null>;
  quotes: (req: Request) => Promise<OperationsQuote[]>;
  related: (ids: string[], canManage: boolean, now: Date) => Promise<QuoteAnalysisData>;
  audit: (log: InsertActivityLog) => Promise<unknown>;
  reportFailure: (error: unknown) => void;
};

/** A download is never released unless its preparation was durably audited.
 * HTTP completion does NOT assert that a person saved/opened the file. */
export function quoteExportDelivery(deps: Dependencies) {
  return async (req: Request, res: Response) => {
    res.set({ "Cache-Control": "no-store, private", Pragma: "no-cache", "X-Content-Type-Options": "nosniff" });
    if (req.method !== "GET") return res.status(405).set("Allow", "GET").end();
    const status = req.query.status;
    if (status !== undefined && (typeof status !== "string" || !["all", "draft", "needs_review", ...COMMERCIAL_STAGES].includes(status)))
      return res.status(400).json({ code: "INVALID_EXPORT_FILTER", message: "Invalid quote stage filter" });
    const { campaign, content } = req.query;
    if ([campaign, content].some(value => value !== undefined &&
      (typeof value !== "string" || (value !== "all" && acquisitionTag(value) !== value))))
      return res.status(400).json({ code: "INVALID_EXPORT_FILTER", message: "Invalid campaign filter" });
    const exportId = randomUUID(), now = new Date();
    let actor: ExportActor | null = null, started = false, prepared = false;
    const details: Record<string, any> = {
      exportId, format: "csv", schemaVersion: QUOTE_EXPORT_VERSION, requestedAt: now.toISOString(),
      scope: "all_authorized_quotes",
      statusFilter: typeof status === "string" ? normalizeSalesStageFilter(status) : "all",
      campaignFilter: typeof campaign === "string" ? campaign : "all",
      contentFilter: typeof content === "string" ? content : "all",
    };
    const audit = (action: string) => deps.audit({
      userId: actor!.id, actorRole: "admin", action, entityType: "quote_export", entityId: exportId,
      details: { ...details, protectedDetailsIncluded: actor!.canManage, impersonating: actor!.impersonating },
    });
    try {
      actor = await deps.actor(req);
      if (!actor) return res.status(401).json({ message: "Authentication required" });
      await audit("quote.csv_export_requested");
      started = true;
      // Defense in depth: older callers may still pass the retired filter.
      // The collection loader and CSV rows use the same presentation placement.
      const quotes = (await deps.quotes(req)).filter(q => matchesSalesStage(q, details.statusFilter) &&
        matchesMarketingTag(q, "campaign", details.campaignFilter) &&
        matchesMarketingTag(q, "content", details.contentFilter));
      const related = await deps.related(quotes.map(q => q.id), actor.canManage, now);
      const options = { related, exportId, generatedAt: now.toISOString() };
      const chunks = function* () { yield "\uFEFF"; yield* quoteOperationsCsvChunks(quotes, options); };
      const hash = createHash("sha256");
      let bytes = 0;
      // Validate and fingerprint the same in-memory observations before releasing
      // any bytes. No second database read or temporary customer-data file.
      for (const chunk of chunks()) { hash.update(chunk, "utf8"); bytes += Buffer.byteLength(chunk, "utf8"); }
      const filename = `quote-operations-${now.toISOString().slice(0, 10)}-${exportId.slice(0, 8)}.csv`;
      Object.assign(details, {
        rowCount: quotes.length, columnCount: quoteOperationsHeaders().length, filename,
        bytes, sha256: hash.digest("hex"),
      });
      await audit("quote.csv_export_prepared");
      prepared = true;
      if (res.destroyed) { await audit("quote.csv_export_response_aborted"); return; }
      let terminal = false;
      const finished = (action: string) => {
        if (terminal) return;
        terminal = true;
        void audit(action).catch(deps.reportFailure);
      };
      res.once("finish", () => finished("quote.csv_export_response_completed"));
      res.once("close", () => { if (!res.writableFinished) finished("quote.csv_export_response_aborted"); });
      res.set({
        "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"`,
        "X-Export-Reference": exportId,
      });
      for (const chunk of chunks()) {
        if (res.destroyed) return;
        if (!res.write(chunk)) await new Promise<void>((resolve, reject) => {
          const cleanup = () => { res.off("drain", drained); res.off("close", closed); res.off("error", failed); };
          const drained = () => { cleanup(); resolve(); };
          const closed = () => { cleanup(); reject(new Error("Export response closed")); };
          const failed = (error: Error) => { cleanup(); reject(error); };
          res.once("drain", drained); res.once("close", closed); res.once("error", failed);
        });
      }
      res.end();
    } catch (error) {
      if (res.destroyed) {
        if (started && !prepared) {
          try { await audit("quote.csv_export_response_aborted"); } catch (auditError) { deps.reportFailure(auditError); }
        }
        return;
      }
      deps.reportFailure(error);
      if (started && actor) {
        try { await audit("quote.csv_export_failed"); } catch (auditError) { deps.reportFailure(auditError); }
      }
      if (!res.headersSent && !res.destroyed) res.status(503).json({
        code: "QUOTE_EXPORT_UNAVAILABLE", exportId,
        message: "Export could not be prepared and audited. No CSV was released. Please retry.",
      });
      else if (!res.destroyed) res.destroy();
    }
  };
}
