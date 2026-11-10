import { getTableColumns, getTableName } from "drizzle-orm";
import {
  partnerVehicles, moverProfiles, partnerCrews, vehicleAvailabilityWindows,
  crewAvailabilityWindows, assignmentReservations, crewAssignmentReservations,
  partnerCalendarExceptions, partnerOperatingSchedules, dispatchAssignments,
  assignmentVehicles, assignmentCrews, personnelAllocations, operationalServices,
  personnelEvents, partnerCompanyMemberships,
} from "@shared/schema";

// Match whole-row ORM reads, including reads skipped when a company is empty.
// No account/team write readiness or optional service-evidence activation here.
const fleet = [partnerVehicles, moverProfiles];
const vehicleAvailability = [...fleet, vehicleAvailabilityWindows, assignmentReservations, partnerCalendarExceptions];
const personnel = [partnerCrews];
const personnelAvailability = [...personnel, moverProfiles, crewAvailabilityWindows, crewAssignmentReservations, partnerCalendarExceptions];
export const fleetReadDependencies = {
  fleet,
  availability: vehicleAvailability,
  personnel,
  "crew-windows": [...personnel, crewAvailabilityWindows],
  "personnel-availability": personnelAvailability,
  allocations: [personnelAllocations],
  "personnel-command": [...personnelAvailability, personnelEvents, partnerCompanyMemberships],
  "personnel-window-command": [...personnelAvailability, personnelEvents, partnerCompanyMemberships],
  "personnel-allocation-command": [...personnelAvailability, personnelEvents, partnerCompanyMemberships,
    personnelAllocations, partnerVehicles, assignmentReservations],
  calendar: [...vehicleAvailability, ...personnelAvailability, partnerOperatingSchedules,
    dispatchAssignments, assignmentVehicles, assignmentCrews, personnelAllocations],
} as const;
export type FleetReadFeature = keyof typeof fleetReadDependencies;
export function fleetReadColumns(feature: FleetReadFeature) {
  const columns = fleetReadDependencies[feature].flatMap(table =>
    Object.values(getTableColumns(table)).map(column => `${getTableName(table)}.${column.name}`));
  // Calendar service identity is projected without commercial/customer details.
  if (feature === "calendar") columns.push(
    `${getTableName(operationalServices)}.id`, `${getTableName(operationalServices)}.assignment_id`,
    `${getTableName(operationalServices)}.service_number`);
  return [...new Set(columns)];
}
export const fleetReadIdentifiers = new Set(Object.keys(fleetReadDependencies)
  .flatMap(feature => fleetReadColumns(feature as FleetReadFeature)));
// Fixed safe identifiers for command-readiness diagnostics, never row data.
for (const identifier of [
  "partner_crews.personnel_owner_guard", "partner_crews.trg_partner_personnel_identity",
  "personnel_events.personnel_history_guard", "partner_company_memberships.trg_partner_membership_identity",
  "crew_availability_windows.personnel_window_guard", "personnel_allocations.personnel_allocation_guard",
]) fleetReadIdentifiers.add(identifier);
