export type AiProviderId = "anthropic" | "openai";
export type AnthropicCredentialSource = "replit_managed" | "anthropic_direct";
export type AiConnectionState = "not_configured" | "not_checked" | "connected" | "failed";

export interface AiProviderConnection {
  id: AiProviderId;
  model: string;
  configured: boolean;
  credentialSource: "replit_managed" | "anthropic_direct" | "not_configured";
  state: AiConnectionState;
  checkedAt: string | null;
  latencyMs?: number;
  returnedModel?: string;
  code?: "PROVIDER_REQUEST_FAILED";
}

export interface AiConnectionStatus {
  anthropicSource?: AnthropicCredentialSource;
  anthropicSources?: Record<AnthropicCredentialSource, boolean>;
  // Kept for compatibility: credential presence, not verified API health.
  connected: boolean;
  primaryConfigured: boolean;
  fallbackConfigured: boolean;
  primaryModel: string;
  fallbackModel: string;
  models: string[];
  error?: string;
  liveConnected: boolean | null;
  providers: AiProviderConnection[];
  checkedAt: string | null;
  nextCheckAt: string | null;
}
