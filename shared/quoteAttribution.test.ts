import test from "node:test";
import assert from "node:assert/strict";
import {
  ATTRIBUTION_WINDOW_MS, makeAcquisitionTouch, sanitizeAcquisition, mergeQuoteAcquisition,
  acquisitionProjection, quotePrimarySource, marketingText, publicLandingPath, referringHost,
} from "./quoteAttribution";

const now = Date.now();
const touch = (data: Record<string, unknown> = {}) => makeAcquisitionTouch({ landingPage: "/", capturedAt: now - 1000, ...data }, now)!;
test("deterministic normalization requires positive paid evidence", () => {
  for (const [input, source, channel, basis] of [
    [{ referringHost: "www.google.com" }, "google", "organic_search", "referral"],
    [{ referringHost: "l.instagram.com" }, "instagram", "organic_social", "referral"],
    [{ referringHost: "www.reddit.com" }, "other_social", "organic_social", "referral"],
    [{ referringHost: "news.example.test" }, "referral", "referral", "referral"],
    [{ utmSource: "Google", utmMedium: "cpc" }, "google", "paid_search", "tags"],
    [{ utmSource: "instagram", utmMedium: "paid_social" }, "instagram", "paid_social", "tags"],
    [{ utmSource: "instagram", utmMedium: "social" }, "instagram", "organic_social", "tags"],
    [{ paidMarker: "google" }, "google", "paid_search", "tags"],
    [{ paidMarker: "google", utmSource: "instagram" }, "instagram", "organic_social", "tags"],
    [{ referringHost: "google.com.evil.test" }, "referral", "referral", "referral"],
    [{}, "direct_unknown", "direct_unknown", "direct_unknown"],
    [{ utmCampaign: "partial-new-campaign" }, "direct_unknown", "tagged", "tags"],
    [{ landingPage: "/qR/?secret=drop" }, "qr", "qr", "qr_route"],
    [{ qrPlacement: "branch-door" }, "qr", "qr", "qr_route"],
    [{ utmSource: "newsletter", utmMedium: "email" }, "tagged_other", "tagged", "tags"],
  ] as const) {
    const result = touch(input);
    assert.equal(result.source, source);
    assert.equal(result.channel, channel);
    assert.equal(result.basis, basis);
  }
});
test("first and latest are coherent, immutable and resistant to stale or direct autosaves", () => {
  const first = touch({ utmSource: "google", utmMedium: "cpc", utmCampaign: "old", utmTerm: "supplied-term" });
  const saved = { version: 1 as const, first, latest: first };
  const next = touch({ capturedAt: now, utmCampaign: "new" });
  const merged = mergeQuoteAcquisition(saved, { version: 1, first: next, latest: next }, false, now)!;
  assert.deepEqual(merged.first, first);
  assert.equal(merged.latest?.utmCampaign, "new");
  assert.equal(merged.latest?.utmSource, undefined);
  assert.equal(merged.latest?.utmMedium, undefined);
  assert.equal(merged.latest?.utmTerm, undefined);
  assert.deepEqual(mergeQuoteAcquisition(merged, saved, false, now), merged);
  assert.deepEqual(mergeQuoteAcquisition(merged, { version: 1, first: touch({ capturedAt: now + 1 }) }, false, now), merged);
  assert.deepEqual(mergeQuoteAcquisition(saved, merged, true, now), saved);
  assert.equal(acquisitionProjection(merged).utmTerm, null);
  assert.equal(quotePrimarySource(merged ? { acquisition: merged } : {}), "direct_unknown");
});
test("only allowed bounded evidence survives browser and server sanitization", () => {
  assert.equal(marketingText("Bearer secret"), undefined);
  assert.equal(marketingText("person@example.test"), undefined);
  assert.equal(marketingText("https://example.test?q=token"), undefined);
  assert.equal(marketingText("x".repeat(121)), undefined);
  assert.equal(referringHost("https://user:pass@example.test/path?q=secret"), undefined);
  assert.equal(referringHost("https://news.example.test/path?token=secret#fragment"), "news.example.test");
  for (const path of ["/sign-in/token", "/dashboard/quotes/private", "/pay/toku/secret", "/admin-invitation", "//evil.test", "/mover/invitations/secret"]) assert.equal(publicLandingPath(path), undefined);
  assert.equal(publicLandingPath("/mudanza/reserva?t=bearer#secret"), "/mudanza/reserva");
  const sanitized = sanitizeAcquisition({ version: 1, first: {
    ...touch(), landingPage: "/?gclid=raw&token=private#secret", utmContent: "Bearer token",
    referringHost: "https://instagram.com/private?password=raw", gclid: "raw-ad-id", arbitrary: "drop",
  } }, now)!;
  const serialized = JSON.stringify(sanitized);
  assert.ok(!/raw|private|password|gclid|arbitrary|Bearer/.test(serialized));
  assert.equal(sanitized.first.landingPage, "/");
  assert.equal(sanitizeAcquisition({ version: 1, first: touch({ capturedAt: now - ATTRIBUTION_WINDOW_MS - 1 }) }, now), null);
  assert.equal(makeAcquisitionTouch({ landingPage: "/", capturedAt: Infinity }, now), undefined);
  assert.equal(makeAcquisitionTouch({ landingPage: "/", capturedAt: now + 120_000 }, now), undefined);
  assert.equal(quotePrimarySource({ utmSource: "historical-source" }), "historical-source");
  assert.equal(quotePrimarySource({}), "unknown");
  assert.equal(sanitizeAcquisition({ utmSource: "legacy-mixed" }, now), null);
});
