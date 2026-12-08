import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { quoteReadIdentifiers, quoteReadStages } from "./quoteReadContract";
import { accountSchemaLogIdentifiers } from "./accountSchemaContract";
import { quotePersistenceIdentifiers } from "./quotePersistenceContract";
import { budgetStages, budgetReasons } from "./services/quoteBudgetDiagnostics";
import { fleetReadIdentifiers } from "./fleetReadContract";
import { deletionGuardNames } from "./adminDeletion/policy";
import { assistedWriteStages } from "./services/assistedWriteDiagnostics";
import { routingFailureCodes, routingFailureStages } from "./services/routingDiagnostics";
import { contestDeliveryCodes, contestDeliveryStages } from "./contestDeliveryContract";

type Level = "log" | "info" | "warn" | "error" | "debug" | "trace" | "dir" | "table" |
  "assert" | "count" | "countReset" | "time" | "timeEnd" | "timeLog" | "group" | "groupCollapsed" | "dirxml";
type Event = "http.request" | "http.error" | "server.started" | "server.start_failed" |
  "server.stopping" | "server.stopped" | "auth.proxy_failed" | "database.pool_idle_error" |
  "blog.action_failed" | "blog.view_count_failed" | "website.collection_failed" | "service.survey_failed" |
  "pricing.configuration_write_failed" | "quote.contact_failed" |
  "lead_report.failed" | "quote.test_failed" | "contest.delivery_failed" |
  "clara.stage" |
   "quote.budget_rejected" | "quote.budget_unavailable" | "quote.budget_readiness" | "quote.budget_rollback_failed" |
  "admin.database_view_audit_unavailable" | "company.creation_failed" | "partner.document_operation_failed" |
  "partner.quality_operation_failed" | "auth.reset_delivery_failed" | "auth.identity_failed" | "email.sent" | "email.failed" |
  "auth.schema_checked" | "auth.schema_repair" | "auth.access_blocked" | "auth.setup" | "auth.identity_connected" | "partner.team_schema" |
  "catalog.branches_loaded" | "catalog.branches_failed" | "catalog.branch_update_blocked" | "catalog.branch_update_failed" | "dispatch.operation_failed" | "dispatch.schema_unavailable" |
  "quote.schema_checked" | "quote.schema_repair" | "quote.persistence_failed" | "service.operation_failed" |
   "quote.notification_schema" | "quote.notification_failed" | "quote.read_schema" | "quote.list_failed" | "quote.read_failed" |
   "admin.deletion_schema" | "admin.deletion_failed" | "admin.history_retention_install" | "staff.access_failed" | "admin.invitation_failed" | "admin.invitation_phase" |
  "email.attachment_sent" | "email.attachment_failed" | "email.connection_failed" |
   "provider.places_failed" | "provider.place_details_failed" | "provider.routing_failed" | "worker.failed" | "worker.completed" | "outbound.retired" |
  "platform.role_guard_install" | "platform.capture_grant" | "platform.commercial_grant" | "quote.manual_loss_install" | "quote.acquisition_guard_install" | "service.preparation_guard_install" | "quote.correction_setup";
const context = new AsyncLocalStorage<{ requestId: string }>();
const levels: Level[] = ["log", "info", "warn", "error", "debug", "trace", "dir", "table",
  "assert", "count", "countReset", "time", "timeEnd", "timeLog", "group", "groupCollapsed", "dirxml"];
const codes = new Set([
  "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET",
   "23505", "23503", "42501", "42P01", "42703", "25001", "25006", "57014", "53300", "08001", "08006", "55P03", "P0001", "28P01", "28000",
  "rate_limit_exceeded", "invalid_api_key", "authentication_error",
  "permission_error", "overloaded_error", "invalid_request_error",
  "CONTACT_SETUP_REQUIRED",
  "LOSS_INSTALL_SOURCE", "LOSS_INSTALL_PREREQUISITES", "LOSS_INSTALL_GUARD_DRIFT",
  "LOSS_INSTALL_READINESS_DRIFT", "LOSS_INSTALL_TRIGGER_DRIFT", "LOSS_INSTALL_VERIFY",
  "SERVICE_PREPARATION_INSTALL_SOURCE", "SERVICE_PREPARATION_INSTALL_PREREQUISITES",
  "SERVICE_PREPARATION_INSTALL_DRIFT", "SERVICE_PREPARATION_INSTALL_VERIFY",
]);
const errorTypes = new Set(["Error", "TypeError", "SyntaxError", "RangeError", "APIError",
  "AuthenticationError", "PermissionDeniedError", "RateLimitError", "ConnectionError"]);

