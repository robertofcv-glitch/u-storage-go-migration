import test from "node:test";
import assert from "node:assert/strict";
import { pool } from "../db";

// A rehearsal, not a shipping importer. Both source and target here are newly
// created synthetic tables in the guarded per-file fixture database.
test("source synchronization rehearsal preserves destination discrepancies, custom policies and recovery checkpoint", async () => {
  const client = await pool.connect();
  try {
    await client.query(`CREATE SCHEMA synthetic_source; CREATE SCHEMA synthetic_candidate; CREATE SCHEMA synthetic_checkpoint;
      CREATE TABLE synthetic_source.records(id text primary key, kind text not null, payload jsonb not null);
      CREATE TABLE synthetic_candidate.records(LIKE synthetic_source.records INCLUDING ALL);
      CREATE TABLE synthetic_checkpoint.records(LIKE synthetic_source.records INCLUDING ALL);
      INSERT INTO synthetic_source.records VALUES
        ('source-quote','quote','{"amount":100}'),('custom-role','policy','{"modules":["quotes:read"]}'),
        ('source-session','session','{"opaque":"synthetic"}'),('source-media','media','{"available":true}');
      INSERT INTO synthetic_candidate.records SELECT * FROM synthetic_source.records;
      INSERT INTO synthetic_candidate.records VALUES('unknown-destination','quote','{"amount":200}');
      INSERT INTO synthetic_checkpoint.records SELECT * FROM synthetic_candidate.records;
      UPDATE synthetic_source.records SET payload='{"amount":110}' WHERE id='source-quote';
      INSERT INTO synthetic_source.records VALUES('fresh-source-quote','quote','{"amount":150}')`);
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows: differences } = await client.query(`SELECT
      count(*) FILTER (WHERE s.id IS NULL)::int AS destination_only,
      count(*) FILTER (WHERE d.id IS NULL)::int AS source_only,
      count(*) FILTER (WHERE s.payload IS DISTINCT FROM d.payload AND s.id IS NOT NULL AND d.id IS NOT NULL)::int AS content_changed
      FROM synthetic_source.records s FULL JOIN synthetic_candidate.records d USING(id)`);
    assert.deepEqual(differences, [{ destination_only: 1, source_only: 1, content_changed: 1 }]);
    await assert.rejects(client.query("DELETE FROM synthetic_candidate.records"), /read-only/);
    await client.query("ROLLBACK");
    // Reviewed synthetic policy: retain unexplained destination quote, merge
    // source quote changes, preserve custom role, invalidate copied sessions.
    await client.query(`BEGIN;
      INSERT INTO synthetic_candidate.records SELECT * FROM synthetic_source.records WHERE kind NOT IN ('session','policy')
        ON CONFLICT(id) DO UPDATE SET payload=excluded.payload;
      DELETE FROM synthetic_candidate.records WHERE kind='session';
      COMMIT`);
    const { rows: candidate } = await client.query("SELECT id,kind,payload FROM synthetic_candidate.records ORDER BY id");
    assert.ok(candidate.some(r => r.id === "unknown-destination"));
    assert.equal(candidate.find(r => r.id === "source-quote")?.payload.amount, 110);
    assert.deepEqual(candidate.find(r => r.id === "custom-role")?.payload.modules, ["quotes:read"]);
    assert.ok(candidate.some(r => r.id === "source-media" && r.payload.available));
    assert.ok(!candidate.some(r => r.kind === "session"));
    // Recover only this synthetic target. No executable source/customer import
    // procedure is inferred from this successful rehearsal.
    await client.query(`BEGIN; TRUNCATE synthetic_candidate.records;
      INSERT INTO synthetic_candidate.records SELECT * FROM synthetic_checkpoint.records; COMMIT`);
    const { rows: recovered } = await client.query(`SELECT count(*)::int AS count,
      count(*) FILTER(WHERE kind='session')::int AS sessions FROM synthetic_candidate.records`);
    assert.deepEqual(recovered, [{ count: 5, sessions: 1 }]);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});
