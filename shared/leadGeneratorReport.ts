import { z } from "zod";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

export const LEAD_REPORT_TIMEZONE = "America/Mexico_City";
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});
export const leadReportFiltersSchema = z.object({
  period: z.enum(["this_month", "last_month", "custom"]).default("this_month"),
  from: day.optional(), to: day.optional(),
}).strict().refine(v => v.period !== "custom" || (!!v.from && !!v.to && v.from <= v.to), "Invalid custom range");
export type LeadReportFilters = z.input<typeof leadReportFiltersSchema>;
export type LeadCohort = { from: string; to: string; timezone: string; start: string; endExclusive: string };

export function leadCohort(filters: LeadReportFilters, now = new Date()): LeadCohort {
  const parsed = leadReportFiltersSchema.parse(filters);
  let from = parsed.from!, to = parsed.to!;
  if (parsed.period !== "custom") {
    const local = formatInTimeZone(now, LEAD_REPORT_TIMEZONE, "yyyy-MM-dd");
    const [year, month] = local.split("-").map(Number);
    const start = new Date(Date.UTC(year, month - 1 - (parsed.period === "last_month" ? 1 : 0), 1));
    from = start.toISOString().slice(0, 10);
    to = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  }
  const next = new Date(`${to}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return { from, to, timezone: LEAD_REPORT_TIMEZONE,
    start: fromZonedTime(`${from}T00:00:00`, LEAD_REPORT_TIMEZONE).toISOString(),
    endExclusive: fromZonedTime(`${next.toISOString().slice(0, 10)}T00:00:00`, LEAD_REPORT_TIMEZONE).toISOString() };
}

export type LeadMetrics = {
  leads: number;
  /** Commercial conversions: current closed-booked or closed-performed, not paid evidence. */
  confirmed: number | null;
  conversionRate: number | null;
  currentConfirmed: number | null;
  performed: number | null;
  cancelledAfterConfirmation: number | null;
  confirmationNeedsReview: number | null;
};
export type GeneratorRow = LeadMetrics & { employeeId: string; name: string; isCurrentPerson: boolean; rank: number | null };
export type LeadGeneratorReport = {
  asOf: string;
  cohort: LeadCohort;
  personal: LeadMetrics;
  team: LeadMetrics;
  employees: GeneratorRow[];
  excluded: Array<LeadMetrics & { segment: "unattributed" | "non_staff" | "unresolved_staff" }>;
  coverage: {
    attribution: "available";
    finance: "available" | "unavailable";
    outcomes: "available" | "unavailable";
    undatedSubmitted: number;
    reason?: "schema_or_access_required" | "dependency_unavailable";
    supportReference?: string;
  };
};

/** Internal evidence only. Never serialize quote-level identities to the viewer.
 * The generator and commercial owner are independent of payment record actors. */
export type LeadCreditEvidence = {
  quoteId: string;
  submittedAt: Date | string;
  leadGeneratorId: string | null;
  generatorKind: "staff" | "non_staff" | "unattributed";
  bookingSalespersonId: string | null;
};
