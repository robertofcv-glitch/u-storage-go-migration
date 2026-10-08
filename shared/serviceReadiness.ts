export const SERVICE_IDS = ["payments", "email", "whatsapp", "crm", "audio"] as const;
export type ServiceId = typeof SERVICE_IDS[number];
export type CredentialPresence = "present" | "missing" | "unknown";
export interface ServiceReadiness {
  credentials: CredentialPresence;
  credentialSource: string;
  liveProof: "unverified";
  migrationBlocked: boolean;
  enabled: boolean;
  available: boolean;
  reason: string;
}

/** Configuration and synthetic tests are never proof of provider authorization. */
export function serviceReadiness(
  credentials: CredentialPresence, credentialSource: string,
  migrationBlocked: boolean, enabled = true,
): ServiceReadiness {
  return {
    credentials, credentialSource, liveProof: "unverified", migrationBlocked, enabled,
    available: false,
    reason: migrationBlocked ? "migration_paused" : !enabled ? "disabled"
      : credentials === "missing" ? "not_configured"
      : credentials === "unknown" ? "configuration_unknown" : "approval_required",
  };
}
