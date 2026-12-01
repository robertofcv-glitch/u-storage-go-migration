import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { OAuthServerProvider, AuthorizationParams } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { OAuthClientInformationFull } from "@modelcontextprotocol/sdk/shared/auth.js";
import { InvalidClientMetadataError, InvalidGrantError, InvalidRequestError, InvalidScopeError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { Response } from "express";
import { db } from "../db";
import { claudeClients, claudeCredentials, claudeGrants, claudeRequests } from "@shared/claudeConnectorSchema";
import { CLAUDE_PAGE, READ_SCOPE } from "@shared/claudeConnector";
import { hash, opaque, currentAuthority, issueTokens, rotateRefresh, verifyBearer, audit } from "./store";

export const HOSTED_CALLBACK = "https://claude.ai/api/mcp/auth_callback";
export class OperationsOAuth implements OAuthServerProvider {
  constructor(readonly origin: string, readonly resource: string) {}
  readonly clientsStore = {
    getClient: async (id: string) => {
      if (id.length > 100) return undefined;
      const [row] = await db.select().from(claudeClients).where(eq(claudeClients.id, id));
      return row?.metadata as OAuthClientInformationFull | undefined;
    },
    registerClient: async (input: Omit<OAuthClientInformationFull, "client_id" | "client_id_issued_at">) => {
      // This release deliberately supports hosted Claude chats, not local agents.
      // DCR names are self-asserted. No arbitrary metadata URLs are fetched.
      if (input.redirect_uris.length !== 1 || input.redirect_uris[0] !== HOSTED_CALLBACK ||
          input.token_endpoint_auth_method && input.token_endpoint_auth_method !== "none" ||
          input.grant_types?.some(v => !["authorization_code", "refresh_token"].includes(v)) ||
          input.response_types?.some(v => v !== "code") ||
          input.scope && input.scope !== READ_SCOPE)
        throw new InvalidClientMetadataError("Only the hosted Claude public PKCE client is supported");
      const client: OAuthClientInformationFull = {
        client_id: randomUUID(), client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: (input.client_name || "Claude").slice(0, 80),
        redirect_uris: [HOSTED_CALLBACK], token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], scope: READ_SCOPE,
      };
      await db.insert(claudeClients).values({ id: client.client_id, metadata: client });
      return client;
    },
  };
  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response) {
    if (params.redirectUri !== HOSTED_CALLBACK || !client.redirect_uris.includes(params.redirectUri) ||
        !/^[A-Za-z0-9_-]{43}$/.test(params.codeChallenge) || (params.state?.length || 0) > 1000)
      throw new InvalidRequestError("Invalid authorization request");
    if (params.resource?.href !== this.resource) throw new InvalidRequestError("Exact resource required");
    if (params.scopes?.some(s => s !== READ_SCOPE)) throw new InvalidScopeError("Read scope only");
    const request = opaque();
    await db.insert(claudeRequests).values({ hash: hash(request), expiresAt: new Date(Date.now() + 10 * 60_000),
      data: { clientId: client.client_id, application: client.client_name, redirectUri: params.redirectUri,
        challenge: params.codeChallenge, state: params.state, resource: this.resource } });
    // Existing platform route guard opens Clerk sign-in and preserves returnTo.
    res.redirect(302, `${this.origin}${CLAUDE_PAGE}?request=${request}`);
  }
  async challengeForAuthorizationCode(client: OAuthClientInformationFull, code: string) {
    const [row] = await db.select().from(claudeCredentials).where(eq(claudeCredentials.hash, hash(code)));
    const data = row?.data as any;
    if (!row || row.kind !== "code" || row.usedAt || +row.expiresAt <= Date.now() || data.clientId !== client.client_id)
      throw new InvalidGrantError("Code unavailable");
    return data.challenge as string;
  }
  async exchangeAuthorizationCode(client: OAuthClientInformationFull, code: string, verifier?: string, redirect?: string, resource?: URL) {
    return db.transaction(async tx => {
      const [hint] = await tx.select().from(claudeCredentials).where(eq(claudeCredentials.hash, hash(code)));
      if (!hint || hint.kind !== "code") throw new InvalidGrantError("Code unavailable");
      const [grant] = await tx.select().from(claudeGrants).where(eq(claudeGrants.id, hint.grantId)).for("update");
      const [row] = await tx.select().from(claudeCredentials).where(eq(claudeCredentials.hash, hash(code))).for("update");
      const data = row.data as any;
      if (!grant || row.usedAt || +row.expiresAt <= Date.now() || grant.clientId !== client.client_id ||
          data.clientId !== client.client_id || redirect !== data.redirectUri || resource?.href !== grant.resource ||
          // The maintained SDK verifies S256 before calling this method and
          // deliberately omits the verifier after successful local validation.
          (verifier !== undefined && (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) ||
            Buffer.from(hash(verifier), "hex").toString("base64url") !== data.challenge)))
        throw new InvalidGrantError("Code unavailable");
      try { await currentAuthority(grant, tx); } catch { throw new InvalidGrantError("Authority unavailable"); }
      await tx.update(claudeCredentials).set({ usedAt: new Date() }).where(eq(claudeCredentials.hash, row.hash));
      return issueTokens(tx, grant);
    });
  }
  async exchangeRefreshToken(client: OAuthClientInformationFull, token: string, scopes?: string[], resource?: URL) {
    if (scopes?.some(s => s !== READ_SCOPE)) throw new InvalidScopeError("Read scope only");
    if (resource?.href !== this.resource) throw new InvalidGrantError("Exact resource required");
    return rotateRefresh(client.client_id, token, this.resource);
  }
  async verifyAccessToken(token: string) {
    const principal = await verifyBearer(token, this.resource);
    return { token, clientId: principal.grant.clientId, scopes: [READ_SCOPE],
      resource: new URL(this.resource), extra: { grantId: principal.grant.id } };
  }
  async revokeToken(client: OAuthClientInformationFull, request: { token: string }) {
    await db.transaction(async tx => {
      const [row] = await tx.select().from(claudeCredentials).where(eq(claudeCredentials.hash, hash(request.token)));
      if (!row) return;
      const [grant] = await tx.select().from(claudeGrants).where(eq(claudeGrants.id, row.grantId)).for("update");
      if (!grant || grant.clientId !== client.client_id) return;
      await tx.update(claudeGrants).set({ revokedAt: new Date() }).where(eq(claudeGrants.id, grant.id));
      await audit(grant, "revoked", "allowed", undefined, tx);
    });
  }
}
