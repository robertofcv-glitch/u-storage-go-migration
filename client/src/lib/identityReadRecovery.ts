/** Only current-identity GETs use this budget. Never reuse for original actions. */
export const identityRetryDelays = [1000, 3000] as const;
export function transientIdentityFailure(error: unknown): boolean {
  const value = error as { status?: number; code?: string; retryable?: boolean };
  if (value?.retryable === false) return false;
  return value?.code === "IDENTITY_NETWORK_UNAVAILABLE" ||
    value?.status === 429 || value?.status === 502 || value?.status === 504 ||
    (value?.status === 503 && /^IDENTITY_UNAVAILABLE_(provider-session|provider-user|preferences|account-response)$/.test(value.code || ""));
}
