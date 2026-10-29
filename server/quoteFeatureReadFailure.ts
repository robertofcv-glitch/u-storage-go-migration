import { randomUUID } from "node:crypto";
import type { Response } from "express";
import { logEvent, safeErrorMetadata } from "./privateLogging";
import type { QuoteFeatureReadStage } from "./quoteReadContract";

/** Fail closed, without exposing SQL/customer data or inventing empty evidence.
 * This reports a failed read; it neither repairs schema nor grants capability. */
export function quoteFeatureReadFailure(
  res: Pick<Response, "status" | "json" | "set">,
  error: unknown,
  stage: QuoteFeatureReadStage,
  responseCode?: "SALES_ATTRIBUTION_UNAVAILABLE",
) {
  const code = safeErrorMetadata(error).code;
  const setup = ["42P01", "42703", "42501", "25006"].includes(String(code));
  const supportReference = randomUUID();
  const status = setup || responseCode ? 503 : 500;
  logEvent("quote.read_failed", { error, stage, supportReference, status, result: "failed" }, "error");
  return res.set("Cache-Control", "no-store").status(status).json({
    code: responseCode || (setup ? "QUOTE_READ_SETUP_REQUIRED" : "QUOTE_READ_UNAVAILABLE"),
    supportReference,
    message: "Quote information could not be verified. No changes were made. Use the support reference for review.",
  });
}