export function safeErrorMetadata(error: unknown, depth = 0): Record<string, string | number> {
  if (!error || typeof error !== "object") return {};
  // Never stringify errors: SDK/DB errors can embed headers, SQL parameters,
  // reset URLs, provider bodies, and customer data in message/cause/stack.
  try {
    const value = error as Record<string, unknown>;
    const result: Record<string, string | number> = {};
    if (typeof value.name === "string" && errorTypes.has(value.name)) result.errorType = value.name;
    // PostgreSQL SQLSTATE values are fixed classifications, never customer data.
    if (typeof value.code === "string" && (codes.has(value.code) || /^(?:[0-9]{2}|P0|XX|HV|F0)[0-9A-Z]{3}$/.test(value.code)))
      result.code = value.code;
    const status = value.status ?? value.statusCode ?? (value.response as any)?.status;
    if (typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599) result.providerStatus = status;
    // Drizzle wraps PostgreSQL errors in cause. Inspect only bounded, allowlisted
    // classification fields; never print nested message, SQL, parameters or stack.
    if (depth < 7 && value.cause && value.cause !== error) {
      const cause = safeErrorMetadata(value.cause, depth + 1);
      if (!result.code && cause.code) result.code = cause.code;
      if (!result.providerStatus && cause.providerStatus) result.providerStatus = cause.providerStatus;
    }
    return result;
  } catch {
    return {};
  }
}

function sourceLocation(): string | undefined {
  // Inspect our own stack, never the thrown error's stack or filename.
  const frames = new Error().stack?.split("\n") ?? [];
  for (const frame of frames) {
    const match = frame.match(/\/(server\/[a-zA-Z0-9_./-]+\.ts|dist\/index\.cjs):(\d+):\d+/);
    if (match && !match[1].endsWith("/privateLogging.ts")) return `${match[1]}:${match[2]}`;
  }
}

let output: (line: string) => void = line => process.stdout.write(`${line}\n`);

const schemaComponents = new Set([
  "users", "user_roles", "admin_permissions", "sessions", "auth_identities",
  "initial_admin_claims", "platform_roles", "platform_role_modules", "mover_profiles",
  "companies", "company_memberships", "partner_company_memberships", "existing_staff_signup_exemptions",
  "auth_identities.subject", "auth_identities.user_id", "initial_admin_claims.key",
  "quotes", "guest_quote_submissions", "quote_access_rate_limits",
  "quote_client_intakes", "client_prospects", "quote_prospects",
]);
const authReasons = new Set([
  "schema-not-ready", "account-mode-disabled", "session-revoked", "identity-mismatch",
  "email-unverified", "staff-signup-required", "account-link-review", "account-inactive",
  "repair-digest-mismatch", "repair-not-applied",
  "quote-approval-required", "quote-schema-not-ready", "quote-writer-read-only",
  "quote-inspection-failed", "quote-initializing",
]);

