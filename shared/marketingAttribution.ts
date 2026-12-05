import { commercialConversionStage, isSubmittedOpportunity } from "./commercialReporting";
import { makeAcquisitionTouch, type QuoteAcquisition } from "./quoteAttribution";

export type MarketingAttributionRow = {
  capture: "public" | "assisted" | "manual_admin" | "unknown";
  evidence: "explicit" | "inferred" | "not_recorded";
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  inferredSource: string | null;
  channel: string | null;
  quotes: number;
  closedMoves: number;
};

export type MarketingAttributionReport = {
  from: string;
  to: string;
  model: "first" | "latest";
  timeZone: "America/Mexico_City";
  totalSubmitted: number;
  notRecorded: number;
  undatedSubmitted: number;
  captureReady?: boolean;
  groups: MarketingAttributionRow[];
};

export type MarketingLead = {
  id: string;
  submittedAt?: string | Date | null;
  quoteOrigin?: string | null;
  isPartial?: boolean | null;
  commercialStage?: string | null;
  finalReview?: Record<string, any> | null;
  acquisition?: QuoteAcquisition | null;
};

/** Historical flat columns mix tags with classifications, so never guess from them. */
export function aggregateMarketingAttribution(
  leads: MarketingLead[], range: { from: string; to: string; start: string; endExclusive: string },
  model: "first" | "latest" = "latest",
): MarketingAttributionReport {
  const report: MarketingAttributionReport = {
    from: range.from, to: range.to, model, timeZone: "America/Mexico_City",
    totalSubmitted: 0, notRecorded: 0, undatedSubmitted: 0, groups: [],
  };
  const groups = new Map<string, MarketingAttributionRow>();
  for (const q of new Map(leads.map(q => [q.id, q])).values()) {
    if (!isSubmittedOpportunity(q)) continue;
    const stamp = q.submittedAt ? new Date(q.submittedAt).getTime() : NaN;
    if (!Number.isFinite(stamp)) { report.undatedSubmitted++; continue; }
    if (stamp < Date.parse(range.start) || stamp >= Date.parse(range.endExclusive)) continue;
    const capture: MarketingAttributionRow["capture"] = q.quoteOrigin === "assisted" ? "assisted"
      : q.quoteOrigin === "manual_admin" ? "manual_admin"
      : ["public", "self_service"].includes(q.quoteOrigin || "") ? "public" : "unknown";
    // Assisted/manual authoring is not evidence of the operator's acquisition.
    const touch = capture === "public" && q.acquisition
      ? model === "first" ? q.acquisition.first : q.acquisition.latest || q.acquisition.first : null;
    const explicit = !!touch && [touch.utmSource, touch.utmMedium, touch.utmCampaign, touch.utmContent, touch.utmTerm]
      .some(value => !!value);
    const row: MarketingAttributionRow = {
      capture, evidence: !touch ? "not_recorded" : explicit ? "explicit" : "inferred",
      utmSource: touch?.utmSource || null, utmMedium: touch?.utmMedium || null,
      utmCampaign: touch?.utmCampaign || null, utmContent: touch?.utmContent || null,
      inferredSource: touch ? touch.classification ||
        makeAcquisitionTouch(touch, touch.capturedAt)?.classification || null : null,
      channel: touch?.channel || null, quotes: 0, closedMoves: 0,
    };
    const key = JSON.stringify(row);
    const entry = groups.get(key) || row;
    entry.quotes++;
    if (commercialConversionStage(q)) entry.closedMoves++;
    groups.set(key, entry);
    report.totalSubmitted++;
    if (!touch) report.notRecorded++;
  }
  report.groups = [...groups.values()].sort((a, b) => b.quotes - a.quotes ||
    JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return report;
}
