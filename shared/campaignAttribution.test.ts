import test from "node:test";
import assert from "node:assert/strict";
import { makeAcquisitionTouch, acquisitionProjection } from "./quoteAttribution";
import { campaignSignature, sanitizeCampaignSession, campaignEvidence, CAMPAIGN_SESSION_IDLE_MS } from "./campaignAttribution";
import { externalCampaignTags, externalCampaignLinkSchema, createCampaignLinkSchema, USTORAGE_CAMPAIGNS } from "./campaignLinks";
import { aggregateCampaignReport, campaignBounds, campaignReportSchema } from "./campaignReport";

const now = Date.parse("2026-11-27T18:00:00Z");
const touch = (content: string, at = now) => makeAcquisitionTouch({
  capturedAt: at, landingPage: "/", utmSource: " U-Storage.com.mx ", utmMedium: " Referral ",
  utmCampaign: " Reserva ", utmContent: content, utmTerm: " Mudanzas CDMX ",
}, now)!;
const session = { version: 1 as const, id: "12345678-1234-4234-8234-123456789abc",
  startedAt: now, activeAt: now, first: touch("gracias"), last: touch("gracias") };
const evidence = { status: "recorded" as const, session };
const library = ["gracias", "mudanzas"].map((content, index) => ({
  id: String(index), landingPath: "/", utmSource: "u-storage.com.mx", utmMedium: "referral",
  utmCampaign: "reserva", utmContent: content, utmTerm: "mudanzas cdmx", note: "", name: content,
  url: "https://u-storage-go.com.mx/",
}));
const range = { startDate: "2026-11-27", endDate: "2026-11-27", environment: "preview" as const, touch: "first" as const };
test("one bounded normalization retains real UTM sources separately from channels", () => {
  const a = touch(" GRACIAS ");
  assert.equal(a.utmSource, "U-Storage.com.mx");
  assert.equal(a.source, "u-storage.com.mx");
  assert.equal(a.channel, "tagged");
  assert.equal(a.utmContent, "GRACIAS");
  assert.equal(a.utmTerm, "Mudanzas CDMX");
  assert.equal(acquisitionProjection({ version: 1, first: a }).utmSource, "U-Storage.com.mx");
  for (const value of ["person@example.test", "5599999999", "sk_live_example", "bearer secret"])
    assert.equal(makeAcquisitionTouch({ capturedAt: now, landingPage: "/", utmContent: value }, now)?.utmContent, undefined);
});
test("session validation excludes expired, future, malformed and raw arbitrary evidence", () => {
  assert.deepEqual(sanitizeCampaignSession({ ...session, privateNote: "secret" }, now), session);
  assert.equal(sanitizeCampaignSession(session, now + CAMPAIGN_SESSION_IDLE_MS + 1), null);
  assert.equal(sanitizeCampaignSession({ ...session, id: "private-user" }, now), null);
  assert.equal(sanitizeCampaignSession({ ...session, activeAt: now + 120000 }, now), null);
  assert.equal(sanitizeCampaignSession({ ...session, startedAt: now - 1 }, now), null);
  assert.deepEqual(campaignEvidence({ status: "assisted", session }, now), { status: "unavailable" });
});
test("approved external URLs stay byte-for-byte intact; signatures normalize tags and reject private or ambiguous URLs", () => {
  for (const link of USTORAGE_CAMPAIGNS) {
    const tags = externalCampaignTags(link.url)!;
    assert.ok(tags);
    const parsed = externalCampaignLinkSchema.parse({ ...link, origin: "external", partner: "U-Storage", note: "Private brief" });
    assert.equal(parsed.url, link.url);
    assert.equal(tags.utmSource, "u-storage.com.mx");
    assert.ok(!link.url.includes(parsed.note));
  }
  assert.equal(campaignSignature(touch(" GRACIAS ")), campaignSignature(touch("gracias")));
  for (const url of ["https://evil.test/?utm_source=partner", USTORAGE_CAMPAIGNS[0].url + "&token=private",
    USTORAGE_CAMPAIGNS[0].url + "&utm_source=duplicate", USTORAGE_CAMPAIGNS[0].url + "#private"])
    assert.equal(externalCampaignTags(url), null);
  assert.equal(createCampaignLinkSchema.parse({ landingPath: "/", utmSource: " PARTNER ",
    utmMedium: " Referral ", utmCampaign: " New " }).utmSource, "partner");
});
test("Mexico City inclusive cohort boundaries, distinct sessions, outcomes and clicks remain separate", () => {
  const bounds = campaignBounds(range);
  assert.equal(new Date(bounds.start).toISOString(), "2026-11-27T06:00:00.000Z");
  assert.equal(new Date(bounds.until).toISOString(), "2026-11-28T06:00:00.000Z");
  const views = [
    { id: "view1", createdAt: new Date(now), evidence },
    { id: "view2", createdAt: new Date(now), evidence },
    { id: "click", createdAt: new Date(now), evidence, event: "whatsapp" },
  ];
  const quotes = [
    { id: "q1", isPartial: false, commercialStage: "confirmed", evidence },
    { id: "q1", isPartial: false, commercialStage: "confirmed", evidence },
    { id: "q2", isPartial: false, commercialStage: "completed", evidence },
    { id: "draft", isPartial: true, commercialStage: "confirmed", evidence },
    { id: "legacy", isPartial: false, evidence: null },
  ];
  const report = aggregateCampaignReport(library, views, quotes, range);
  assert.equal(report.links[0].visits, 2);
  assert.equal(report.links[0].sessions, 1);
  assert.equal(report.links[0].submittedQuotes, 2);
  assert.equal(report.links[0].bookings, 2);
  assert.equal(report.links[0].quoteConversion, 100);
  assert.equal(report.links[0].bookingConversion, 100);
  assert.equal(report.links[0].contactClicks, 1);
  assert.equal(report.links[1].quoteConversion, null);
  assert.equal(report.coverage.legacyQuotes, 1);
  assert.equal(campaignReportSchema.safeParse({ ...range, startDate: "2026-02-30" }).success, false);
});
test("first/last snapshots and ambiguous or missing historical content are not mixed", () => {
  const later = { ...session, activeAt: now + 1000, last: touch("mudanzas", now + 1000) };
  const views = [{ id: "a", createdAt: new Date(now), evidence },
    { id: "b", createdAt: new Date(now + 1000), evidence: { status: "recorded" as const, session: later } }];
  const quotes = [{ id: "q", isPartial: false, evidence }];
  const first = aggregateCampaignReport(library, views, quotes, range);
  assert.equal(first.links[0].sessions, 1); assert.equal(first.links[1].sessions, 0);
  const last = aggregateCampaignReport(library, views, quotes, { ...range, touch: "last" });
  assert.equal(last.links[0].sessions, 1); assert.equal(last.links[1].sessions, 1);
  assert.equal(last.links[0].quoteConversion, 100);
  const ambiguous = aggregateCampaignReport([...library, { ...library[0], id: "ambiguous" }], views, [], range);
  assert.equal(ambiguous.links[0].sessions, 0);
  assert.equal(ambiguous.coverage.unmatchedSessions, 1);
});
