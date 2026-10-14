import test from "node:test";
import assert from "node:assert/strict";
import { pool } from "./db";
import { is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";
import * as schema from "@shared/schema";
// The file generator is intentionally plain JS and has no DB execution path.
// @ts-ignore
import { buildQuoteCleanup, reviewQuoteDependencies, INVENTORY_SETUP_TABLES, asSingleStatementCleanup } from "../scripts/prepare-production-quote-cleanup.mjs";

test("quote cleanup: approval lock, snapshot guard, rollback rehearsal and exact synthetic recovery", async () => {
  // Declarative metadata only, never production backup rows or private files.
  const configs = Object.values(schema).filter(t => is(t, PgTable)).map(t => getTableConfig(t as PgTable));
  const edges = configs.flatMap(t => t.foreignKeys.map(fk => {
    const ref = fk.reference();
    return {child_table: t.name, child_column: ref.columns[0].name,
      parent_table: getTableConfig(ref.foreignTable).name, parent_column: ref.foreignColumns[0].name};
  }));
  const review = reviewQuoteDependencies(edges);
  const client = await pool.connect();
  try {
    const {rows: [quote]} = await client.query(
      "INSERT INTO quotes (quote_number,from_address,to_address,home_size,service_mode) VALUES ('SYNTHETIC-001','Synthetic origin','Synthetic destination','small','general_point_to_point') RETURNING id");
    await client.query("INSERT INTO inventory_items (quote_id,item_name,quantity) VALUES ($1,'Synthetic chair',2)", [quote.id]);
    await client.query("INSERT INTO inventory_catalog_items (key,name_en,name_es,room_key,category_key) VALUES ('synthetic-chair','Chair','Silla','living','seating')");
    const {rows: [preset]} = await client.query("INSERT INTO preset_inventory_sets (key,title_es,title_en,home_size) VALUES ('synthetic-sample','Ejemplo','Sample','small') RETURNING id");
    await client.query("INSERT INTO preset_inventory_items (preset_set_id,item_name,item_name_es,room_key,category_key) VALUES ($1,'Sample chair','Silla de ejemplo','living','seating')", [preset.id]);
    const tables: Record<string, any> = {};
    for (const [name, scope] of Object.entries(review.scopes)) {
      const {rows: [data]} = await client.query(
        `SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) AS rows,
         md5(COALESCE(string_agg(to_jsonb(t)::text,E'\\n' ORDER BY to_jsonb(t)::text),'')) AS digest
         FROM public.${name} t WHERE ${scope}`);
      tables[name] = data;
    }
    const {rows: [dbName]} = await client.query("SELECT current_database() AS name");
    const preserved: Record<string, any> = {};
    for (const name of ["users", ...INVENTORY_SETUP_TABLES]) {
      const {rows: [data]} = await client.query(
        `SELECT count(*) AS count, md5(COALESCE(string_agg(to_jsonb(t)::text,E'\\n' ORDER BY to_jsonb(t)::text),'')) AS digest FROM public.${name} t`);
      preserved[name] = data;
    }
    const backup = {tables, database: dbName.name, preserved};
    assert.throws(() => buildQuoteCleanup({...backup, preserved: {users: preserved.users}}, review), /must be explicitly protected/);
    const generated = buildQuoteCleanup(backup, review);
    for (const name of INVENTORY_SETUP_TABLES) {
      assert.ok(generated.cleanup.includes(`Protected data changed: ${name}`));
      assert.ok(!generated.cleanup.includes(`DELETE FROM public.${name}`));
    }
    assert.ok(generated.cleanup.includes("NOT-APPROVED"));
    assert.ok(!generated.cleanup.includes("TRUNCATE") && !generated.cleanup.includes("RESTART") && !generated.cleanup.includes("DISABLE TRIGGER"));
    await assert.rejects(client.query(asSingleStatementCleanup(generated.cleanup)), /Deletion not approved/);
    await client.query("ROLLBACK");
    await client.query(generated.dryRun);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM quotes")).rows[0].n, 1);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM inventory_items")).rows[0].n, 1);
    await client.query("UPDATE quotes SET admin_notes='Changed after snapshot' WHERE id=$1", [quote.id]);
    const approved = generated.cleanup.replace("'NOT-APPROVED'", `'${generated.approval}'`);
    await assert.rejects(client.query(asSingleStatementCleanup(approved)), /Snapshot changed/);
    await client.query("ROLLBACK");
    await client.query("UPDATE quotes SET admin_notes=NULL WHERE id=$1", [quote.id]);
    await client.query(asSingleStatementCleanup(approved));
    assert.equal((await client.query("SELECT count(*)::int AS n FROM quotes")).rows[0].n, 0);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM inventory_items")).rows[0].n, 0);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM inventory_catalog_items WHERE key='synthetic-chair'")).rows[0].n, 1);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM preset_inventory_sets WHERE key='synthetic-sample'")).rows[0].n, 1);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM preset_inventory_items WHERE preset_set_id=$1", [preset.id])).rows[0].n, 1);
    await client.query(generated.restore);
    assert.equal((await client.query("SELECT quote_number FROM quotes WHERE id=$1", [quote.id])).rows[0].quote_number, "SYNTHETIC-001");
    assert.equal((await client.query("SELECT item_name,quantity FROM inventory_items")).rows[0].item_name, "Synthetic chair");
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});
test.after(async () => { await pool.end(); });
