import { readFile } from "node:fs/promises";
import { assertIsolatedTestTarget } from "./databaseTarget";
import type { PoolClient } from "pg";

export async function assertFleetPreparationIdentitySafe(client: PoolClient) {
  assertIsolatedTestTarget(process.env);
  const { rows } = await client.query(`SELECT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='partner_crews' AND column_name='identity_kind') AS present`);
  const ambiguous = await client.query(rows[0].present
    ? `SELECT count(*)::int AS count FROM partner_crews
       WHERE member_user_id IS NOT NULL AND identity_kind <> 'individual'`
    : "SELECT count(*)::int AS count FROM partner_crews WHERE member_user_id IS NOT NULL");
  if (ambiguous.rows[0].count) throw new Error("Retained personnel/account mappings require explicit owner review; nothing prepared");
}

// Rehearsal only. No CLI, deployment hook, connection selection or production
// executor. Reuse exact authored SQL; do not copy a second migration.
export async function fleetReadPreparationStatements() {
  assertIsolatedTestTarget(process.env);
  const vehicle = await readFile("migrations/0058_vehicle_availability.sql", "utf8");
  const personnel = await readFile("migrations/0060_operational_personnel.sql", "utf8");
  const team = await readFile("migrations/0061_partner_team_access.sql", "utf8");
  const sourcing = await readFile("migrations/0064_direct_sourcing.sql", "utf8");
  const select = (source: string, expression: RegExp) => {
    const match = source.match(expression);
    if (!match) throw new Error("Reviewed fleet preparation definition changed");
    return match[0];
  };
  // Full-row read prerequisites only, not document-current backfills, document
  // review changes, team binding guards, or service-execution/evidence activation.
  return [
    ...vehicle.matchAll(/^ALTER TABLE partner_vehicles .*;$/gm),
    ...personnel.matchAll(/^ALTER TABLE (?:partner_crews|crew_availability_windows|assignment_crews) .*;$/gm),
    ...team.matchAll(/^ALTER TABLE partner_crews ADD COLUMN IF NOT EXISTS account_binding_id varchar;$/gm),
  ].map(match => match[0]).concat([
    select(sourcing, /^ALTER TABLE dispatch_assignments ADD COLUMN IF NOT EXISTS sourcing_commitment_id varchar;$/m),
    select(vehicle, /CREATE TABLE IF NOT EXISTS vehicle_schedule_events \([\s\S]*?\n\);/),
    select(vehicle, /CREATE INDEX IF NOT EXISTS idx_vehicle_schedule_events_vehicle[^;]*;/),
    select(personnel, /CREATE TABLE IF NOT EXISTS personnel_allocations \([\s\S]*?\n\);/),
    select(personnel, /CREATE TABLE IF NOT EXISTS personnel_events \([\s\S]*?\n\);/),
    select(personnel, /CREATE INDEX IF NOT EXISTS personnel_allocations_person_time[^;]*;/),
    ...["personnel_allocation_guard", "personnel_history_guard", "personnel_owner_guard", "personnel_window_guard"].flatMap(name => [
      select(personnel, new RegExp(`CREATE OR REPLACE FUNCTION ${name}\\(\\)[\\s\\S]*?END \\$\\$;`)),
      select(personnel, new RegExp(`DROP TRIGGER IF EXISTS ${name}[^;]*;`)),
      select(personnel, new RegExp(`CREATE TRIGGER ${name}[^;]*;`)),
    ]),
  ]);
}
