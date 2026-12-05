import test from "node:test";
import assert from "node:assert/strict";
import { aggregateMarketingAttribution } from "./marketingAttribution";
import { makeAcquisitionTouch } from "./quoteAttribution";

const at = Date.parse("2026-12-01T18:00:00Z");
const first = makeAcquisitionTouch({ capturedAt: at, landingPage: "/", utmSource: "U-Storage.com.mx",
  utmMedium: "email", utmCampaign: "pilot-A", utmContent: "t1-a-ola1" }, at)!;
const latest = makeAcquisitionTouch({ capturedAt: at + 1000, landingPage: "/mudanza/reserva",
  utmSource: "newsletter", utmCampaign: "pilot-B", utmContent: "t2-b-ola2" }, at + 1000)!;
const range = { from: "2026-12-01", to: "2026-12-01", start: "2026-12-01T06:00:00Z", endExclusive: "2026-12-02T06:00:00Z" };
const quote = { id: "a", quoteOrigin: "public", isPartial: false, submittedAt: "2026-12-01T18:00:00Z",
  commercialStage: "confirmed", acquisition: { version: 1 as const, first, latest } };

test("campaign report separates explicit tags, inferred sources and assisted or missing history", () => {
  const referral = makeAcquisitionTouch({ capturedAt: at, landingPage: "/", referringHost: "u-storage.com.mx" }, at)!;
  const report = aggregateMarketingAttribution([
    quote, quote, // deduplicated
    { ...quote, id: "draft", commercialStage: "draft", isPartial: true },
    { ...quote, id: "inferred", commercialStage: "sent", acquisition: { version: 1, first: referral } },
    { ...quote, id: "old", acquisition: null, utmSource: "tagged_other" } as any,
    { ...quote, id: "staff", quoteOrigin: "assisted" },
    { ...quote, id: "manual", quoteOrigin: "manual_admin" },
    { ...quote, id: "undated", submittedAt: null },
    { ...quote, id: "boundary", submittedAt: range.endExclusive },
  ], range);
  assert.equal(report.totalSubmitted, 5);
  assert.equal(report.undatedSubmitted, 1);
  assert.equal(report.notRecorded, 3);
  const tagged = report.groups.find(q => q.evidence === "explicit")!;
  assert.equal(tagged.utmCampaign, "pilot-B");
  assert.equal(tagged.utmContent, "t2-b-ola2");
  assert.equal(tagged.closedMoves, 1);
  const inferred = report.groups.find(q => q.evidence === "inferred")!;
  assert.equal(inferred.utmSource, null);
  assert.equal(inferred.inferredSource, "referral");
  assert.equal(inferred.closedMoves, 0);
  assert.equal(report.groups.find(q => q.capture === "assisted")!.utmCampaign, null);
  assert.equal(report.groups.find(q => q.capture === "manual_admin")!.utmContent, null);
  const firstReport = aggregateMarketingAttribution([quote], range, "first");
  assert.equal(firstReport.groups[0].utmSource, "U-Storage.com.mx");
  assert.equal(firstReport.groups[0].utmContent, "t1-a-ola1");
});

test("current closed-success stages count once; cancelled and lost do not", () => {
  const report = aggregateMarketingAttribution(["confirmed", "completed", "sent", "cancelled", "lost"]
    .map((commercialStage, i) => ({ ...quote, id: String(i), commercialStage })), range);
  assert.equal(report.groups[0].quotes, 5);
  assert.equal(report.groups[0].closedMoves, 2);
});
