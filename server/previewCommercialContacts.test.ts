import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { readFile } from "node:fs/promises";
import { pool } from "./db";
import { preparePreviewCommercialContacts } from "../scripts/lib/preview-commercial-contacts.mjs";

test("contact prerequisite preparation is scoped, additive, restart-safe and fails before editing", async () => {
  const bundle = { datasetDigest: "a".repeat(64), manifestDigest: "b".repeat(64) };
  const database = `launch_${bundle.datasetDigest.slice(0, 16)}`;
  const url = new URL(process.env.TEST_DATABASE_URL!);
  url.username = "launch_preview"; url.password = ""; url.pathname = `/${database}`;
  let client: pg.Client | undefined;
  try {
    // This is a sibling database in the runner's disposable cluster, never the
    // running preview or a managed database. No workspace connection is used.
    await pool.query("CREATE ROLE launch_preview LOGIN");
    await pool.query(`CREATE DATABASE "${database}" OWNER launch_preview`);
    client = new pg.Client({ connectionString: url.toString() });
    await client.connect();
    await client.query(`CREATE TABLE fresh_launch_state(key text PRIMARY KEY, manifest_digest text);
      CREATE TABLE users(id varchar PRIMARY KEY)`);
    await client.query("INSERT INTO fresh_launch_state VALUES ('setup-imported',$1)", [bundle.manifestDigest]);
    const ready = async () => (await client!.query("SELECT to_regclass('public.customer_commercial_contacts') IS NOT NULL AS ready")).rows[0].ready;
    assert.equal(await ready(), false, "old prepared preview lacks the prerequisite");
    await assert.rejects(preparePreviewCommercialContacts(client, { ...bundle, manifestDigest: "c".repeat(64) }), /mismatch/);
    assert.equal(await ready(), false, "a wrong marker never installs schema");
    await assert.rejects(preparePreviewCommercialContacts(client, { ...bundle, datasetDigest: "d".repeat(64) }), /unrelated target/);
    const unrelated = { connectionParameters: { ...client.connectionParameters, host: "remote.example.test" },
      query: () => { throw new Error("unrelated target must not even be queried"); } };
    await assert.rejects(preparePreviewCommercialContacts(unrelated, bundle), /unrelated target/);
    await preparePreviewCommercialContacts(client, bundle);
    assert.equal(await ready(), true);
    await client.query("INSERT INTO users VALUES ('synthetic-customer')");
    await client.query(`INSERT INTO customer_commercial_contacts(user_id,contact_name,contact_email,contact_phone,updated_by)
      VALUES ('synthetic-customer','Synthetic preserved','preserved@example.test','5551112233','synthetic-staff')`);
    const before = (await client.query("SELECT * FROM customer_commercial_contacts")).rows;
    await client.end();
    client = new pg.Client({ connectionString: url.toString() });
    await client.connect();
    await preparePreviewCommercialContacts(client, bundle);
    assert.deepEqual((await client.query("SELECT * FROM customer_commercial_contacts")).rows, before,
      "restart preserves every existing value, version and timestamp");
    await client.query("ALTER TABLE customer_commercial_contacts RENAME COLUMN updated_by TO fixture_updated_by");
    await assert.rejects(preparePreviewCommercialContacts(client, bundle), /incomplete/);
    await client.query("ALTER TABLE customer_commercial_contacts RENAME COLUMN fixture_updated_by TO updated_by");
    await preparePreviewCommercialContacts(client, bundle);
    assert.deepEqual((await client.query("SELECT * FROM customer_commercial_contacts")).rows, before);
    const launcher = await readFile("scripts/launch-preview.mjs", "utf8");
    assert.ok(launcher.indexOf("await preparePreviewCommercialContacts(verification, bundle)") >
      launcher.indexOf('throw new Error("Prepared target marker mismatch")'));
    assert.ok(launcher.indexOf("await preparePreviewCommercialContacts(verification, bundle)") <
      launcher.indexOf('child = spawn'));
  } finally {
    await client?.end().catch(() => {});
    await pool.end();
  }
});
