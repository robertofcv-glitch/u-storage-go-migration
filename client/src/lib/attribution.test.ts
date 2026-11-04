import test from "node:test";
import assert from "node:assert/strict";
import { captureAttribution, clearAttribution, getAttribution, mergeAttributionParams, updateAttributionPartner } from "./attribution";
import { isTrustedEmbedMessage } from "./embed";
import { quoteBrowserSession } from "./quoteBrowserSession";
const entries = new Map<string, string>();
let denied = false;
const browserStorage = {
  getItem: (key: string) => { if (denied) throw new Error("denied"); return entries.get(key) || null; },
  setItem: (key: string, value: string) => { if (denied) throw new Error("denied"); entries.set(key, value); },
  removeItem: (key: string) => { if (denied) throw new Error("denied"); entries.delete(key); },
};
const location = { pathname: "/", search: "", origin: "https://app.example.test", hostname: "app.example.test" };
const parent = {};
Object.defineProperty(globalThis, "window", { configurable: true, value: { location, parent, sessionStorage: browserStorage } });
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: browserStorage });
Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: browserStorage });
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { doNotTrack: "0" } });
Object.defineProperty(globalThis, "document", { configurable: true, value: { referrer: "" } });
const visit = (path: string, query = "", referrer = "") => {
  Object.assign(location, { pathname: path, search: query });
  Object.assign(document, { referrer });
  captureAttribution();
};
test("landing-to-quote capture, partial campaigns, partners and repeat quoting do not mix visits", async () => {
  clearAttribution();
  visit("/", "?utm_source=google&utm_medium=cpc&utm_campaign=first&gclid=discard");
  const first = getAttribution()!.acquisition!.first;
  visit("/about", "", "https://www.google.com");
  visit("/quote");
  assert.deepEqual(getAttribution()!.acquisition!.first, first);
  // Positive time ordering is required; ties from duplicate effects are no-ops.
  await new Promise(resolve => setTimeout(resolve, 2));
  visit("/quote", "?utm_campaign=second");
  assert.deepEqual(getAttribution()!.acquisition!.latest, first, "Internal tagged links are not a fresh arrival");
  mergeAttributionParams({ utm_campaign: "second", landingPage: "/" });
  const latest = getAttribution()!.acquisition!.latest!;
  assert.equal(latest.utmCampaign, "second");
  assert.equal(latest.utmSource, undefined);
  assert.equal(latest.utmMedium, undefined);
  visit("/sign-in", "?utm_source=evil&token=private");
  visit("/auth/continue");
  visit("/quote");
  assert.deepEqual(getAttribution()!.acquisition!.latest, latest);
  updateAttributionPartner("u-storage");
  assert.equal(getAttribution()?.partner, "u-storage");
  assert.deepEqual(getAttribution()!.acquisition!.first, first);
  assert.ok(!JSON.stringify(getAttribution()).includes("discard"));
  // A fresh quote session does not clear marketing attribution.
  quoteBrowserSession.setItem("ruku_quote_session_id", "second-quote");
  assert.deepEqual(getAttribution()!.acquisition!.latest, latest);
});
test("QR variants, referral inference, malformed storage and denial never throw", () => {
  for (const path of ["/QR", "/qr/", "/qR"]) {
    clearAttribution(); visit(path);
    assert.equal(getAttribution()?.acquisition?.first.source, "qr");
    visit("/quote");
    assert.equal(getAttribution()?.acquisition?.latest?.landingPage, "/QR");
  }
  clearAttribution();
  visit("/", "", "https://l.instagram.com/?fbclid=discard");
  visit("/quote", "", "https://l.instagram.com/?fbclid=discard");
  assert.equal(getAttribution()?.acquisition?.first.channel, "organic_social");
  assert.equal(getAttribution()?.acquisition?.first.referringHost, "l.instagram.com");
  clearAttribution();
  entries.set("ruku_attribution_v2", "{corrupt");
  assert.doesNotThrow(() => visit("/quote"));
  clearAttribution();
  denied = true;
  assert.doesNotThrow(() => visit("/", "?utm_source=google&utm_medium=cpc"));
  assert.equal(getAttribution()?.acquisition?.first.source, "google");
  assert.doesNotThrow(() => quoteBrowserSession.setItem("draft", "safe"));
  assert.equal(quoteBrowserSession.getItem("draft"), "safe");
  assert.doesNotThrow(() => clearAttribution());
  denied = false;
});
test("trusted embed forwarding is coherent and validates both source and exact origin", () => {
  clearAttribution();
  assert.equal(isTrustedEmbedMessage({ source: parent as Window, origin: "https://u-storage.com.mx" }), true);
  assert.equal(isTrustedEmbedMessage({ source: parent as Window, origin: "https://u-storage.com.mx.evil.test" }), false);
  assert.equal(isTrustedEmbedMessage({ source: {} as Window, origin: location.origin }), false);
  assert.equal(isTrustedEmbedMessage({ source: parent as Window, origin: "null" }), false);
  mergeAttributionParams({ utm_source: "instagram", utm_medium: "paid_social", utm_campaign: "embed", landingPage: "/u-storage", partner: "u-storage" });
  assert.equal(getAttribution()?.acquisition?.first.channel, "paid_social");
  assert.equal(getAttribution()?.acquisition?.first.landingPage, "/u-storage");
  Object.assign(navigator, { doNotTrack: "1" });
  assert.equal(getAttribution(), null);
  assert.doesNotThrow(captureAttribution);
  Object.assign(navigator, { doNotTrack: "0" });
});
test("legacy partner survives without inventing first-touch evidence from mixed legacy tags", () => {
  clearAttribution();
  entries.set("ruku_attribution", JSON.stringify({
    partner: "u-storage", utmSource: "google", utmMedium: "paid_social",
    capturedAt: Date.now(), landingPage: "/?token=drop",
  }));
  visit("/");
  assert.equal(getAttribution()?.partner, "u-storage");
  assert.equal(getAttribution()?.acquisition?.first.source, "direct_unknown");
  assert.equal(getAttribution()?.acquisition?.first.utmSource, undefined);
  assert.equal(getAttribution()?.acquisition?.first.utmMedium, undefined);
});

test("QR campaign and placement survive quotation without copying private URL data", () => {
  clearAttribution();
  visit("/qR/", "?utm_source=qr&utm_medium=print&utm_campaign=van-launch&qr_id=van-01&qr_placement=side-panel&token=discard");
  const acquisition = getAttribution()!.acquisition!;
  visit("/quote");
  assert.deepEqual(getAttribution()!.acquisition, acquisition);
  assert.equal(acquisition.first.qrId, "van-01");
  assert.equal(acquisition.first.qrPlacement, "side-panel");
  assert.equal(acquisition.first.utmCampaign, "van-launch");
  assert.ok(!JSON.stringify(acquisition).includes("discard"));
});

test("QR-to-quote respects both existing browser privacy controls", () => {
  for (const control of [{ doNotTrack: "1", globalPrivacyControl: false }, { doNotTrack: "0", globalPrivacyControl: true }]) {
    clearAttribution();
    Object.assign(navigator, control);
    visit("/QR", "?utm_campaign=van-launch&qr_placement=side-panel");
    visit("/quote");
    assert.equal(getAttribution(), null);
    assert.equal(entries.has("ruku_attribution_v2"), false);
  }
  Object.assign(navigator, { doNotTrack: "0", globalPrivacyControl: false });
  clearAttribution();
});
