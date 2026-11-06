import { inspectWebsiteTelemetryStorage, websiteTelemetryDisabled } from "./db";
import { safeErrorMetadata, logEvent } from "./privateLogging";
import type { WebsiteCollectionFailure, WebsiteCollectionStatus } from "@shared/websiteAnalytics";

let lastCommittedAt: string | null = null;
let lastFailureAt: string | null = null;
let lastFailure: WebsiteCollectionFailure | null = null;
let lastAttemptFailed = false;
const startedAt = new Date().toISOString();

export function websiteCollectionFailure(error: unknown): WebsiteCollectionFailure {
  if ((error as { code?: string })?.code === "TELEMETRY_DISABLED") return "disabled";
  const code = safeErrorMetadata(error).code;
  if (code === "42P01" || code === "42703") return "storage-unavailable";
  if (code === "25006") return "read-only";
  if (code === "42501") return "permission-denied";
  if (["57014", "55P03", "53300", "ETIMEDOUT", "ECONNREFUSED", "ECONNRESET", "08001", "08006"].includes(String(code)))
    return "connection-unavailable";
  return "write-failed";
}
export function recordWebsiteCollectionFailure(error: unknown) {
  const reason = websiteCollectionFailure(error);
  // An explicit off switch is a choice, not a storage incident: do not log it
  // or let it replace the last real failure evidence.
  if (reason === "disabled") return reason;
  // Only fixed classifications, never payloads, paths, session IDs or DB text.
  if (reason !== lastFailure || !lastFailureAt || Date.now() - Date.parse(lastFailureAt) > 60000)
    logEvent("website.collection_failed", { reason }, "warn");
  lastFailureAt = new Date().toISOString();
  lastFailure = reason;
  lastAttemptFailed = true;
  return reason;
}
export function recordWebsiteCollectionCommit() {
  lastCommittedAt = new Date().toISOString();
  lastAttemptFailed = false;
  // Retain the last failure as incident evidence, without claiming history complete.
}
export async function websiteCollectionStatus(environment: "preview" | "published"): Promise<WebsiteCollectionStatus> {
  let storageFailure: WebsiteCollectionFailure | null = null;
  try { await inspectWebsiteTelemetryStorage(); }
  catch (error) { storageFailure = websiteCollectionFailure(error); }
  const disabled = websiteTelemetryDisabled();
  const reason = disabled ? "disabled" : storageFailure || (lastAttemptFailed ? lastFailure : null);
  const state = disabled ? "disabled" : reason ? "unavailable" : lastCommittedAt ? "recording" : "unverified";
  return { environment, state,
    diagnostics: { collection: disabled ? "disabled" : "enabled", inspection: "read-only",
      storage: storageFailure ? "unavailable" : "checks-passed", reason: storageFailure,
      writeVerification: "not-attempted" },
    reason, checkedAt: new Date().toISOString(),
    processStartedAt: startedAt, lastCommittedAt, lastFailureAt, lastFailure,
    scope: "current-process", historicalCompleteness: "unknown" };
}
