import { createHash } from "node:crypto";

/** Shared with reviewed role consolidation: no replacement of an invitation's policy by guesswork. */
export function platformInvitationPolicyFingerprint(role: { id: string; slug: string; isActive: boolean; updatedAt: Date },
  modules: { id: string; moduleKey: string }[]) {
  return createHash("sha256").update(JSON.stringify([role.id, role.slug, role.isActive, role.updatedAt,
    modules.map(m => [m.id, m.moduleKey]).sort((a, b) => a[1].localeCompare(b[1]))])).digest("hex");
}
