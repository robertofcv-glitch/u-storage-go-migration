import { safeErrorMetadata } from "../privateLogging";

export const budgetStages = new Set([
  "budget-signing", "budget-configuration", "budget-connect", "budget-begin",
  "budget-readiness", "budget-cleanup", "budget-lock", "budget-read",
  "budget-write", "budget-commit", "budget-release", "budget-reuse",
]);
export const budgetReasons = new Set([
  "budget-signing-missing", "budget-configuration-invalid", "budget-schema-missing",
  "budget-permission-denied", "budget-read-only", "budget-connectivity",
  "budget-timeout", "budget-capacity", "budget-unknown",
]);

export class BudgetInfrastructureError extends Error {
  rollbackError?: unknown;
  constructor(public stage: string, public cause: unknown) {
    super("Budget infrastructure unavailable");
  }
}

export async function budgetStage<T>(stage: string, work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (error) {
    // Preserve the most specific authored stage and the admission rejection.
    if (error instanceof BudgetInfrastructureError || (error as any)?.isQuoteBudgetError) throw error;
    throw new BudgetInfrastructureError(stage, error);
  }
}

export function budgetFailureMetadata(error: unknown) {
  const stage = error instanceof BudgetInfrastructureError ? error.stage : "budget-read";
  const code = safeErrorMetadata(error).code;
  const reason = stage === "budget-signing" ? "budget-signing-missing"
    : stage === "budget-configuration" ? "budget-configuration-invalid"
    : code === "42P01" || code === "42703" ? "budget-schema-missing"
    : code === "42501" ? "budget-permission-denied"
    : code === "25006" ? "budget-read-only"
    : ["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "08001", "08006", "28P01", "28000"].includes(String(code)) ? "budget-connectivity"
    : ["ETIMEDOUT", "57014", "55P03"].includes(String(code)) ? "budget-timeout"
    : code === "53300" ? "budget-capacity" : "budget-unknown";
  return { error, stage, reason };
}
