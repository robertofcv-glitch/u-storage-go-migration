import { sql } from "drizzle-orm";
import { inQuoteCommercialTransaction } from "../db";
import { approvedDossierReader } from "./dossierBinaryPersistence";

/** No timer/startup activation. New uncommitted object intents only; never legacy
 * bytes, generated PDFs, committed files or retained-history objects. */
export async function recoverDossierOrphan(input: {
  source: "intake" | "service_file"; sourceId: string; quoteId: string;
  mode: "inspect" | "remove"; approvedTarget?: string;
}) {
  return inQuoteCommercialTransaction(async tx => {
    // Same lock as upload: a live upload cannot race cleanup or be considered old
    // while blocked on provider IO. No age-only deletion decision.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + input.quoteId},0))`);
    const row: any = (await tx.execute(sql`select * from dossier_binary_objects
      where quote_id=${input.quoteId} and source=${input.source} and source_id=${input.sourceId}
      for update`)).rows[0];
    if (!row || row.state !== "pending") return { eligible: false };
    if (row.upload_lease_until && new Date(row.upload_lease_until).getTime() > Date.now()) return { eligible: false };
    const table = input.source === "intake" ? "quote_intake_attachments" : "service_evidence_files";
    const existing = await tx.execute(sql`select id from ${sql.identifier(table)} where id=${input.sourceId}`);
    const oldEnough = (await tx.execute(sql`select ${row.created_at}::timestamptz < now()-interval '7 days' as old`)).rows[0]?.old;
    if (existing.rows.length || !oldEnough) return { eligible: false };
    if (input.mode === "inspect") return { eligible: true, target: row.target, sha256: row.sha256 };
    const store = approvedDossierReader();
    if (!store?.deleteVerified || store.target !== row.target || input.approvedTarget !== row.target)
      throw new Error("Approved target with conditional deletion required");
    // Deletion failure (including uncertainty) rolls back ledger removal; retry
    // must re-inspect provider state, never substitute another identity.
    await store.deleteVerified(row.object_key, row.sha256);
    await tx.execute(sql`delete from dossier_binary_objects where source=${input.source} and source_id=${input.sourceId} and state='pending'`);
    return { eligible: true, removed: true };
  });
}
