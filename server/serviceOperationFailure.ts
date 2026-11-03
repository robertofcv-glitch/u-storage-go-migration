import { randomUUID } from "node:crypto";
import type { Response } from "express";
import { logEvent } from "./privateLogging";

/** Authored classifications only. Never log payloads, SQL, identities or messages. */
export function logServiceOperationFailure(error: unknown, status: number, supportReference?: string) {
  const failureClass = status === 401 || status === 403 ? "permission"
    : status === 409 ? "version-or-eligibility" : status < 500 ? "validation" : "technical";
  logEvent("service.operation_failed", {
    error, status, supportReference, failureClass, result: status < 500 ? "blocked" : "failed",
  }, status < 500 ? "warn" : "error");
}

export function unexpectedServiceOperationFailure(res: Pick<Response, "status" | "json" | "set">, error: unknown) {
  const supportReference = randomUUID();
  logServiceOperationFailure(error, 500, supportReference);
  return res.set("Cache-Control", "no-store").status(500).json({
    code: "SERVICE_OPERATION_FAILED", supportReference,
    message: "The operation could not be completed. Refresh the quote and retry; if it persists, contact support with this reference.",
  });
}
