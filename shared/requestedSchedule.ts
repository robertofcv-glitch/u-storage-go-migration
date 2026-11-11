/** Saved customer constraints, never the final commercial appointment. */
export default interface RequestedSchedule {
  requestedDate?: string | null;
  requestedTime?: string | null;
  availabilityStart?: string | null;
  availabilityEnd?: string | null;
  preferredDates?: string[];
  blockedDates?: string[];
  timezone?: string | null;
  proposedLocal?: string | null;
}
