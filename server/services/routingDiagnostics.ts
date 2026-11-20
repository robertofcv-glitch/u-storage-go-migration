/** Authored classifications only; never populate these from provider text. */
export const routingFailureCodes = new Set([
  "INVALID_ADDRESS", "NOT_CONFIGURED", "ROUTES_NOT_ENABLED", "KEY_RESTRICTED",
  "BILLING_DISABLED", "REQUEST_DENIED", "RATE_LIMITED", "NO_ROUTE",
  "INVALID_RESPONSE", "TIMEOUT", "PROVIDER_UNAVAILABLE",
] as const);
export type DistanceErrorCode = typeof routingFailureCodes extends Set<infer T> ? T : never;

export const routingFailureStages = new Set([
  "input", "configuration", "request", "response-decode", "provider-response",
  "route-validation", "geometry-validation",
] as const);
export type RoutingFailureStage = typeof routingFailureStages extends Set<infer T> ? T : never;
