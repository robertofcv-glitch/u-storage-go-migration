import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { campaignEvidence, type CampaignEvidence } from "@shared/campaignAttribution";
import type { db } from "../db";

export function campaignSessionHash(id: string) {
  const environment = process.env.REPLIT_DEPLOYMENT === "1" ? "published" : "preview";
  return createHash("sha256").update(`website:v1:${environment}:${id}`).digest("hex");
}
export function storedCampaignEvidence(input: unknown, assisted = false): CampaignEvidence {
  const environment = process.env.REPLIT_DEPLOYMENT === "1" ? "published" : "preview";
  if (assisted) return { status: "assisted", environment };
  const evidence = campaignEvidence(input);
  return evidence.status === "recorded"
    ? { ...evidence, environment, session: { ...evidence.session, id: campaignSessionHash(evidence.session.id) } }
    : { ...evidence, environment };
}
export function canonicalWebsiteEvidence(input: unknown, sessionId: string | undefined, previous?: CampaignEvidence | null): CampaignEvidence {
  const incoming = campaignEvidence(input);
  if (incoming.status !== "recorded" || incoming.session.id !== sessionId)
    return storedCampaignEvidence({ status: "unavailable" });
  const stored = storedCampaignEvidence(incoming);
  if (stored.status !== "recorded" || previous?.status !== "recorded" ||
    stored.session.id !== previous.session.id) return stored;
  return { ...stored, session: { ...stored.session,
    first: previous.session.first, startedAt: previous.session.startedAt,
    activeAt: Math.max(stored.session.activeAt, previous.session.activeAt),
    last: stored.session.last.capturedAt > previous.session.last.capturedAt ? stored.session.last : previous.session.last,
  } };
}
/** Optional metadata uses a savepoint, never poisons its surrounding outcome transaction.
 * Missing rollout or denied metadata writes cannot veto a public business outcome.
 */
export async function writeCampaignEvidence(
  quoteId: string, evidence: unknown, database: Pick<typeof db, "execute">, newQuote = false,
) {
  await database.execute(sql`SAVEPOINT optional_campaign_evidence`);
  try {
    // to_jsonb avoids naming an absent optional column during readiness.
    const result = await database.execute(sql`SELECT to_jsonb(q) ? 'campaign_evidence' AS ready
      FROM quotes q WHERE id=${quoteId}`);
    if (result.rows[0]?.ready) {
      const incoming = storedCampaignEvidence(evidence);
      await database.execute(sql`UPDATE quotes SET campaign_evidence =
        CASE WHEN quote_origin IN ('assisted','manual_admin') THEN
          ${JSON.stringify(storedCampaignEvidence(null, true))}::jsonb
        WHEN campaign_evidence->>'status'='recorded' AND
          ${JSON.stringify(incoming)}::jsonb->>'status' IS DISTINCT FROM 'recorded' THEN campaign_evidence
        WHEN campaign_evidence->>'status'='recorded' AND
          (campaign_evidence->'session'->>'id') IS DISTINCT FROM
          (${JSON.stringify(incoming)}::jsonb->'session'->>'id') THEN
          CASE WHEN (${JSON.stringify(incoming)}::jsonb->'session'->>'startedAt')::numeric >=
            (campaign_evidence->'session'->>'startedAt')::numeric
          THEN ${JSON.stringify(incoming)}::jsonb || jsonb_build_object('draftSession',
            coalesce(campaign_evidence->'draftSession',campaign_evidence->'session'))
          ELSE campaign_evidence END
        WHEN campaign_evidence->>'status'='recorded' THEN
          jsonb_set(jsonb_set(jsonb_set(jsonb_set(${JSON.stringify(incoming)}::jsonb ||
            CASE WHEN campaign_evidence ? 'draftSession' THEN jsonb_build_object('draftSession',
              campaign_evidence->'draftSession') ELSE '{}'::jsonb END, '{session,first}',
            campaign_evidence->'session'->'first'), '{session,startedAt}',
            campaign_evidence->'session'->'startedAt'), '{session,last}',
            CASE WHEN (campaign_evidence->'session'->'last'->>'capturedAt')::numeric >=
              (${JSON.stringify(incoming)}::jsonb->'session'->'last'->>'capturedAt')::numeric
            THEN campaign_evidence->'session'->'last' ELSE
              ${JSON.stringify(incoming)}::jsonb->'session'->'last' END), '{session,activeAt}',
            to_jsonb(greatest((campaign_evidence->'session'->>'activeAt')::numeric,
              (${JSON.stringify(incoming)}::jsonb->'session'->>'activeAt')::numeric)))
        ELSE ${JSON.stringify(incoming)}::jsonb END
        WHERE id=${quoteId} AND (is_partial=true OR (${newQuote} AND campaign_evidence IS NULL))
          AND (${newQuote} OR campaign_evidence IS NOT NULL OR
            (to_jsonb(quotes)->'acquisition' IS NOT NULL AND to_jsonb(quotes)->'acquisition' <> 'null'::jsonb))`);
    }
    await database.execute(sql`RELEASE SAVEPOINT optional_campaign_evidence`);
  } catch {
    await database.execute(sql`ROLLBACK TO SAVEPOINT optional_campaign_evidence`);
    await database.execute(sql`RELEASE SAVEPOINT optional_campaign_evidence`);
  }
}
