/**
 * Emergency/test-only outbound pause. Live production runs with it off; the
 * isolated test harness turns it on so restored fixtures can never contact a
 * provider. Read at call time so a runtime change (or a test) is honoured.
 * Each service still applies its own credential, approval and release checks.
 */
export function migrationModeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.MIGRATION_MODE === "true" || (env === process.env && goLiveHold !== "none");
}

/**
 * Go-live hold: while items queued before the switch are being retired (or
 * that retirement has failed), every outbound path stays paused exactly as in
 * migration mode. It is set before any worker starts and lifted only after the
 * retirement transaction commits.
 */
export type GoLiveHold = "none" | "retiring" | "failed";
let goLiveHold: GoLiveHold = "none";
let releaseQueue: Array<() => void> = [];

export function goLiveHoldState(): GoLiveHold { return goLiveHold; }

export function setGoLiveHold(state: GoLiveHold): void {
  goLiveHold = state;
  if (state !== "none") return;
  const queued = releaseQueue;
  releaseQueue = [];
  for (const start of queued) start();
}

/** Run now if outbound is not held for go-live retirement, otherwise once it is lifted. */
export function whenOutboundReleased(start: () => void): void {
  if (goLiveHold === "none") start(); else releaseQueue.push(start);
}

export const OUTBOUND_PAUSED_MESSAGE = "Outgoing services are paused in this environment. Nothing was sent, charged or processed.";
export const GO_LIVE_HOLD_MESSAGE = "Outgoing services are on hold until items queued before go-live are safely retired. Nothing was sent, charged or processed.";

export function outboundPausedMessage(): string {
  return goLiveHold !== "none" && process.env.MIGRATION_MODE !== "true" ? GO_LIVE_HOLD_MESSAGE : OUTBOUND_PAUSED_MESSAGE;
}

export function isMigrationBlockedAction(method: string, path: string): boolean {
  if (/(^|\/)stripe(\/|$)/i.test(path)) return true;
  if (method !== "POST") return false;
  return [
    /^\/api\/admin\/email-templates\/send-manual$/,
    /^\/api\/admin\/quotes\/[^/]+\/final-offers\/[^/]+\/send$/,
    /^\/api\/admin\/email-inbox\/tickets(?:\/[^/]+\/reply)?$/,
    /^\/api\/admin\/email-inbox\/release$/,
    /^\/api\/admin\/email-campaigns\/[^/]+\/(send|run|execute)$/,
    /^\/api\/admin\/whatsapp\/send$/,
    /^\/api\/admin\/whatsapp\/conversations\/[^/]+\/reply$/,
    /^\/api\/admin\/conversations\/[^/]+\/(send|messages)$/,
    /^\/api\/admin\/crm\/outbox\/(process|[^/]+\/retry)$/,
    /^\/api\/webhooks\/whatsapp\/(inbound|status)$/,
    /^\/api\/auth\/forgot-password$/,
  ].some(pattern => pattern.test(path));
}

export function assertOutboundAllowed(service: string): void {
  if (migrationModeEnabled()) {
    throw new Error(`${service} is paused in this environment (outgoing services are paused)`);
  }
}
