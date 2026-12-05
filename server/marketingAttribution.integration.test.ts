import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { db, pool } from "./db";
import { quotes, quoteActivityLog } from "@shared/schema";
import { makeAcquisitionTouch } from "@shared/quoteAttribution";
import { getMarketingAttribution, marketingAttributionFilters } from "./services/marketingAttribution";

test("commercial attribution reads real submission cohorts and tolerates unavailable history", async () => {
  try {
    const stamp = new Date("2026-12-01T18:00:00Z");
    const seed = async (origin: string, stage: string, submitted = true, partial = false) => {
      const [q] = await db.insert(quotes).values({
        fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "small",
        serviceMode: "general_point_to_point", quoteOrigin: origin, commercialStage: stage,
        isPartial: partial, utmCampaign: "ambiguous-legacy",
      }).returning();
      if (submitted) await db.insert(quoteActivityLog).values({ quoteId: q.id,
        actionType: "quote_submitted", actorType: "client", description: "Synthetic submission", createdAt: stamp });
      return q;
    };
    const publicQuote = await seed("public", "confirmed");
    await seed("assisted", "completed");
    await seed("public", "sent", false);
    await seed("public", "draft", false, true);
    const filters = { from: "2026-12-01", to: "2026-12-01", model: "latest" as const };
    const old = await getMarketingAttribution(filters);
    assert.equal(old.totalSubmitted, 2);
    assert.equal(old.notRecorded, 2);
    assert.equal(old.undatedSubmitted, 1);
    assert.ok(old.groups.every(row => row.utmCampaign === null));
    await db.execute(sql.raw(await readFile("migrations/0102_quote_attribution_storage.sql", "utf8")));
    const first = makeAcquisitionTouch({ capturedAt: stamp.getTime(), landingPage: "/",
      utmSource: "U-Storage.com.mx", utmCampaign: "A", utmContent: "t1-a-ola1" }, stamp.getTime())!;
    const latest = makeAcquisitionTouch({ capturedAt: stamp.getTime() + 1000, landingPage: "/about",
      utmSource: "newsletter", utmCampaign: "B" }, stamp.getTime() + 1000)!;
    // Only synthetic fixture setup, not a migration/backfill.
    await db.execute(sql`UPDATE quotes SET acquisition=${JSON.stringify({ version: 1, first, latest })}::jsonb
      WHERE id=${publicQuote.id}`);
    const result = await getMarketingAttribution(filters);
    assert.equal(result.totalSubmitted, 2);
    assert.equal(result.notRecorded, 1);
    assert.equal(result.groups.find(row => row.capture === "public")?.utmCampaign, "B");
    assert.equal(result.groups.find(row => row.capture === "public")?.closedMoves, 1);
    assert.equal(result.groups.find(row => row.capture === "assisted")?.evidence, "not_recorded");
    const firstResult = await getMarketingAttribution({ ...filters, model: "first" });
    assert.equal(firstResult.groups.find(row => row.capture === "public")?.utmContent, "t1-a-ola1");
    assert.equal(marketingAttributionFilters.safeParse({ ...filters, from: "2026-02-30" }).success, false);
    assert.equal(marketingAttributionFilters.safeParse({ ...filters, from: "2024-01-01" }).success, false);
    assert.equal(marketingAttributionFilters.safeParse({ ...filters, from: "2026-12-02" }).success, false);
  } finally { await pool.end(); }
});
