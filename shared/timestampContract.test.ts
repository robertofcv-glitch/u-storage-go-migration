import assert from "node:assert/strict";
import test from "node:test";
import { quotes, quotePaymentReceipts } from "./schema";
import { formatCalendarDate } from "./cityTime";

test("existing Drizzle UTC timestamp convention round-trips without column conversion", () => {
  const old = process.env.TZ;
  try {
    for (const zone of ["UTC", "Asia/Tokyo", "America/Tijuana"]) {
      process.env.TZ = zone;
      const instant = new Date("2030-07-16T06:30:00.000Z");
      assert.equal(quotes.moveDate.mapToDriverValue(instant), instant.toISOString());
      assert.equal(quotes.moveDate.mapFromDriverValue("2030-07-16 06:30:00").toISOString(), instant.toISOString());
      assert.equal(quotePaymentReceipts.effectiveAt.mapFromDriverValue("2030-07-15 23:30:00-07").toISOString(), instant.toISOString());
      assert.equal(quotes.moveAvailabilityStart.getSQLType(), "text");
      assert.match(formatCalendarDate("2030-07-15", "en"), /15/);
    }
  } finally { if (old === undefined) delete process.env.TZ; else process.env.TZ = old; }
});
