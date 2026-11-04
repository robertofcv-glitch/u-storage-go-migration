import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { db, pool } from "./db";
import { storage } from "./storage";
import { installPrivateConsole } from "./privateLogging";

test("assisted draft scope excludes unrelated quotes before enrichment without changing general lists", async () => {
  const events: string[] = [];
  const restore = installPrivateConsole(line => events.push(line));
  try {
    await db.execute(sql`INSERT INTO users(id,email,full_name)
      VALUES ('draft-list-staff','draft-list@example.test','Synthetic staff')`);
    await db.execute(sql`INSERT INTO quotes(id,from_address,to_address,home_size,service_mode,is_partial,quote_origin)
      VALUES
      ('draft-list-active','Synthetic origin','Synthetic destination','studio','general_move',true,'assisted'),
      ('draft-list-other','Synthetic origin','Synthetic destination','studio','general_move',true,'assisted'),
      ('draft-list-closed','Synthetic origin','Synthetic destination','studio','general_move',true,'assisted'),
      ('draft-list-submitted','Synthetic origin','Synthetic destination','studio','general_move',false,'assisted'),
      ('draft-list-public','Synthetic origin','Synthetic destination','studio','general_move',true,'public'),
      ('draft-list-manual','Synthetic origin','Synthetic destination','studio','general_move',true,'manual_admin')`);
    await db.execute(sql`INSERT INTO assisted_draft_closures(quote_id,discarded_by)
      VALUES ('draft-list-closed','draft-list-staff')`);
    await db.execute(sql`INSERT INTO inventory_items(quote_id,item_name,quantity)
      VALUES ('draft-list-active','Synthetic chair',7)`);
    // Submitted quotes need this column. A draft-only read must not inspect
    // their optional financial dependencies at all.
    await db.execute(sql`ALTER TABLE quote_offer_revisions RENAME COLUMN snapshot TO fixture_saved_snapshot`);
    const enrichments: string[] = [];
    const originalInventory = storage.getInventoryByQuote.bind(storage);
    mock.method(storage, "getInventoryByQuote", async (id: string) => {
      enrichments.push(id);
      return originalInventory(id);
    });
    const scoped = await storage.getAdminQuotesList(undefined, "assisted-drafts");
    assert.deepEqual(scoped.map(q => q.id).sort(), ["draft-list-active", "draft-list-other"]);
    assert.deepEqual(enrichments.sort(), ["draft-list-active", "draft-list-other"],
      "unrelated and discarded quotes never reach per-quote enrichment");
    assert.equal(scoped.find(q => q.id === "draft-list-active")!.inventoryItems[0].quantity, 7);
    assert.ok(!events.map(line => JSON.parse(line)).some(event => event.event === "quote.read_schema"),
      "draft scope must not inspect optional submitted-offer evidence");

    enrichments.length = 0;
    const general = await storage.getAdminQuotesList();
    assert.deepEqual(general.map(q => q.id).sort(), [
      "draft-list-active", "draft-list-manual", "draft-list-other", "draft-list-public", "draft-list-submitted",
    ]);
    assert.equal(general.find(q => q.id === "draft-list-submitted")!.commercialEvidenceUnavailable, true);
    assert.ok(enrichments.includes("draft-list-public"));
    assert.ok(enrichments.includes("draft-list-submitted"));
  } finally {
    restore();
    mock.restoreAll();
    await pool.end();
  }
});
