import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pool } from "../db";

test("additive vehicle schedule migration is idempotent and does not invent historical availability", async () => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DROP TABLE vehicle_schedule_events");
    await client.query("ALTER TABLE partner_vehicles DROP COLUMN make, DROP COLUMN model, DROP COLUMN availability_pattern, DROP COLUMN availability_revision");
    const user = (await client.query("INSERT INTO users(email) VALUES ('migration-vehicle@example.test') RETURNING id")).rows[0];
    const company = (await client.query("INSERT INTO mover_profiles(user_id,company_name) VALUES ($1,'Migration company') RETURNING id", [user.id])).rows[0];
    const vehicle = (await client.query("INSERT INTO partner_vehicles(mover_profile_id,name) VALUES ($1,'Legacy actual name') RETURNING id", [company.id])).rows[0];
    await client.query("INSERT INTO vehicle_availability_windows(vehicle_id,starts_at,ends_at,is_available) VALUES ($1,'2040-01-02 14:00','2040-01-02 23:00',true),($1,'2040-01-02 16:00','2040-01-02 17:00',false)", [vehicle.id]);
    const sql = await readFile("migrations/0058_vehicle_availability.sql", "utf8");
    await client.query(sql); await client.query(sql);
    const row = (await client.query("SELECT * FROM partner_vehicles WHERE id=$1", [vehicle.id])).rows[0];
    assert.equal(row.make, null); assert.equal(row.model, null); assert.equal(row.availability_pattern, null);
    assert.equal(row.availability_revision, 0); assert.equal(row.name, "Legacy actual name");
    assert.equal((await client.query("SELECT * FROM vehicle_availability_windows WHERE vehicle_id=$1", [vehicle.id])).rowCount, 2);
    assert.equal((await client.query("SELECT * FROM vehicle_schedule_events")).rowCount, 0);
    const fk = await client.query("SELECT 1 FROM pg_constraint WHERE conrelid='vehicle_schedule_events'::regclass AND contype='f'");
    assert.equal(fk.rowCount, 1);
  } finally { await client.query("ROLLBACK"); client.release(); await pool.end(); }
});
