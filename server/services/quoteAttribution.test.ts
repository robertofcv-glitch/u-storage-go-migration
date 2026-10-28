import test from "node:test";
import assert from "node:assert/strict";
import { quoteAcquisitionUpdate } from "./quoteAttribution";
import { makeAcquisitionTouch } from "@shared/quoteAttribution";

test("optional metadata is bounded and freezes without mixing legacy fields", async () => {
  assert.deepEqual(await quoteAcquisitionUpdate(null, {
    acquisition: { version: 1, first: "broken" }, utmSource: "google",
    utmCampaign: "Bearer secret", landingPage: "/?token=private", referrerUrl: "https://instagram.com/private?token=private",
  }), {
    utmSource: "google", utmMedium: null, utmCampaign: null, utmTerm: null,
    utmContent: null, landingPage: "/", referrerUrl: "instagram.com",
  });
  assert.deepEqual(await quoteAcquisitionUpdate({ isPartial: true, utmSource: "legacy" }, { utmSource: "other", utmMedium: "cpc" }), {});
  const first = makeAcquisitionTouch({ landingPage: "/", capturedAt: Date.now(), utmSource: "google", utmMedium: "cpc" })!;
  const acquisition = { version: 1 as const, first, latest: first };
  const result = await quoteAcquisitionUpdate(null, { acquisition });
  assert.deepEqual(result.acquisition, acquisition);
  assert.equal(result.utmSource, "google");
  assert.equal(result.landingPage, "/");
  assert.deepEqual(await quoteAcquisitionUpdate({ acquisition, isPartial: false }, { acquisition: null, utmSource: "evil" }), {});
  assert.deepEqual(await quoteAcquisitionUpdate({ acquisition, isPartial: true }, { acquisition: { first: "bad" } }), result);
  assert.equal(JSON.stringify(result).includes("partner"), false);
  assert.equal(JSON.stringify(result).includes("createdBy"), false);
});