export function logEvent(event: Event, metadata: {
  error?: unknown; method?: string; route?: string; status?: number;
  supportReference?: string;
  databaseTargetReference?: string;
  durationMs?: number; requestId?: string; port?: number; stage?: string;
  result?: string; reason?: string; component?: string; missingCount?: number;
  accountMode?: string;
  failureClass?: string;
  deletionGuard?: string;
  stageDurationMs?: number;
  resultCount?: number; catalogMode?: string;
  quoteStage?: string;
  writeStage?: string;
  missingIdentifiers?: readonly string[];
  reportDependencies?: readonly string[];
  routingCode?: string;
  contestCode?: string;
  routingStage?: string;
  providerStatus?: number;
} = {}, level: "info" | "warn" | "error" = "info"): void {
  const record: Record<string, unknown> = { timestamp: new Date().toISOString(), event, level, ...safeErrorMetadata(metadata.error) };
  const requestId = context.getStore()?.requestId ?? metadata.requestId;
  if (requestId && /^[0-9a-f-]{36}$/.test(requestId)) record.requestId = requestId;
  if (metadata.supportReference && /^[0-9a-f-]{36}$/.test(metadata.supportReference)) record.supportReference = metadata.supportReference;
  if (event === "contest.delivery_failed") {
    if (contestDeliveryStages.has(metadata.stage ?? "")) record.stage = metadata.stage;
    if (contestDeliveryCodes.has(metadata.contestCode ?? "") || /^[0-9A-Z]{5}$/.test(metadata.contestCode ?? ""))
      record.contestCode = metadata.contestCode;
    if (["failed", "review"].includes(metadata.result ?? "")) record.result = metadata.result;
  }
  if (event === "provider.routing_failed") {
    if (routingFailureCodes.has(metadata.routingCode as any)) record.routingCode = metadata.routingCode;
    if (routingFailureStages.has(metadata.routingStage as any)) record.routingStage = metadata.routingStage;
    if (Number.isInteger(metadata.providerStatus) && metadata.providerStatus! >= 100 && metadata.providerStatus! <= 599)
      record.providerStatus = metadata.providerStatus;
  }
  if (["lead_report.failed", "server.started", "quote.read_failed"].includes(event) && metadata.databaseTargetReference &&
      /^[0-9a-f-]{36}$/.test(metadata.databaseTargetReference)) record.databaseTargetReference = metadata.databaseTargetReference;
  if (metadata.method && /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(metadata.method)) record.method = metadata.method;
  if (metadata.route && (metadata.route === "/[unmatched]" || /^\/[a-zA-Z0-9_/:.*{}-]*$/.test(metadata.route))) record.route = metadata.route;
   if (metadata.stage && (["schema-readiness", "provider-session", "provider-user",
      "local-identity", "preferences", "staff-signup", "client-company", "account-response",
      "completion-eligibility", "physical-evidence", "completion-feedback", "preparation-version", "service-progression",
      "commercial-recognition", "completion-history", "completion-receipt", "completion-commit",
      "invitation-authorization", "invitation-roles", "invitation-history", "invitation-operation", "mover-create", "mover-owner-list",
      "mover-owner-check", "mover-profile-insert", "mover-company-insert", "mover-membership-insert", "mover-audit-insert",
      "assisted-start", "assisted-search", "assisted-save", "assisted-resume", "assisted-finalize", "assisted-recovery", "assisted-access", "sales-results"].includes(metadata.stage)
        || (event === "auth.proxy_failed" && ["proxy-request", "proxy-response", "proxy-body"].includes(metadata.stage))
        || (event === "server.stopping" && ["sigterm", "sigint"].includes(metadata.stage))
        || (event === "lead_report.failed" && /^lead-report-(transaction|clock|attribution|finance|outcomes|offers|receipts|decisions|events|services|collections|completions|physical)$/.test(metadata.stage))
        || quoteReadStages.has(metadata.stage) || (event.startsWith("quote.budget") && budgetStages.has(metadata.stage))
       || (event === "clara.stage" && ["clara-config", "clara-context", "clara-primary", "clara-recovery"].includes(metadata.stage))
        || (event === "partner.document_operation_failed" && ["document-catalogue", "document-review-library", "document-operation"].includes(metadata.stage))
        || (event === "admin.deletion_failed" && ["deletion-prepare", "deletion-unlink", "deletion-owned-records", "deletion-root"].includes(metadata.stage))
        || (event === "admin.invitation_phase" && ["invitation-readiness", "invitation-intent", "invitation-delivery",
          "invitation-outcome", "invitation-provider-verification", "invitation-provider-send"].includes(metadata.stage)))) record.stage = metadata.stage;
  if (metadata.missingIdentifiers) {
    const allowed = event === "dispatch.schema_unavailable" ? fleetReadIdentifiers : event.startsWith("auth.") || event === "partner.team_schema"
      ? accountSchemaLogIdentifiers
      : ["quote.schema_checked", "quote.schema_repair", "quote.persistence_failed"].includes(event)
        ? quotePersistenceIdentifiers : quoteReadIdentifiers;
    record.missingIdentifiers = [...new Set(metadata.missingIdentifiers)]
      .filter(identifier => allowed.has(identifier)).slice(0, 200);
  }
  if (event === "lead_report.failed" && metadata.reportDependencies) {
    const allowed = new Set(["quotes", "users", "quote_activity_log", "quote_status_history", "quote_audit_events",
      "quote_offer_revisions", "quote_payment_receipts", "quote_customer_decisions", "quote_finance_events",
      "operational_services", "service_collections", "quote_service_completions", "service_physical_completions"]);
    record.reportDependencies = [...new Set(metadata.reportDependencies)].filter(value => allowed.has(value));
  }
  if (metadata.result && ["ready", "not-ready", "started", "completed", "failed", "blocked"].includes(metadata.result)) record.result = metadata.result;
  if (event === "quote.test_failed" && ["blocked", "failed", "review"].includes(metadata.result || "")) record.result = metadata.result;
  if (event === "quote.test_failed" && ["storage", "mailbox", "pre-dispatch", "provider-rejected", "uncertain"].includes(metadata.failureClass || ""))
    record.failureClass = metadata.failureClass;
  if (metadata.result && (((event === "platform.role_guard_install" || event === "quote.manual_loss_install" || event === "quote.acquisition_guard_install" || event === "service.preparation_guard_install") && metadata.result === "installed") ||
      ((event === "platform.capture_grant" || event === "platform.commercial_grant") && ["granted", "already-applied", "already-present", "role-absent", "role-inactive"].includes(metadata.result))))
    record.result = metadata.result;
   if (event === "quote.correction_setup") {
     if (metadata.reason && ["managed_schema_missing", "predecessor_missing", "installation_missing", "partial_installation",
       "fingerprint_changed", "binding_disabled", "dependency_schema_missing", "signing_unavailable", "inspection_failed"].includes(metadata.reason))
       record.reason = metadata.reason;
     if (metadata.stage && ["startup", "preview", "execute"].includes(metadata.stage)) record.stage = metadata.stage;
   }
   if (metadata.reason && (authReasons.has(metadata.reason) || (event.startsWith("quote.budget") && budgetReasons.has(metadata.reason))
      || (event === "quote.persistence_failed" && metadata.reason === "storage-measurements-unavailable")
      || (event === "website.collection_failed" && ["storage-unavailable", "read-only",
        "permission-denied", "connection-unavailable", "write-failed"].includes(metadata.reason)))) record.reason = metadata.reason;
  if (metadata.component && schemaComponents.has(metadata.component)) record.component = metadata.component;
  if (event === "outbound.retired" && metadata.component && ["crm_outbox", "pre_quote_notifications", "service_confirmations"].includes(metadata.component))
    record.component = metadata.component;
  if (metadata.accountMode && ["fresh-launch", "existing-platform", "disabled"].includes(metadata.accountMode)) record.accountMode = metadata.accountMode;
  if (event === "admin.deletion_failed" && metadata.deletionGuard && deletionGuardNames.has(metadata.deletionGuard))
    record.deletionGuard = metadata.deletionGuard;
  if (event.startsWith("auth.") && metadata.failureClass && ["provider-timeout", "provider-transport",
    "provider-throttled", "provider-failure", "provider-rejected", "provider-unknown"].includes(metadata.failureClass)) record.failureClass = metadata.failureClass;
  if (event === "service.operation_failed" && metadata.failureClass &&
    ["permission", "version-or-eligibility", "validation", "technical", "setup"].includes(metadata.failureClass))
    record.failureClass = metadata.failureClass;
  if (event.startsWith("auth.") && typeof metadata.stageDurationMs === "number" && Number.isFinite(metadata.stageDurationMs) && metadata.stageDurationMs >= 0)
    record.stageDurationMs = Math.min(Math.round(metadata.stageDurationMs), 3600000);
  if (metadata.catalogMode && ["browse", "search"].includes(metadata.catalogMode)) record.catalogMode = metadata.catalogMode;
  if (metadata.quoteStage && ["readiness", "draft-lock", "draft-lookup", "draft-save", "submit", "claim"].includes(metadata.quoteStage)) record.quoteStage = metadata.quoteStage;
  if (event === "quote.persistence_failed" && metadata.writeStage && assistedWriteStages.has(metadata.writeStage))
    record.writeStage = metadata.writeStage;
  for (const key of ["status", "durationMs", "port", "missingCount", "resultCount"] as const) {
    const value = metadata[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) record[key] = value;
  }
  output(JSON.stringify(record));
}

