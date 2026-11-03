import { randomUUID } from "node:crypto";
import { logEvent } from "./privateLogging";
import { databaseTargetReference } from "./db";

// Authored dependencies, never identifiers parsed from a database error.
export const leadReportStages = {
  "lead-report-transaction": [],
  "lead-report-clock": [],
  "lead-report-attribution": ["quotes", "users", "quote_activity_log", "quote_status_history", "quote_audit_events"],
  "lead-report-finance": ["quote_offer_revisions", "quote_payment_receipts", "quote_customer_decisions", "quote_finance_events", "operational_services", "service_collections"],
  "lead-report-outcomes": ["quote_service_completions", "service_physical_completions"],
  "lead-report-offers": ["quote_offer_revisions"],
  "lead-report-receipts": ["quote_payment_receipts"],
  "lead-report-decisions": ["quote_customer_decisions"],
  "lead-report-events": ["quote_finance_events"],
  "lead-report-services": ["operational_services"],
  "lead-report-collections": ["service_collections"],
  "lead-report-completions": ["quote_service_completions"],
  "lead-report-physical": ["service_physical_completions"],
} as const;

export type LeadReportStage = keyof typeof leadReportStages;

export function leadReportDependencyReason(error: unknown): "schema_or_access_required" | "dependency_unavailable" {
  let current = error as { code?: unknown; cause?: unknown } | null;
  for (let depth = 0; current && depth < 8; depth++, current = current.cause as typeof current)
    if (["42P01", "42703", "42501"].includes(String(current.code))) return "schema_or_access_required";
  return "dependency_unavailable";
}

export function createLeadReportDiagnostics(supportReference = randomUUID()) {
  let recorded = false;
  let originalReason: ReturnType<typeof leadReportDependencyReason> | undefined;
  const failed = (stage: LeadReportStage, error: unknown) => {
    recorded = true;
    originalReason = leadReportDependencyReason(error);
    logEvent("lead_report.failed", { stage, error, supportReference,
      databaseTargetReference,
      reportDependencies: leadReportStages[stage],
      accountMode: process.env.FRESH_LAUNCH_MODE === "true" ? "fresh-launch" : "existing-platform" }, "error");
  };
  return {
    supportReference,
    failureReason: (error: unknown) => originalReason ?? leadReportDependencyReason(error),
    sectionFailed(stage: "lead-report-finance" | "lead-report-outcomes", error: unknown) {
      if (!recorded) failed(stage, error);
      const reason = originalReason!;
      recorded = false;
      originalReason = undefined;
      return reason;
    },
    async read<T>(stage: LeadReportStage, work: () => PromiseLike<T>): Promise<T> {
      try { return await work(); } catch (error) { failed(stage, error); throw error; }
    },
    transactionFailed(error: unknown) {
      // The original query was recorded before savepoint/transaction rollback.
      // Never replace its classification with a secondary rollback error.
      if (!recorded) failed("lead-report-transaction", error);
    },
  };
}
