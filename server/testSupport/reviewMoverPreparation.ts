import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { assertIsolatedTestTarget } from "./databaseTarget";
import { fleetReadPreparationStatements } from "./fleetPreparation";

// Disposable rehearsal only: deliberately no connection selection, CLI, live
// executor, startup hook or production installer.
export async function reviewMoverPreparation() {
  assertIsolatedTestTarget(process.env);
  const fleet = (await fleetReadPreparationStatements()).filter(statement =>
    !/^(ALTER TABLE partner_vehicles|CREATE TABLE IF NOT EXISTS vehicle_schedule_events|CREATE INDEX IF NOT EXISTS idx_vehicle_schedule_events_vehicle)/.test(statement));
  const team = await readFile("migrations/0061_partner_team_access.sql", "utf8");
  if (!team.includes("\nBEGIN;\n") || !team.endsWith("COMMIT;\n"))
    throw new Error("Reviewed team transaction boundary changed");
  // One enclosing rehearsal transaction, not nested BEGIN/COMMIT.
  const teamBody = team.replace("\nBEGIN;\n", "\n").replace(/COMMIT;\n$/, "");
  const numbering = await readFile("migrations/0081_operational_service_numbers.sql", "utf8");
  const statements = [...fleet, teamBody, numbering];
  return { statements, digest: createHash("sha256").update(statements.join("\n")).digest("hex") };
}
