import test from "node:test";
import assert from "node:assert/strict";
import { captureOrigin, creatorId, listMarketingTags, listPeople, matchesCreator, matchesMarketingTag, numericValue, quoteAmount, readQuoteListState, sortQuoteList } from "./quoteList";

test("quote customer amount precedence keeps zero, currency and invalid evidence honest", () => {
  assert.deepEqual(quoteAmount({ id: "a", priceProposalAmount: "0", priceProposalCurrency: "USD", finalPrice: "90", estimatedCurrency: "MXN" }), { value: 0, currency: "USD", source: "proposal" });
  assert.deepEqual(quoteAmount({ id: "a", finalPrice: "10", priceProposalCurrency: "USD", estimatedCurrency: "MXN" }), { value: 10, currency: "MXN", source: "final" });
  assert.equal(quoteAmount({ id: "a", priceProposalAmount: "bad", finalPrice: "10" }).value, null);
  for (const value of [null, undefined, "", " ", "bad", "Infinity", "0x10", -1, NaN]) assert.equal(numericValue(value), null);
  assert.equal(numericValue("10.50"), 10.5);
  assert.equal(numericValue(0), 0);
});
test("numeric ordering uses complete dataset, fixed currency groups, missing last, stable ties", () => {
  const rows = [
    { id: "z", finalPrice: "10.5", estimatedCurrency: "MXN", requiredVehicleVolumeM3: "10.5" },
    { id: "b", finalPrice: "2", estimatedCurrency: "MXN", requiredVehicleVolumeM3: "2" },
    { id: "a", finalPrice: "2", estimatedCurrency: "MXN", requiredVehicleVolumeM3: "2" },
    { id: "u", finalPrice: "1", estimatedCurrency: "USD" },
    { id: "zero", finalPrice: "0", estimatedCurrency: "MXN", requiredVehicleVolumeM3: "0" },
    { id: "missing", finalPrice: "invalid" },
  ];
  assert.deepEqual(sortQuoteList(rows, "amount", "asc").map(q => q.id), ["zero", "a", "b", "z", "u", "missing"]);
  assert.deepEqual(sortQuoteList(rows, "amount", "desc").map(q => q.id), ["z", "a", "b", "zero", "u", "missing"]);
  assert.deepEqual(sortQuoteList(rows, "volume", "desc").map(q => q.id), ["z", "a", "b", "zero", "missing", "u"]);
  assert.equal(rows[0].id, "z", "does not mutate source board membership");
  const dates = [{ id: "missing", createdAt: "bad" }, { id: "old", createdAt: "2025-01-01" }, { id: "new", createdAt: "2026-01-01" }];
  assert.deepEqual(sortQuoteList(dates, "createdAt", "desc").map(q => q.id), ["new", "old", "missing"]);
  assert.deepEqual(sortQuoteList(dates, "createdAt", "asc").map(q => q.id), ["old", "new", "missing"]);
});
test("original creator never borrows customer, owner or submission attribution", () => {
  const row = { id: "a", createdByAdminId: "original", creator: { id: "original", fullName: "Original", email: "original@example.test" }, followUpOwnerId: "replacement" };
  assert.equal(creatorId(row), "original");
  assert.ok(matchesCreator(row, "mine", "original"));
  assert.ok(!matchesCreator(row, "mine", "replacement"));
  assert.ok(matchesCreator({ id: "old", createdByAdminId: "deleted" }, "unknown"));
  assert.equal(creatorId({ id: "public", followUpOwnerId: "owner" }), null);
  assert.deepEqual(listPeople([row], "creator").map(p => p.id), ["original"]);
  assert.equal(captureOrigin({ id: "a", quoteOrigin: "partner" }), "unknown");
});
test("validated URL state defaults to board and preserves explicit list", () => {
  const read = (query: string) => readQuoteListState(new URLSearchParams(query));
  assert.equal(read("").view, "board");
  assert.equal(read("view=invalid").view, "board");
  assert.equal(read("view=list&origin=assisted&creator=mine&page=2").view, "list");
  const invalid = read("sort=bad&direction=bad&page=999999999999&stage=bad&origin=bad&creator=%3Cscript%3E");
  assert.equal(invalid.sort, "createdAt");
  assert.equal(invalid.direction, "desc");
  assert.equal(invalid.page, 1);
  assert.equal(invalid.stage, "all");
  assert.equal(invalid.origin, "all");
  assert.equal(invalid.creator, "all");
});
test("marketing campaign and content filters preserve exact tags and URL state", () => {
  const rows = [
    { id: "a", utmCampaign: "Spring", utmContent: "Hero" },
    { id: "b", acquisition: { latest: { utmCampaign: "spring", utmContent: "Sidebar" } } },
    { id: "c", acquisition: { first: { utmCampaign: "Spring", utmContent: "Hero" } } },
  ];
  assert.deepEqual(listMarketingTags(rows, "campaign"), ["spring", "Spring"]);
  assert.deepEqual(listMarketingTags(rows, "content"), ["Hero", "Sidebar"]);
  assert.ok(matchesMarketingTag(rows[0], "campaign", "Spring"));
  assert.ok(!matchesMarketingTag(rows[1], "campaign", "Spring"));
  assert.ok(!matchesMarketingTag({ utmContent: "stale", acquisition: {
    first: { utmContent: "Hero" }, latest: { utmCampaign: "next" },
  } }, "content", "Hero"), "Missing latest content must not borrow from first");
  assert.deepEqual(
    (({ campaign, content }) => ({ campaign, content }))(readQuoteListState(new URLSearchParams("campaign=Spring&content=Hero"))),
    { campaign: "Spring", content: "Hero" },
  );
});
