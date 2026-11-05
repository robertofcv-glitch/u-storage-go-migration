import { logEvent } from "../privateLogging";

type InvitationPhase = "invitation-authorization" | "invitation-readiness" | "invitation-intent" |
  "invitation-delivery" | "invitation-outcome" | "invitation-provider-verification" | "invitation-provider-send";

// Only authored phases, elapsed time and safe error classifications are logged.
// Never retain invitation payloads, addresses, tokens or provider responses.
export async function measureInvitationPhase<T>(stage: InvitationPhase, work: () => Promise<T>): Promise<T> {
  const started = performance.now();
  try {
    const result = await work();
    logEvent("admin.invitation_phase", { stage, durationMs: Math.round(performance.now() - started), result: "completed" });
    return result;
  } catch (error) {
    logEvent("admin.invitation_phase", {
      stage, durationMs: Math.round(performance.now() - started), result: "failed", error,
    }, "warn");
    throw error;
  }
}
