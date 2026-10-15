/** Leave enabled until the destination is ready for the coordinated cutover. */
export const migrationMode = process.env.MIGRATION_MODE === "true";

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
  if (migrationMode) {
    throw new Error(`${service} is disabled while MIGRATION_MODE=true`);
  }
}
