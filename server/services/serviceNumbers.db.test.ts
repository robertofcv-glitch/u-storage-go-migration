import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import { db, pool } from "../db";
import { quotes, operationalServices } from "@shared/schema";
import { serviceNumberCompatibility } from "./serviceOperations";

test.after(() => pool.end());
test("database numbering survives concurrency, processes, rollback, reinstall and growth without numbering history", async () => {
  const migration = await readFile("migrations/0081_operational_service_numbers.sql", "utf8");
  const makeQuote = async () => (await db.insert(quotes).values({
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "small", serviceMode: "general_point_to_point",
  }).returning())[0];
  const insert = async (quoteId: string) => (await db.insert(operationalServices).values({ quoteId, snapshot: {} }).returning())[0];
  const historicalQuote = await makeQuote();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("ALTER TABLE operational_services DISABLE TRIGGER operational_service_number_guard");
    await client.query("INSERT INTO operational_services(quote_id,snapshot) VALUES($1,'{}')", [historicalQuote.id]);
    await client.query("ALTER TABLE operational_services ENABLE TRIGGER operational_service_number_guard");
    await client.query("COMMIT");
    await client.query("BEGIN"); await client.query(migration); await client.query("COMMIT");
  } finally { client.release(); }
  const first = await insert((await makeQuote()).id);
  assert.equal(first.serviceNumber, "USG-000001");
  const targets = await Promise.all(Array.from({ length: 12 }, makeQuote));
  const processQuotes = await Promise.all([makeQuote(), makeQuote()]);
  const childProgram = `import pg from 'pg';
    const pool = new pg.Pool({connectionString: process.env.TEST_DATABASE_URL});
    const r = await pool.query("insert into operational_services(quote_id,snapshot) values($1,'{}') returning service_number", [process.argv[1]]);
    console.log(r.rows[0].service_number); await pool.end();`;
  const [rows, children] = await Promise.all([
    Promise.all(targets.map(q => insert(q.id))),
    Promise.all(processQuotes.map(q => promisify(execFile)(process.execPath, ["--input-type=module", "-e", childProgram, q.id]))),
  ]);
  const numbers = [first.serviceNumber, ...rows.map(r => r.serviceNumber), ...children.map(c => c.stdout.trim())];
  assert.equal(new Set(numbers).size, 15, "independent processes and concurrent clients share one allocator");
  assert.ok(numbers.every(n => /^USG-\d{6,}$/.test(n!)));
  await assert.rejects(db.update(operationalServices).set({ serviceNumber: "USG-999999" }).where(eq(operationalServices.id, first.id)), (e: any) => /immutable/.test(e.cause?.message || e.message));
  await assert.rejects(db.insert(operationalServices).values({ quoteId: (await makeQuote()).id, snapshot: {}, serviceNumber: "USG-000001" }), (e: any) => /database/.test(e.cause?.message || e.message));
  const rolledQuote = await makeQuote();
  let rolledNumber: string | null = null;
  await assert.rejects(db.transaction(async tx => {
    const [s] = await tx.insert(operationalServices).values({ quoteId: rolledQuote.id, snapshot: {} }).returning();
    rolledNumber = s.serviceNumber;
    throw new Error("synthetic rollback");
  }), /synthetic rollback/);
  assert.equal(await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, rolledQuote.id) }), undefined);
  assert.notEqual((await insert(rolledQuote.id)).serviceNumber, rolledNumber);
  const installed = await pool.connect();
  try {
    await installed.query("BEGIN"); await installed.query(migration); await installed.query("COMMIT");
    await installed.query("select setval('operational_service_number_seq',999999,true)");
  } finally { installed.release(); }
  assert.equal((await insert((await makeQuote()).id)).serviceNumber, "USG-1000000");
  const imported = await pool.connect();
  try {
    await imported.query("BEGIN");
    await imported.query("ALTER TABLE operational_services DISABLE TRIGGER operational_service_number_guard");
    await imported.query("UPDATE operational_services SET service_number='USG-2000001' WHERE id=$1", [first.id]);
    await imported.query("ALTER TABLE operational_services ENABLE TRIGGER operational_service_number_guard");
    await imported.query("COMMIT");
    await imported.query("BEGIN"); await imported.query(migration); await imported.query("COMMIT");
  } finally { imported.release(); }
  assert.equal((await insert((await makeQuote()).id)).serviceNumber, "USG-2000002", "Imported existing numbers advance but never rewind allocation");
  assert.equal((await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, historicalQuote.id) }))?.serviceNumber, null);
  const compatibility = await serviceNumberCompatibility();
  assert.equal(compatibility.historical_unnumbered, 1);
  assert.equal(compatibility.automaticHistoricalAssignment, false);
  assert.equal(compatibility.installed, true);
  // The application role needs INSERT/SELECT on the table, not sequence reset rights.
  const role = await pool.connect();
  const roleQuote = await makeQuote();
  try {
    await role.query("CREATE ROLE service_number_insert_only");
    await role.query("GRANT USAGE ON SCHEMA public TO service_number_insert_only");
    await role.query("GRANT INSERT, SELECT ON operational_services TO service_number_insert_only");
    await role.query("BEGIN"); await role.query("SET LOCAL ROLE service_number_insert_only");
    const created = await role.query("INSERT INTO operational_services(quote_id,snapshot) VALUES($1,'{}') RETURNING service_number", [roleQuote.id]);
    assert.equal(created.rows[0].service_number, "USG-2000003");
    await assert.rejects(role.query("SELECT setval('operational_service_number_seq',1)"), /permission denied/);
    await role.query("ROLLBACK");
  } finally {
    await role.query("ROLLBACK"); await role.query("DROP OWNED BY service_number_insert_only");
    await role.query("DROP ROLE service_number_insert_only"); role.release();
  }
});
