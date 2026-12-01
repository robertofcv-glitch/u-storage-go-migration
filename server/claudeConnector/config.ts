import { MCP_PATH } from "@shared/claudeConnector";
export function connectorConfig() {
  let url: URL;
  try { url = new URL(process.env.APP_URL || "https://unconfigured.invalid"); }
  catch { url = new URL("https://unconfigured.invalid/path"); }
  const valid = !!process.env.APP_URL && url.protocol === "https:" && url.origin === url.href.replace(/\/$/, "") &&
    !url.username && !url.password && !url.hostname.endsWith(".replit.dev");
  const production = process.env.NODE_ENV === "production";
  return { origin: valid ? url.origin : null, resource: valid ? `${url.origin}${MCP_PATH}` : null,
    environment: production ? "production" as const : "preview" as const,
    enabled: valid && production && process.env.CLAUDE_CONNECTOR_ENABLED === "true" };
}
