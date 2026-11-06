// Browser-only fixtures exercise the real hook without signing in, bypassing
// server authentication, or writing accounts to either database.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";

const origin = process.env.REPLIT_DEV_DOMAIN
  ? `https://${process.env.REPLIT_DEV_DOMAIN}`
  : "http://127.0.0.1:5000";
const executablePath = execFileSync("sh", ["-c", "command -v chromium"], { encoding: "utf8" }).trim();
const browser = await chromium.launch({ executablePath, args: ["--no-sandbox"] });
try {
  for (const fixture of [
    { name: "missing local identity", status: 200, body: { user: null } },
    { name: "account mode disabled", status: 503, body: { code: "ACCOUNT_MODE_DISABLED" } },
    { name: "email verification required", status: 403, body: { code: "EMAIL_VERIFICATION_REQUIRED" } },
  ]) {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      page.on("pageerror", error => console.error("Fixture browser error:", error.message));
      const source = await (await context.request.get(`${origin}/src/hooks/useAuth.tsx`)).text();
      const appSource = await (await context.request.get(`${origin}/src/App.tsx`)).text();
      const imports = [...`${source}\n${appSource}`.matchAll(/from\s+"([^"]+)"/g)].map(match => match[1]);
      const reactUrl = imports.find(url => /\/react\.js/.test(url));
      const queryUrl = imports.find(url => /tanstack_react-query/.test(url));
      const clerkUrl = imports.find(url => /clerk_react/.test(url));
      assert.ok(reactUrl && queryUrl && clerkUrl, "Vite dependency URLs must be available");
      let requests = 0;
      let recovered = false;
      await page.route(`**${clerkUrl.split("?")[0]}*`, route => route.fulfill({
        contentType: "application/javascript",
        body: `export const useAuth = () => ({isLoaded:true,isSignedIn:true,sessionId:"synthetic-session"});
          export const useClerk = () => ({signOut:async()=>{}});`,
      }));
      await page.route("**/api/impersonate/current", route => {
        requests++;
        return route.fulfill({
          status: recovered ? 200 : fixture.status,
          contentType: "application/json",
          body: JSON.stringify(recovered ? { user: { id: "synthetic-user", roles: [] } } : fixture.body),
        });
      });
      await page.route("**/__identity-recovery-test", route => route.fulfill({
        contentType: "text/html",
        body: `<div id="root"></div><script type="module">
          import * as React from ${JSON.stringify(reactUrl)};
          import {QueryClient, QueryClientProvider} from ${JSON.stringify(queryUrl)};
          import "/@vite/client";
          import RefreshRuntime from "/@react-refresh";
          RefreshRuntime.injectIntoGlobalHook(window);
          window.$RefreshReg$ = () => {};
          window.$RefreshSig$ = () => type => type;
          window.__vite_plugin_react_preamble_installed__ = true;
          const {useCurrentIdentity} = await import("/src/hooks/useAuth.tsx");
          const domSource = await (await fetch("/src/main.tsx")).text();
          const domUrl = [...domSource.matchAll(/from\\s+"([^"]+)"/g)].map(m=>m[1]).find(u=>u.includes("react-dom_client"));
          const dom = await import(domUrl);
          const createRoot = dom.createRoot || dom.default.createRoot;
          const h = React.createElement || React.default.createElement;
          function ErrorView() {
            const identity = useCurrentIdentity();
            return h("button", {onClick:()=>identity.refetch()}, "Retry connection");
          }
          function LoadingView() {
            const identity = useCurrentIdentity();
            return h("p", null, identity.data?.user ? "Account ready" : "Loading");
          }
          function Gate() {
            const identity = useCurrentIdentity();
            return h(identity.error ? ErrorView : LoadingView);
          }
          createRoot(document.getElementById("root")).render(h(QueryClientProvider,
            {client:new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}})}, h(Gate)));
        </script>`,
      }));
      await page.goto(`${origin}/__identity-recovery-test`);
      await page.getByRole("button", { name: "Retry connection" }).waitFor();
      await page.waitForTimeout(1500);
      assert.equal(requests, 1, `${fixture.name}: mounting error observers must not retry`);
      recovered = true;
      await page.getByRole("button", { name: "Retry connection" }).click();
      await page.getByText("Account ready", { exact: true }).waitFor();
      assert.equal(requests, 2, `${fixture.name}: manual retry must still recover`);
      console.log(`PASS: ${fixture.name}: stable error and explicit recovery`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
