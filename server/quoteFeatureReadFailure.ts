import { randomUUID } from "node:crypto";
import type { Response } from "express";
import { logEvent, safeErrorMetadata } from "./privateLogging";
import type { QuoteFeatureReadStage } from "./quoteReadContract";
import type { SentSection } from "@shared/sentFollowupRead";
import { databaseTargetReference } from "./db";

export function sentSectionFailure(error: unknown, stage: QuoteFeatureReadStage): SentSection {
  // HTTP authority/identity errors are never advisory data.
  if ([401, 403, 404].includes(Number((error as { status?: number })?.status))) throw error;
  const code = safeErrorMetadata(error).code;
  const errorClass = ["42P01", "42703", "42883", "42501", "25006"].includes(String(code)) ? "setup" : "technical";
  const supportReference = randomUUID();
  logEvent("quote.read_failed", { error, stage, supportReference, databaseTargetReference, status: errorClass === "setup" ? 503 : 500, result: "failed" }, "error");
  return { status: "unavailable", supportReference, errorClass, stage };
}

/** Fail closed, without exposing SQL/customer data or inventing empty evidence.
 * This reports a failed read; it neither repairs schema nor grants capability. */
export function quoteFeatureReadFailure(
  res: Pick<Response, "status" | "json" | "set">,
  error: unknown,
  stage: QuoteFeatureReadStage,
  responseCode?: "SALES_ATTRIBUTION_UNAVAILABLE",
) {
  const code = safeErrorMetadata(error).code;
  const setup = ["42P01", "42703", "42883", "42501", "25006"].includes(String(code));
  const supportReference = randomUUID();
  const status = setup || responseCode ? 503 : 500;
  logEvent("quote.read_failed", { error, stage, supportReference, databaseTargetReference, status, result: "failed" }, "error");
  return res.set("Cache-Control", "no-store").status(status).json({
    code: responseCode || (setup ? "QUOTE_READ_SETUP_REQUIRED" : "QUOTE_READ_UNAVAILABLE"),
    supportReference,
    message: "Quote information could not be verified. No changes were made. Use the support reference for review.",
  });
}