/**
 * Legacy console calls are contained at the process boundary. Do not attempt
 * regex-based redaction of arbitrary strings: that cannot reliably protect
 * names, encoded MIME messages, SQL values, or new provider credential formats.
 * Keep level, local code location, safe error classification and correlation.
 * Explicit operational metrics should use logEvent's allowlisted schema.
 */
export function installPrivateConsole(sink?: (line: string) => void): () => void {
  const previousOutput = output;
  if (sink) output = sink;
  const methods = console as unknown as Record<Level, (...args: any[]) => void>;
  const original = Object.fromEntries(levels.map(level => [level, methods[level]]));
  for (const level of levels) {
    console[level] = (...args: unknown[]) => {
      const record = {
        timestamp: new Date().toISOString(), event: "application.diagnostic", level, source: sourceLocation(),
        requestId: context.getStore()?.requestId,
        ...Object.assign({}, ...args.map(arg => safeErrorMetadata(arg))),
      };
      output(JSON.stringify(record));
    };
  }
  return () => {
    for (const level of levels) methods[level] = original[level];
    output = previousOutput;
  };
}

export function normalizedRoute(req: Request): string {
  // Only authored Express templates are logged. Unknown paths may contain
  // emails/tokens; never fall back to path, originalUrl, baseUrl or query.
  // Express retains an array for aliases. Use the first authored template as
  // the canonical route; never substitute a concrete request path or ID.
  const authored = req.route?.path;
  const template = Array.isArray(authored) ? authored[0] : authored;
  if (typeof template !== "string" || !/^\/[a-zA-Z0-9_/:.*{}-]*$/.test(template)) {
    // Exact authored account endpoints can fail in middleware before Express
    // has matched a route. Never emit arbitrary paths or query parameters.
    const path = req.originalUrl?.split("?")[0];
    if (path === "/api/__clerk" || path?.startsWith("/api/__clerk/")) return "/api/__clerk/*";
    return ["/api/impersonate/current", "/api/auth/user", "/api/quotes/partial",
      "/api/quotes/calculate-estimate", "/api/quote-access/prepare", "/api/quote-access/claim"].includes(path) ? path : "/[unmatched]";
  }
  // Routers mounted at the fixed /api prefix use relative route templates.
  // No other baseUrl is trusted: nested mounts can contain personal values.
  return req.baseUrl === "/api" ? `/api${template}` : template;
}

export function requestLogging(req: Request, res: Response, next: NextFunction): void {
  const start = performance.now();
  const requestId = randomUUID(); // Ignore caller-controlled correlation headers.
  res.setHeader("X-Request-ID", requestId);
  context.run({ requestId }, () => {
    res.once("finish", () => {
      if (!req.originalUrl.startsWith("/api/") && req.originalUrl !== "/api") return;
      logEvent("http.request", {
        method: req.method, route: normalizedRoute(req), status: res.statusCode,
        durationMs: Math.round(performance.now() - start), requestId,
      });
    });
    next();
  });
}
