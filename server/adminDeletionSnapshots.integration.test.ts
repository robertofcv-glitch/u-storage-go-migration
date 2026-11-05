import test from "node:test";
import assert from "node:assert/strict";
import type { PoolClient } from "pg";
import { sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { buildDeletionPlan } from "./adminDeletion/plan";
import { deletionSnapshotReader } from "./adminDeletion/snapshots";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";

test("bounded dependency reads preserve deletion evidence and reduce database round trips", async t => {
  assertIsolatedTestTarget(process.env);
  let client: PoolClient | undefined;
  try {
    await db.execute(sql`INSERT INTO users(id,email) VALUES('snapshot-client','snapshot@example.test')`);
    await db.execute(sql`INSERT INTO quotes(id,quote_number,user_id,from_address,to_address,home_size,is_partial,service_mode)
      VALUES('snapshot-quote','SNAPSHOT-001','snapshot-client','Synthetic A','Synthetic B','studio',true,'general_move')`);
    await db.execute(sql`INSERT INTO inventory_items(quote_id,item_name,quantity) VALUES('snapshot-quote','Synthetic chair',1)`);
    client = await pool.connect();
    const connection = client;
    let serialQueries = 0, batchedQueries = 0;
    const batchSizes: number[] = [];
    const instrument = (serial: boolean) => ({
      query: async (text: string, values: unknown[]) => {
        if (text.includes(" AS snapshot_index,")) {
          const branches = text.split("\nUNION ALL\n");
          if (serial) {
            const rows = [];
            for (const branch of branches) {
              serialQueries++;
              rows.push(...(await connection.query(branch, values)).rows);
            }
            return { rows };
          }
          batchSizes.push(branches.length);
        }
        if (serial) serialQueries++; else batchedQueries++;
        return connection.query(text, values);
      },
    }) as unknown as PoolClient;

    await connection.query("BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ");
    const serial = await buildDeletionPlan(instrument(true), "quotes", "snapshot-quote", "synthetic-operator");
    const batched = await buildDeletionPlan(instrument(false), "quotes", "snapshot-quote", "synthetic-operator");
    await connection.query("COMMIT");
    assert.deepEqual(batched, serial, "counts, ordered evidence, blockers, actions and digest are identical");
    assert.ok(batchedQueries < serialQueries / 2, `round trips: ${serialQueries} serial versus ${batchedQueries} batched`);
    assert.ok(batchSizes.some(size => size > 1), "the real dependency graph exercises batching");
    assert.ok(batchSizes.every(size => size <= 32), "each statement has bounded fan-out");
    console.log(`Synthetic quote preview round trips: ${serialQueries} serial, ${batchedQueries} batched`);

    await t.test("a new plan rechecks changed child content and another target", async () => {
      await connection.query("UPDATE inventory_items SET quantity=2 WHERE quote_id=$1", ["snapshot-quote"]);
      const changed = await buildDeletionPlan(connection, "quotes", "snapshot-quote", "synthetic-operator");
      assert.notEqual(changed.digest, batched.digest, "request-local reuse cannot hide changed evidence");
      assert.deepEqual(changed.preview.affected, batched.preview.affected, "content checksums, not just counts, invalidate evidence");
      const account = await buildDeletionPlan(connection, "users", "snapshot-client", "synthetic-operator");
      assert.ok(account.preview.linkedQuotes.some(quote => quote.id === "snapshot-quote"));
      assert.equal(account.preview.canDelete, false);
    });
    await t.test("reversed batch result order does not change a plan", async () => {
      const reordered = { query: async (text: string, values: unknown[]) => {
        const result = await connection.query(text, values);
        return text.includes(" AS snapshot_index,") ? { ...result, rows: [...result.rows].reverse() } : result;
      } } as unknown as PoolClient;
      assert.deepEqual(
        await buildDeletionPlan(reordered, "quotes", "snapshot-quote", "synthetic-operator"),
        await buildDeletionPlan(connection, "quotes", "snapshot-quote", "synthetic-operator"));
    });
    await t.test("incomplete or duplicate batch rows fail closed", async () => {
      for (const duplicate of [false, true]) {
        const broken = { query: async (text: string, values: unknown[]) => {
          const result = await connection.query(text, values);
          return { ...result, rows: duplicate ? [result.rows[0], result.rows[0]] : [] };
        } } as unknown as PoolClient;
        await assert.rejects(deletionSnapshotReader(broken, "snapshot-quote").load([
          { schema: "public", name: "quotes", scope: "id=$1" },
          { schema: "public", name: "inventory_items", scope: "quote_id=$1" },
        ]), /DELETION_UNAVAILABLE/);
      }
    });
    await t.test("an unreadable dependency is not treated as empty", async () => {
      await assert.rejects(deletionSnapshotReader(connection, "snapshot-quote").load([
        { schema: "public", name: "synthetic_missing_dependency", scope: "quote_id=$1" },
      ]), (error: unknown) => (error as { code?: string }).code === "42P01");
    });
  } finally {
    client?.release();
    await closeAccountDatabase();
    await pool.end();
  }
});
