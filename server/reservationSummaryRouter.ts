import { Router } from "express";
import { requireQuoteViewing } from "./quoteViewingAccess";
import { loadReservationSummary } from "./reservationSummaryData";
import { reservationSummaryPdf, summaryFilename } from "./reservationSummaryPdf";

export function reservationSummaryRouter() {
  const router = Router();
  router.get("/admin/quotes/:quoteId/summary.pdf", requireQuoteViewing, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const language = req.query.language ?? "es";
    if (language !== "es" && language !== "en") return res.status(400).json({ message: "Language must be es or en" });
    try {
      const data = await loadReservationSummary(req.params.quoteId);
      const pdf = await reservationSummaryPdf(data, language);
      res.set({ "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${summaryFilename(data.quote.quoteNumber || data.quote.id, language)}"` });
      res.send(pdf);
    } catch (error) {
      res.status((error as { status?: number }).status === 404 ? 404 : 503).json({
        code: "SUMMARY_UNAVAILABLE", message: "Saved summary evidence could not be verified. Please retry.",
      });
    }
  });
  return router;
}
