import { randomUUID } from "node:crypto";
import type { Response } from "express";
import { logEvent, safeErrorMetadata } from "./privateLogging";
import { serviceCommandFailureCode, serviceCommandFailureMessage, serviceCommandStatusCode } from "@shared/serviceCommandFailure";

export const serviceCompletionSteps = new Set(["completion-eligibility", "physical-evidence", "completion-feedback",
  "preparation-version", "service-progression", "commercial-recognition", "completion-history", "completion-receipt", "completion-commit"]);
const failureSteps = new WeakMap<object, string>();
export function tagServiceCompletionFailure(error: unknown, step: string) {
  if (error && typeof error === "object" && serviceCompletionSteps.has(step)) failureSteps.set(error, step);
}

/** Command endpoints return only authored messages, including for validation errors. */
export function serviceCommandFailure(res: Pick<Response, "status" | "json" | "set">, error: any) {
  const sqlCode = safeErrorMetadata(error).code;
  const conflict = sqlCode === "40001" || sqlCode === "40P01";
  const missingSetup = sqlCode === "42P01" || sqlCode === "42703" || sqlCode === "42883";
  const status = conflict ? 409 : missingSetup ? 503 : error?.name === "ZodError" ? 400
    : (Number.isInteger(error?.status) && error.status >= 400 && error.status < 500) || error?.status === 503
      ? error.status : 500;
  if (status === 500) return unexpectedServiceOperationFailure(res, error);
  const code = conflict ? "SERVICE_VERSION_CHANGED" : serviceCommandFailureCode(error?.code) ? error.code : serviceCommandStatusCode(status);
  logServiceOperationFailure(error, status);
  return res.set("Cache-Control", "no-store").status(status).json({ code, message: serviceCommandFailureMessage(code, "es") });
}

/** Authored classifications only. Never log payloads, SQL, identities or messages. */
export function logServiceOperationFailure(error: unknown, status: number, supportReference?: string) {
  const failureClass = status === 401 || status === 403 ? "permission"
    : status === 503 ? "setup"
    : status === 409 ? "version-or-eligibility" : status < 500 ? "validation" : "technical";
  logEvent("service.operation_failed", {
    error, status, supportReference, failureClass, result: status < 500 ? "blocked" : "failed",
    stage: error && typeof error === "object" ? failureSteps.get(error) : undefined,
  }, status < 500 ? "warn" : "error");
}

export function unexpectedServiceOperationFailure(res: Pick<Response, "status" | "json" | "set">, error: unknown) {
  const supportReference = randomUUID();
  logServiceOperationFailure(error, 500, supportReference);
  return res.set("Cache-Control", "no-store").status(500).json({
    code: "SERVICE_OPERATION_FAILED", supportReference,
    message: serviceCommandFailureMessage("SERVICE_OPERATION_FAILED", "es"),
  });
}
