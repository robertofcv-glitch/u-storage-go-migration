/** Resource occupation around the agreed service interval. Stored reservations
 * retain their original service instants; effective calendars subtract buffers.
 */
export function resourceBuffers(company: { travelBufferMinutes: number | null; turnaroundBufferMinutes: number | null }) {
  const before = company.travelBufferMinutes, after = company.turnaroundBufferMinutes;
  return before !== null && after !== null && Number.isFinite(before) && Number.isFinite(after) &&
    before >= 0 && after >= 0 && before <= 1440 && after <= 1440 ? { before, after } : null;
}
export function bufferedInterval<T extends { startsAt: Date; endsAt: Date }>(interval: T, buffers: { before: number; after: number } | null) {
  return { ...interval, startsAt: new Date(+interval.startsAt - (buffers?.before || 0) * 60000),
    endsAt: new Date(+interval.endsAt + (buffers?.after || 0) * 60000) };
}
