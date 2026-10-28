import { getTableColumns, getTableName } from "drizzle-orm";
import {
  partnerVehicles, moverProfiles, partnerCrews, vehicleAvailabilityWindows,
  crewAvailabilityWindows, assignmentReservations, crewAssignmentReservations,
  partnerCalendarExceptions, partnerOperatingSchedules, dispatchAssignments,
  assignmentVehicles, assignmentCrews, personnelAllocations, operationalServices,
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
  calendar: [...vehicleAvailability, ...personnelAvailability, partnerOperatingSchedules,
    dispatchAssignments, assignmentVehicles, assignmentCrews, personnelAllocations],
} as const;
export type FleetReadFeature = keyof typeof fleetReadDependencies;
export function fleetReadColumns(feature: FleetReadFeature) {
  const columns = fleetReadDependencies[feature].flatMap(table =>
    Object.values(getTableColumns(table)).map(column => `${getTableName(table)}.${column.name}`));
  // The calendar deliberately projects only these two service columns.
  if (feature === "calendar") columns.push(
    `${getTableName(operationalServices)}.id`, `${getTableName(operationalServices)}.assignment_id`);
  return [...new Set(columns)];
}
export const fleetReadIdentifiers = new Set(Object.keys(fleetReadDependencies)
  .flatMap(feature => fleetReadColumns(feature as FleetReadFeature)));
