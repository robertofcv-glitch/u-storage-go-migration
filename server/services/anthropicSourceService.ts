import type { AnthropicCredentialSource } from "../../shared/aiConnectionStatus";
import { getAnthropicSourceAvailability } from "../aiProvider";

// A non-secret enum in the existing provider-configuration registry. No schema
// change or credential copying is necessary during migration isolation.
const preferenceKey = "anthropic_credential_source";

export function createAnthropicSourceService(options: {
  read: () => Promise<string | undefined>;
  write: (source: AnthropicCredentialSource, userId?: string) => Promise<void>;
  env?: () => NodeJS.ProcessEnv;
}) {
  return {
    async get(): Promise<AnthropicCredentialSource> {
      const value = await options.read();
      // Preserve the personal-key path until an administrator explicitly saves.
      if (value === undefined) return "anthropic_direct";
      if (value !== "replit_managed" && value !== "anthropic_direct") {
        throw new Error("Invalid saved Anthropic credential source");
      }
      return value;
    },
    async set(source: AnthropicCredentialSource, userId?: string) {
      if (source !== "replit_managed" && source !== "anthropic_direct") {
        throw new Error("Invalid Anthropic credential source");
      }
      if (!getAnthropicSourceAvailability((options.env ?? (() => process.env))())[source]) {
        return false;
      }
      await options.write(source, userId);
      return true;
    },
  };
}

export const anthropicSourceService = createAnthropicSourceService({
  read: async () => (await import("../storage")).storage.getPlatformSecret(preferenceKey),
  write: async (source, userId) => {
    const [{ db }, { platformSecrets }] = await Promise.all([
      import("../db"), import("../../shared/schema"),
    ]);
    await db.insert(platformSecrets).values({
      key: preferenceKey, value: source, provider: "anthropic", lastUpdatedBy: userId,
    }).onConflictDoUpdate({
      target: platformSecrets.key,
      set: { value: source, lastUpdatedBy: userId, updatedAt: new Date() },
    });
  },
});
