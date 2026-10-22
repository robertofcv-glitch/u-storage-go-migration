import assert from "node:assert/strict";
import { test } from "node:test";
import { getAuthBackHref, getSafePublicBackPath } from "./authBackNavigation";

const origin = "https://platform.example";

test("back navigation preserves public page context, including staff entry", () => {
  for (const path of ["/", "/about", "/quote?draft=saved#details", "/staff-access", "/mover/onboarding", "/blog/moving-tips", "/QR/"]) {
    assert.equal(getSafePublicBackPath(path, origin), path);
    assert.equal(getSafePublicBackPath(`${origin}${path}`, origin), path);
  }
});

test("back navigation rejects external, auth, protected and malformed targets", () => {
  for (const path of [
    "https://accounts.example/sign-in", "//external.example", "/\\external.example",
    "javascript:alert(1)", "data:text/html,hello", "/api/auth/logout",
    "/sign-in", "/sign-up/verify-email-address", "/auth/continue",
    "/login", "/reset-password", "/quote-access", "/admin-invitation",
    "/dashboard/quotes", "/admin/dashboard", "/mover/dashboard", "/account",
    "/pay/toku/token", "/%73ign-in", "/blog/%2fadmin", "/blog/%255cadmin",
    "/blog/%", "/blog/%00", "/about\n", "about", "https://user@platform.example/about",
  ]) assert.equal(getSafePublicBackPath(path, origin), null, path);
});

test("back navigation uses stored public page, then referrer, then home", () => {
  assert.equal(getAuthBackHref({ origin, storedPath: "/about", referrer: `${origin}/blog` }), "/about");
  assert.equal(getAuthBackHref({ origin, storedPath: "/sign-up", referrer: `${origin}/staff-access` }), "/staff-access");
  assert.equal(getAuthBackHref({ origin, storedPath: "//external.example", referrer: "https://external.example" }), "/");
  assert.equal(getAuthBackHref({ origin }), "/");
});

test("base-path apps cannot return outside their platform mount", () => {
  assert.equal(getSafePublicBackPath("/app/about?from=home", origin, "/app"), "/app/about?from=home");
  assert.equal(getSafePublicBackPath("/about", origin, "/app"), null);
  assert.equal(getSafePublicBackPath("/app/sign-in", origin, "/app"), null);
  assert.equal(getAuthBackHref({ origin, basePath: "/app" }), "/app/");
});
