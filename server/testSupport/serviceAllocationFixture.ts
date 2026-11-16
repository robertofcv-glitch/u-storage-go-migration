import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { db, pool } from "../db";
import { partnerCrews, personnelOperationalProfiles } from "@shared/schema";
import { decideCredential } from "../services/personnelCredentials";
import { serviceAllocationCommand } from "../services/serviceAllocation";

export async function installSyntheticAllocationGuards() {
  for (const name of ["0027_partner_document_library.sql", "0060_operational_personnel.sql", "0062_service_execution.sql", "0084_service_first_allocation.sql"])
    await pool.query(await readFile(`migrations/${name}`, "utf8"));
}

/** Explicit synthetic fixture setup, never imported by application code. */
export async function confirmSyntheticDriver(assignment: { id: string; moverProfileId: string }, crewId: string, vehicleId: string, actorId: string) {
  await db.update(partnerCrews).set({ identityKind: "individual", licenseClass: "Synthetic B", licenseExpiresOn: "2099-12-31" })
    .where(eq(partnerCrews.id, crewId));
  await db.insert(personnelOperationalProfiles).values({ crewId, companyId: assignment.moverProfileId, capabilities: ["driver"] })
    .onConflictDoNothing();
  const profile = await db.query.personnelOperationalProfiles.findFirst({ where: eq(personnelOperationalProfiles.crewId, crewId) });
  await decideCredential(crewId, { companyId: assignment.moverProfileId, function: "driver", status: "approved",
    reason: "Explicit review of synthetic individual", evidenceReference: "synthetic-reviewed-driver",
    expectedVersion: profile!.version, key: randomUUID() }, { userId: actorId, activeRole: "super_admin" });
  const state = await db.query.serviceAllocations.findFirst({ where: (table: any, { eq }: any) => eq(table.assignmentId, assignment.id) });
  return serviceAllocationCommand(assignment.id, { command: "confirm", key: randomUUID(), expectedVersion: state!.version,
    roster: [{ crewId, vehicleId, function: "driver" }], reason: "Explicit synthetic service staffing" },
    { userId: actorId, activeRole: "super_admin" }, true);
}
