import test from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { db, pool } from "./db";
import { readFile } from "node:fs/promises";
import { assertPersonnelCommandReady, FleetSchemaUnavailable } from "./fleetReadiness";

test("personnel readiness checks real enabled trigger attachment, not names or installed columns", async () => {
  try {
    await pool.query(await readFile("migrations/0060_operational_personnel.sql", "utf8"));
    await pool.query(await readFile("migrations/0061_partner_team_access.sql", "utf8"));
    await assertPersonnelCommandReady("personnel-command");
    for (const enabled of ["R", "D"]) {
      await db.execute(sql.raw(`ALTER TABLE partner_crews ${enabled === "R" ? "ENABLE REPLICA" : "DISABLE"} TRIGGER trg_partner_personnel_identity`));
      await assert.rejects(assertPersonnelCommandReady("personnel-command"), FleetSchemaUnavailable);
    }
    await db.execute(sql`ALTER TABLE partner_crews ENABLE ALWAYS TRIGGER trg_partner_personnel_identity`);
    await assertPersonnelCommandReady("personnel-command");
    // No cache: schema recovery and later drift are visible immediately.
    await db.execute(sql`ALTER TABLE personnel_events RENAME COLUMN evidence TO old_evidence`);
    await assert.rejects(assertPersonnelCommandReady("personnel-command"), (e: any) =>
      e instanceof FleetSchemaUnavailable && e.missingIdentifiers.includes("personnel_events.evidence"));
    await db.execute(sql`ALTER TABLE personnel_events RENAME COLUMN old_evidence TO evidence`);
    await assertPersonnelCommandReady("personnel-command");
  } finally { await pool.end(); }
});
