import { spawn, spawnSync } from "node:child_process";
import { mkdir, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import pg from "pg";
import { initializeSetup } from "./initialize-fresh-launch.mjs";
import { readPreviewDiscardApproval, previewDiscardOperation } from "./lib/preview-discard-approval.mjs";
import { preparePreviewCommercialContacts } from "./lib/preview-commercial-contacts.mjs";
import { previewGuardReplayFrozen } from "./lib/preview-guard-replay.mjs";

// A durable local rehearsal database, not the workspace/source or production
// database. The source DATABASE_URL is never written or copied into a file.
const root = resolve(".migration-private/fresh-launch/preview");
const port = 55439;
let url;
let child;
function run(bin,args) {
  const result = spawnSync(bin,args,{encoding:"utf8"});
  if (result.status !== 0) throw new Error(`${bin} failed; preview remains isolated`);
  return result.stdout;
}
try {
  process.umask(0o077);
  const bundle = JSON.parse(await readFile(".migration-private/fresh-launch/dataset.json","utf8"));
  const manifest = JSON.parse(await readFile(".migration-private/fresh-launch/manifest.json","utf8"));
  const rehearsal = JSON.parse(await readFile(".migration-private/fresh-launch/rehearsal.json","utf8"));
  if (!/^[a-f0-9]{64}$/.test(bundle.datasetDigest) || rehearsal.manifestDigest !== bundle.manifestDigest ||
      rehearsal.datasetDigest !== bundle.datasetDigest || !rehearsal.initialized) throw new Error("Rehearsal proof required");
  // New reviewed snapshots get a new disposable database. Never reseed or
  // overwrite a previous snapshot's accounts or business records on restart.
  const database = `launch_${bundle.datasetDigest.slice(0,16)}`;
  url = `postgresql://launch_preview@127.0.0.1:${port}/${database}`;
  await mkdir(root,{recursive:true,mode:0o700});
  let exists = true;
  try { await stat(`${root}/pg/PG_VERSION`); } catch { exists = false; }
  if (!exists) run("initdb",["-D",`${root}/pg`,"-A","trust","-U","launch_preview","--no-locale"]);
  if (spawnSync("pg_ctl",["-D",`${root}/pg`,"status"],{stdio:"ignore"}).status !== 0) {
    run("pg_ctl",["-D",`${root}/pg`,"-l",`${root}/postgres.log`,"-o",`-h 127.0.0.1 -p ${port} -k ${root}`,"-w","start"]);
  }
  const admin = new pg.Client({connectionString:`postgresql://launch_preview@127.0.0.1:${port}/postgres`});
  await admin.connect();
  const result = await admin.query("SELECT 1 FROM pg_database WHERE datname=$1",[database]);
  if (!result.rows.length) {
    await admin.query(`CREATE DATABASE "${database}"`);
    const client = new pg.Client({connectionString:url});
    await client.connect();
    await client.query(run(process.execPath,["node_modules/drizzle-kit/bin.cjs","export","--dialect","postgresql","--schema","./shared/schema.ts"]));
    await initializeSetup(client,bundle,manifest,{
      manifestDigest:manifest.digest,datasetDigest:bundle.datasetDigest,initializationApproved:true});
    await client.end();
  }
  await admin.end();
  const verification = new pg.Client({connectionString:url});
  await verification.connect();
  const marker = (await verification.query("SELECT manifest_digest FROM fresh_launch_state WHERE key='setup-imported'")).rows[0];
  if (marker?.manifest_digest !== bundle.manifestDigest) throw new Error("Prepared target marker mismatch");
  // Repair only the reviewed commercial-contact prerequisite on the proven
  // loopback target, on both fresh preparation and restart, without backfill.
  await preparePreviewCommercialContacts(verification, bundle);
  // Attribution development preparation only after exact loopback/marker
  // verification. Nullable columns and guard; never backfill historical rows.
  await verification.query(await readFile("migrations/0102_quote_attribution_storage.sql", "utf8"));
  await verification.query(await readFile("migrations/reviewed/quote_acquisition_guard.sql", "utf8"));
  // Owner-requested additive contest storage on the proven private preview only.
  // No roster seeding, grants, cuts, emails or production schema installation.
  await verification.query(await readFile("migrations/0097_year_end_contests.sql", "utf8"));
  // Additive submit-first schema, on this explicitly loopback rehearsal target
  // only. Source and production migrations remain approval-gated.
  await verification.query(await readFile("migrations/0017_guest_quote_submissions.sql", "utf8"));
  await verification.query(await readFile("migrations/0018_staff_signup_policy.sql", "utf8"));
  await verification.query(await readFile("migrations/0019_quote_access_rate_limits.sql", "utf8"));
  await verification.query(await readFile("migrations/0030_claimable_client_profiles.sql", "utf8"));
  // Reviewed administrator invitation prerequisites, on this marker-verified
  // loopback preview only. No accounts, grants, invitations or emails are created.
  await verification.query(await readFile("migrations/0023_platform_invitations.sql", "utf8"));
  await verification.query(await readFile("migrations/0024_invitation_email_delivery.sql", "utf8"));
  // This additive outbox belongs only to the verified loopback rehearsal.
  // Never run it against the restored source or implicitly enable delivery.
  await verification.query(await readFile("pre-quote-notifications.sql", "utf8"));
  const preserveInstalledGuards = await previewGuardReplayFrozen(verification);
  const replayLegacyGuard = async file => {
    if (!preserveInstalledGuards) await verification.query(await readFile(file, "utf8"));
  };
  // Installed or drifted correction/cleanup evidence must never be overwritten
  // by older fixture migrations. Recovery remains separately reviewed.
  if (preserveInstalledGuards) console.log("Preview retained installed safeguards; legacy guard replay skipped. Readiness is verified separately.");
  await replayLegacyGuard("migrations/0059_paid_service_handoff.sql");
  await verification.query(await readFile("migrations/admin_deletion_operations.sql", "utf8"));
  // Only this explicitly local, marker-verified rehearsal target may receive
  // reviewed business guards on restart. Never use the inherited/source URL.
  for (const file of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql", "0021_toku_payments.sql", "0023_quote_additional_charges.sql", "0027_partner_document_library.sql", "0028_final_offer_payment_binding.sql", "0028_partner_participation.sql", "0029_sent_quote_followup.sql", "0060_operational_personnel.sql", "0061_partner_team_access.sql", "0062_service_execution.sql", "0063_commercial_outcomes.sql", "0064_direct_sourcing.sql", "0065_sourcing_bidding.sql", "0066_quote_abuse_budgets.sql"]) {
    await replayLegacyGuard(resolve("migrations", file));
  }
  // New amendment evidence only on this marker-verified loopback rehearsal.
  await replayLegacyGuard("migrations/0080_quote_price_adjustments.sql");
  await verification.query("BEGIN");
  await verification.query(await readFile("migrations/0081_operational_service_numbers.sql", "utf8"));
  await verification.query(await readFile("migrations/0082_manual_deferred_sourcing.sql", "utf8"));
  await verification.query(await readFile("migrations/0083_city_truck_quoting.sql", "utf8"));
  // Reviewed additive item/truck dimensions: nullable columns plus suggested
  // values only where a catalog row was never prepared. Repeat-safe on restart.
  await verification.query(await readFile("migrations/0085_item_truck_dimensions.sql", "utf8"));
  await verification.query("COMMIT");
  await replayLegacyGuard("migrations/0084_service_first_allocation.sql");
  await replayLegacyGuard("migrations/0086_sent_quote_settlement.sql");
  // Private, marker-verified loopback preparation only; not app startup DDL.
  await verification.query(await readFile("migrations/0087_marketing_campaign_links.sql", "utf8"));
  // Owner-approved additive working record; this target is verified loopback only.
  await verification.query(await readFile("migrations/0091_service_working_details.sql", "utf8"));
  await verification.query(await readFile("migrations/0092_service_subsection_completion.sql", "utf8"));
  await verification.query(await readFile("migrations/0101_service_physical_progression.sql", "utf8"));
  await verification.end();
  // This operation was separately approved only for a specific prepared preview.
  // Never inherit its approval from another target or authorize schema on startup.
  const discardReceipt = await readPreviewDiscardApproval(root, bundle);
  console.log(`Preview discard operation: ${discardReceipt.reason}. Schema readiness is checked separately.`);
  // Outbound boundaries remain enabled regardless of parent environment.
  child = spawn(process.execPath,["--import","tsx","server/index.ts"],{
    stdio:"inherit",env:{...process.env,NODE_ENV:"development",MIGRATION_MODE:"true",FRESH_LAUNCH_MODE:"true",DATABASE_URL:url,
      ASSISTED_DISCARD_APPROVAL:discardReceipt.approved ? previewDiscardOperation : ""},
  });
  for(const signal of ["SIGINT","SIGTERM"]) process.once(signal,()=>child.kill(signal));
  child.once("exit",code=>{process.exitCode=code ?? 1;});
} catch {
  console.error("Clean preview could not start. Prepare and rehearse the private setup-only dataset first. Restored source was not used.");
  process.exitCode=1;
}
