/**
 * Explicit local rehearsal preparation, never a startup/publish hook.
 * Ignores DATABASE_URL; can reach only the existing marker-verified loopback
 * preview. No unsupported functions/triggers, historical backfill, or outbound.
 */
import { readFile } from "node:fs/promises";
import pg from "pg";
import { USTORAGE_CAMPAIGNS, externalCampaignTags, linkSignature } from "../shared/campaignLinks";

const bundle = JSON.parse(await readFile(".migration-private/fresh-launch/dataset.json", "utf8"));
if (!/^[a-f0-9]{64}$/.test(bundle.datasetDigest) || !/^[a-f0-9]{64}$/.test(bundle.manifestDigest))
  throw new Error("Reviewed local rehearsal proof is required");
const database = `launch_${bundle.datasetDigest.slice(0, 16)}`;
const client = new pg.Client({ host: "127.0.0.1", port: 55439, user: "launch_preview", database });
await client.connect();
try {
  const marker = await client.query("SELECT manifest_digest FROM fresh_launch_state WHERE key='setup-imported'");
  if (marker.rows.length !== 1 || marker.rows[0].manifest_digest !== bundle.manifestDigest)
    throw new Error("Local rehearsal target does not match");
  await client.query("BEGIN");
  await client.query(await readFile("migrations/0087_marketing_campaign_links.sql", "utf8"));
  await client.query(await readFile("migrations/0095_campaign_attribution.sql", "utf8"));
  for (const link of USTORAGE_CAMPAIGNS) {
    const tags = externalCampaignTags(link.url)!;
    await client.query(`INSERT INTO marketing_campaign_links
      (origin,name,partner,placement,signature,landing_path,utm_source,utm_medium,utm_campaign,utm_content,url,note,created_by,updated_by)
      VALUES ($1,$2,'U-Storage',$3,$4,$5,$6,$7,$8,$9,$10,'','approved_local_rehearsal','approved_local_rehearsal')
      ON CONFLICT(signature) DO NOTHING`, [
      link.origin, link.name, link.placement, linkSignature(tags), tags.landingPath,
      tags.utmSource, tags.utmMedium, tags.utmCampaign, tags.utmContent, link.url,
    ]);
  }
  await client.query("COMMIT");
  console.log("Prepared four approved campaigns on the isolated local rehearsal. No production changes.");
} catch (error) {
  await client.query("ROLLBACK");
  // Avoid echoing query parameters or local database connection settings.
  throw new Error("Local partner campaign preparation failed; no partial changes saved");
} finally { await client.end(); }
