import { readFile } from "node:fs/promises";

const columns = ["user_id", "contact_name", "contact_email", "contact_phone", "version", "updated_at", "updated_by"];

// A single reviewed prerequisite, not a general migration runner. Never accept
// an inherited DATABASE_URL or infer approval from the presence of a table.
export async function preparePreviewCommercialContacts(client, bundle) {
  if (!/^[a-f0-9]{64}$/.test(bundle.datasetDigest) || !/^[a-f0-9]{64}$/.test(bundle.manifestDigest))
    throw new Error("Contact preview preparation requires reviewed digests");
  const expectedDatabase = `launch_${bundle.datasetDigest.slice(0, 16)}`;
  const target = client.connectionParameters;
  if (target.host !== "127.0.0.1" || !Number.isInteger(Number(target.port)) || Number(target.port) < 1 ||
      target.user !== "launch_preview" || target.database !== expectedDatabase)
    throw new Error("Contact preview preparation refused an unrelated target");
  await client.query("BEGIN");
  try {
    const { rows: [proof] } = await client.query(`SELECT current_database() = $1 AS database_matches,
      current_user = 'launch_preview' AS user_matches,
      inet_server_addr() IN (inet '127.0.0.1', inet '::ffff:127.0.0.1') AS loopback,
      inet_server_port() = $3 AS port_matches,
      (SELECT manifest_digest FROM public.fresh_launch_state WHERE key='setup-imported') = $2 AS marker_matches`,
    [expectedDatabase, bundle.manifestDigest, Number(target.port)]);
    if (!proof || !["database_matches", "user_matches", "loopback", "port_matches", "marker_matches"].every(key => proof[key] === true))
      throw new Error("Contact preview preparation marker or server mismatch");
    await client.query(await readFile(new URL("../../migrations/0078_customer_commercial_contacts.sql", import.meta.url), "utf8"));
    const { rows } = await client.query(`SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='customer_commercial_contacts'`);
    if (!columns.every(name => rows.some(row => row.column_name === name)))
      throw new Error("Contact preview prerequisite is incomplete; manual technical setup required");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
