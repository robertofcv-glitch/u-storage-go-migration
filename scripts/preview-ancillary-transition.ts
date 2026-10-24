/**
 * Explicit target label is an operator-supplied approval reference, not a URL.
 * Read-only evidence only; never applies the transition or exports customer data.
 */
import { sql } from "drizzle-orm";
import { db, pool } from "../server/db";
import { fallbackAncillaryServices } from "../shared/ancillaryServices";
try {
  const target = process.argv[2];
  if (!target || !/^[a-zA-Z0-9_-]{1,100}$/.test(target))
    throw new Error("Supply an approved non-secret target label: npx tsx scripts/preview-ancillary-transition.ts target-label");
  const result = await db.transaction(async tx => {
    await tx.execute(sql`set transaction read only`);
    const exists = await tx.execute(sql`select to_regclass('public.ancillary_service_config') is not null as present`);
    const configs = exists.rows[0]?.present
      ? (await tx.execute(sql`select id,identity,configuration,version from ancillary_service_config order by id`)).rows as any[] : [];
    const references = (await tx.execute(sql`select add_on_id as id,count(*)::int as references from quote_add_ons group by add_on_id order by add_on_id`)).rows;
    const after = new Map(configs.map(r => [r.id, { ...r.configuration, id: r.id, version: r.version }]));
    for (const fallback of fallbackAncillaryServices()) {
      if (!after.has(fallback.id)) after.set(fallback.id, fallback);
    }
    for (const id of ["ancillary-packing", "ancillary-unpacking"]) {
      const service = after.get(id);
      if (service) after.set(id, { ...service, active: false, customerVisible: false, retired: true });
    }
    const insurance = after.get("ancillary-insurance");
    if (insurance?.name === "Insurance" && insurance?.nameEs === "Seguro")
      after.set(insurance.id, { ...insurance, name: "Additional insurance", nameEs: "Seguro adicional" });
    const boxes = after.get("ancillary-boxes");
    if (boxes && !boxes.items) boxes.items = fallbackAncillaryServices()[1].items;
    return { target, mode: "PREVIEW ONLY", requiredMigrations: ["0025", "0026"],
      reviewedRetirementSet: ["ancillary-packing", "ancillary-unpacking"],
      before: configs, proposedAfter: [...after.values()], historicalLinks: references,
      unchanged: ["quotes", "offers", "PDFs", "payment commitments", "administrator-created services", "approved prices"] };
  });
  console.log(JSON.stringify(result, null, 2));
} finally { await pool.end(); }
