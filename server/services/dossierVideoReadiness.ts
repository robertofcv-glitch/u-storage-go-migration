import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { configuredDossierStore } from "./dossierBinaryPersistence";
import { DOSSIER_VIDEO_POLICY as P } from "@shared/dossierVideoPolicy";
import type { DossierVideoReadiness } from "@shared/dossierVideoPolicy";

let tools: Promise<boolean> | undefined;
export async function dossierVideoReadiness(): Promise<DossierVideoReadiness> {
  let enabled = false, reason = "Approved private video storage is not configured; videos up to 10 MiB remain available.";
  if (configuredDossierStore()) {
    try {
      const schema = await db.execute(sql`select pg_get_constraintdef(oid) as definition from pg_constraint
        where conrelid=to_regclass('public.dossier_binary_objects') and conname='dossier_binary_size' and convalidated
        and exists (select 1 from information_schema.columns where table_schema='public'
          and table_name='dossier_binary_objects' and column_name='upload_lease_until')`);
      tools ||= Promise.all(["ffmpeg", "ffprobe"].map(command => promisify(execFile)("prlimit",
        ["--as=1073741824", "--", command, "-version"], { timeout: 5000, maxBuffer: 64000 }))).then(() => true, () => false);
      enabled = /52428800/.test(String(schema.rows[0]?.definition)) && await tools;
      reason = enabled ? "Approved private storage configured; local processing limits apply."
        : "Private storage configured, but video schema or processing tools are not ready; 10 MiB uploads remain available.";
    } catch { reason = "Video readiness could not be verified; retry later. Current limit is 10 MiB."; }
  }
  return { enabled, reason, inputBytes: P.inputBytes, outputBytes: P.outputBytes, legacyBytes: P.legacyBytes, durationSeconds: P.durationSeconds };
}
