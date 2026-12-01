import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "../db";
import { resolvePlatformContext } from "../platformAccessPolicy";
import { claudeAccessEvents, claudeCredentials, claudeGrants } from "@shared/claudeConnectorSchema";
import { permittedCategories, type Category } from "@shared/claudeConnector";
import { InvalidGrantError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";

export const opaque = () => randomBytes(32).toString("base64url");
export const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export type Grant = typeof claudeGrants.$inferSelect;
export type Principal = { grant: Grant; categories: Category[]; permissions: string[] };
export async function currentAuthority(grant: Grant, tx?: any): Promise<Principal> {
  if (grant.revokedAt || +grant.expiresAt <= Date.now()) throw new InvalidTokenError("Connection unavailable");
  const { access } = await resolvePlatformContext(grant.userId, grant.role, tx);
  if (access.activePlatformRole !== grant.role) throw new InvalidTokenError("Selected role unavailable");
  const categories = permittedCategories(access.effectivePermissions).filter(c => grant.categories.includes(c));
  if (!categories.length) throw new InvalidTokenError("Read authority unavailable");
  return { grant, categories, permissions: access.effectivePermissions };
}
export async function audit(grant: Grant, event: "consent" | "revoked" | "refresh" | "access" | "refresh_replay",
  outcome: "allowed" | "denied", tool?: string, executor: any = db) {
  await executor.insert(claudeAccessEvents).values({
    id: randomUUID(), userId: grant.userId, clientId: grant.clientId, grantId: grant.id, role: grant.role,
    event, outcome, tool: tool ?? null, correlation: randomUUID(),
  });
}
export async function revoke(userId: string, id: string) {
  await db.transaction(async tx => {
    const grants = await tx.select().from(claudeGrants).where(and(eq(claudeGrants.userId, userId),
      id === "all" ? undefined : eq(claudeGrants.id, id), isNull(claudeGrants.revokedAt))).for("update");
    for (const grant of grants) {
      await tx.update(claudeGrants).set({ revokedAt: new Date() }).where(eq(claudeGrants.id, grant.id));
      await audit(grant, "revoked", "allowed", undefined, tx);
    }
  });
}
export async function issueTokens(tx: any, grant: Grant) {
  const access = opaque(), refresh = opaque();
  await tx.insert(claudeCredentials).values([
    { hash: hash(access), kind: "access", grantId: grant.id, data: {},
      expiresAt: new Date(Date.now() + 5 * 60_000) },
    { hash: hash(refresh), kind: "refresh", grantId: grant.id, data: {},
      expiresAt: grant.expiresAt },
  ]);
  return { access_token: access, refresh_token: refresh, token_type: "Bearer",
    expires_in: 300, scope: "operations:read" };
}
export async function verifyBearer(token: string, resource: string): Promise<Principal> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new InvalidTokenError("Invalid credential");
  const [row] = await db.select().from(claudeCredentials).where(eq(claudeCredentials.hash, hash(token)));
  if (!row || row.kind !== "access") throw new InvalidTokenError("Expired credential");
  const [grant] = await db.select().from(claudeGrants).where(eq(claudeGrants.id, row.grantId));
  if (!grant) throw new InvalidTokenError("Invalid audience");
  try {
    if (grant.resource !== resource) throw new InvalidTokenError("Invalid audience");
    if (+row.expiresAt <= Date.now()) throw new InvalidTokenError("Expired credential");
    return await currentAuthority(grant);
  } catch (error) {
    await audit(grant, "access", "denied");
    throw error;
  }
}
export async function rotateRefresh(clientId: string, token: string, resource: string) {
  const result = await db.transaction(async tx => {
    // Lock grant before credential consistently with revocation and code exchange.
    const [hint] = await tx.select().from(claudeCredentials).where(eq(claudeCredentials.hash, hash(token)));
    if (!hint || hint.kind !== "refresh") return null;
    const [grant] = await tx.select().from(claudeGrants).where(eq(claudeGrants.id, hint.grantId)).for("update");
    if (!grant || grant.clientId !== clientId || grant.resource !== resource) return null;
    const [credential] = await tx.select().from(claudeCredentials).where(eq(claudeCredentials.hash, hash(token))).for("update");
    if (credential.usedAt) {
      await tx.update(claudeGrants).set({ revokedAt: new Date() }).where(eq(claudeGrants.id, grant.id));
      await audit(grant, "refresh_replay", "denied", undefined, tx);
      return null; // commit revocation before returning the OAuth error
    }
    if (+credential.expiresAt <= Date.now()) return null;
    try { await currentAuthority(grant, tx); } catch {
      await audit(grant, "refresh", "denied", undefined, tx);
      return null;
    }
    await tx.update(claudeCredentials).set({ usedAt: new Date() }).where(eq(claudeCredentials.hash, credential.hash));
    await audit(grant, "refresh", "allowed", undefined, tx);
    return issueTokens(tx, grant);
  });
  if (!result) throw new InvalidGrantError("Refresh unavailable; reconnect");
  return result;
}
