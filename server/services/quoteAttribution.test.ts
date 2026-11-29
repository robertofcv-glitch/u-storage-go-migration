import test from "node:test";
import assert from "node:assert/strict";
import { quoteAcquisitionUpdate } from "./quoteAttribution";
import { makeAcquisitionTouch } from "@shared/quoteAttribution";
import { db, pool } from "../db";
import { readFile } from "node:fs/promises";
import { quoteAcquisitionReady, readQuoteAcquisition } from "./quoteAcquisitionMetadata";
import type { Quote } from "@shared/schema";

test("optional metadata is bounded, capability-gated, and freezes without mixing legacy fields", async () => {
  try {
  const failure = new Error("Synthetic unexpected database failure");
  const brokenDatabase = { execute: async () => { throw failure; } } as unknown as Pick<typeof db, "execute">;
  await assert.rejects(quoteAcquisitionReady(brokenDatabase), error => error === failure);
  await assert.rejects(readQuoteAcquisition({ id: "synthetic" } as Quote, brokenDatabase), error => error === failure);
  assert.deepEqual(await quoteAcquisitionUpdate(null, {
    acquisition: { version: 1, first: "broken" }, utmSource: "google",
    utmCampaign: "Bearer secret", landingPage: "/?token=private", referrerUrl: "https://instagram.com/private?token=private",
  }), {
    campaignEvidence: { status: "unavailable" },
    utmSource: "google", utmMedium: null, utmCampaign: null, utmTerm: null,
    utmContent: null, landingPage: "/", referrerUrl: "instagram.com",
  });
  assert.deepEqual(await quoteAcquisitionUpdate({ isPartial: true, utmSource: "legacy" }, { utmSource: "other", utmMedium: "cpc" }), { campaignEvidence: { status: "unavailable" } });
  const first = makeAcquisitionTouch({ landingPage: "/", capturedAt: Date.now(), utmSource: "google", utmMedium: "cpc" })!;
  const acquisition = { version: 1 as const, first, latest: first };
  const unavailable = await quoteAcquisitionUpdate(null, { acquisition });
  assert.equal(unavailable.acquisition, undefined);
  assert.equal(unavailable.utmSource, "google");
  assert.deepEqual(await quoteAcquisitionUpdate({ isPartial: true, utmSource: "legacy" }, { acquisition }), { campaignEvidence: { status: "unavailable" } });
  await db.execute(await readFile("migrations/0068_quote_acquisition.sql", "utf8"));
  const result = await quoteAcquisitionUpdate(null, { acquisition });
  assert.deepEqual(result.acquisition, acquisition);
  assert.equal(result.utmSource, "google");
  assert.equal(result.landingPage, "/");
  assert.deepEqual(await quoteAcquisitionUpdate({ acquisition, isPartial: false }, { acquisition: null, utmSource: "evil" }), {});
  assert.deepEqual(await quoteAcquisitionUpdate({ acquisition, isPartial: true }, { acquisition: { first: "bad" } }), result);
  assert.equal(JSON.stringify(result).includes("partner"), false);
  assert.equal(JSON.stringify(result).includes("createdBy"), false);
  } finally { await pool.end(); }
});
