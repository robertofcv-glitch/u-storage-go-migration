import { z } from "zod";
import { campaignSignature, type CampaignEvidence, type CampaignSession } from "./campaignAttribution";
import { commercialConversionStage } from "./commercialReporting";
import type { CampaignLink } from "./campaignLinks";
export const CAMPAIGN_TIMEZONE = "America/Mexico_City";
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value =>
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value);
export const campaignReportSchema = z.object({
  startDate: day, endDate: day, environment: z.enum(["published", "preview", "legacy"]).default("published"),
  touch: z.enum(["first", "last"]).default("first"),
}).strict().refine(v => v.startDate <= v.endDate &&
  Date.parse(v.endDate) - Date.parse(v.startDate) < 366 * 86400000);
export type CampaignRange = z.infer<typeof campaignReportSchema>;
// Mexico City stopped DST in 2022. Campaign data begins after that change.
export function campaignBounds(range: CampaignRange) {
  if (range.startDate < "2023-01-01") throw new Error("INVALID_RANGE");
  return { start: Date.parse(`${range.startDate}T00:00:00-06:00`),
    until: Date.parse(`${range.endDate}T00:00:00-06:00`) + 86400000 };
}
export type CampaignViewRow = { id: string; createdAt: Date | string; evidence: CampaignEvidence | null; event?: string | null };
export type CampaignQuoteRow = { id: string; isPartial: boolean | null; evidence: CampaignEvidence | null;
  quoteOrigin?: string | null; commercialStage?: string | null; finalReview?: unknown; [key: string]: unknown };
export function aggregateCampaignReport(
  library: CampaignLink[], views: CampaignViewRow[], quotes: CampaignQuoteRow[], range: CampaignRange,
) {
  const bounds = campaignBounds(range);
  const cohort = (s: CampaignSession) => s.startedAt >= bounds.start && s.startedAt < bounds.until;
  const sessions = new Map<string, CampaignSession>();
  // Only persisted sanitized server evidence enters here. Historical timestamps
  // must not be run through the *capture-time* 30-minute validator.
  for (const row of views) if (row.evidence?.status === "recorded") {
    const s = row.evidence.session;
    if (!cohort(s)) continue;
    const previous = sessions.get(s.id);
    if (!previous || s.activeAt > previous.activeAt) sessions.set(s.id, s);
  }
  const signatures = new Map<string, string[]>();
  for (const link of library) {
    const key = campaignSignature({ ...link, landingPage: link.landingPath,
      utmContent: link.utmContent || undefined, utmTerm: link.utmTerm || undefined });
    signatures.set(key, [...(signatures.get(key) || []), link.id]);
  }
  const match = (s: CampaignSession) => {
    const ids = signatures.get(campaignSignature(s[range.touch]));
    return ids?.length === 1 ? ids[0] : null;
  };
  const result = new Map(library.map(link => [link.id, { id: link.id, name: link.name || link.utmCampaign,
    url: link.url, visits: 0, sessions: 0, submittedQuotes: 0, bookings: 0, contactClicks: 0,
    quoteConversion: null as number | null, bookingConversion: null as number | null }]));
  const selected = new Map<string, Set<string>>();
  let unmatchedSessions = 0, legacyQuotes = 0, unattributedQuotes = 0;
  let excludedQuotes = 0, assistedQuotes = 0, unavailableQuotes = 0, quotesWithoutRecordedSession = 0;
  for (const view of views) {
    if (view.event || view.evidence?.status !== "recorded" || !cohort(view.evidence.session)) continue;
    const s = view.evidence.session, id = s.id;
    const linkId = match(s);
    if (linkId) {
      const ids = selected.get(id) || new Set<string>();
      if (!ids.has(linkId)) { ids.add(linkId); result.get(linkId)!.sessions++; }
      selected.set(id, ids);
    }
  }
  unmatchedSessions = [...sessions.keys()].filter(id => !selected.has(id)).length;
  for (const view of new Map(views.map(v => [v.id, v])).values()) if (view.evidence?.status === "recorded") {
    const row = cohort(view.evidence.session) ? result.get(match(view.evidence.session) || "") : undefined;
    if (row) { if (view.event === "whatsapp" || view.event === "phone" || view.event === "email") row.contactClicks++;
      else row.visits++; }
  }
  const converted = new Map<string, Set<string>>(), booked = new Map<string, Set<string>>();
  for (const quote of new Map(quotes.map(q => [q.id, q])).values()) {
    if (quote.isPartial !== false) continue;
    if (!quote.evidence) { legacyQuotes++; continue; }
    if (quote.evidence.status !== "recorded") {
      unattributedQuotes++;
      if (quote.evidence.status === "excluded") excludedQuotes++;
      else if (quote.evidence.status === "assisted") assistedQuotes++;
      else unavailableQuotes++;
      continue;
    }
    const s = quote.evidence.session;
    if (!cohort(s)) continue;
    // Quote first/last is frozen at submission, not replaced by a later website
    // arrival. Numerator session must also belong to this link's denominator.
    const linkId = match(s), row = result.get(linkId || "");
    if (!row) { unattributedQuotes++; continue; }
    row.submittedQuotes++;
    const booking = !!commercialConversionStage(quote);
    if (booking) row.bookings++;
    if (selected.get(s.id)?.has(linkId!)) {
      const c = converted.get(linkId!) || new Set<string>(); c.add(s.id); converted.set(linkId!, c);
      if (booking) { const b = booked.get(linkId!) || new Set<string>(); b.add(s.id); booked.set(linkId!, b); }
    } else quotesWithoutRecordedSession++;
  }
  for (const row of result.values()) if (row.sessions) {
    row.quoteConversion = (converted.get(row.id)?.size || 0) / row.sessions * 100;
    row.bookingConversion = (booked.get(row.id)?.size || 0) / row.sessions * 100;
  }
  return { ...range, timezone: CAMPAIGN_TIMEZONE, links: [...result.values()],
    coverage: { legacyQuotes, unattributedQuotes, unmatchedSessions, excludedQuotes,
      assistedQuotes, unavailableQuotes, quotesWithoutRecordedSession },
    definitions: [
      "Cohorte: sesiones iniciadas entre 00:00 del primer día y 00:00 del día posterior al último, America/Mexico_City.",
      "Resultados acumulados de esa cohorte al consultar; cada cotización enviada se cuenta una vez, no sus borradores ni pagos.",
      "Reservas comerciales: Cerrada – Programada o Cerrada – Realizada; no equivalen a cobros verificados.",
      "Conversiones: sesiones distintas convertidas / sesiones registradas del mismo enlace y modelo × 100. Sin denominador: no disponible.",
      "Primera y última llegada se consultan por separado, según la evidencia registrada en cada evento. La solicitud se congela al enviarla.",
      "En última llegada, una sesión con varias campañas puede figurar una vez por enlace; no se deben sumar sesiones entre enlaces.",
      "Visitas son páginas registradas, no personas ni clics del sitio de origen. Clics de contacto no demuestran conversaciones.",
      "Datos históricos sin contenido o sesión: no disponibles; no se reconstruyen. La historia comercial de 30 días permanece separada.",
    ] };
}
