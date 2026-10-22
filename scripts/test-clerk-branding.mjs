// Synthetic component fixtures only: no real session, email, or account writes.
// Run against the development workflow; --live also inspects anonymous Clerk UI.
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import { chromium } from "playwright";

const files = [
  "client/src/components/ClerkShell.tsx",
  "client/src/pages/ManagedSignIn.tsx",
  "client/src/pages/ManagedAccount.tsx",
  "client/src/components/IdentityAccessStatus.tsx",
];
for (const file of files) {
  const source = await readFile(file, "utf8");
  assert.doesNotMatch(source, /\/logo\.svg|U·S|U-Storage <b>|your Clerk|tu cuenta de Clerk|sesión de Clerk/i, file);
}
const bundle = await build({
  entryPoints: ["client/src/components/clerkAppearance.ts"],
  bundle: true, write: false, platform: "node", format: "esm",
});
const appearance = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
const { clerkGlobalAppearance: global, clerkAuthAppearance: auth, clerkProfileAppearance: profile } = appearance;
assert.equal(global.options.logoPlacement, "none", "wrapper supplies the one official logo");
assert.equal(global.elements.cardBox.maxWidth, undefined, "provider must not narrow account settings");
assert.equal(auth.elements.cardBox.maxWidth, "440px");
assert.equal(profile.elements.cardBox.maxWidth, "none");
assert.equal(profile.elements.cardBox.overflow, "visible");
for (const theme of [global, auth, profile]) {
  assert.equal(theme.variables.fontFamily, "Montserrat, system-ui, sans-serif");
  assert.equal(theme.variables.colorPrimary, "var(--usg-orange)");
  assert.equal(theme.elements.formButtonPrimary.color, "var(--usg-ink)");
  assert.ok(theme.elements.formButtonPrimary["&:focus-visible"]);
  assert.ok(theme.elements.formFieldInput["&:focus-visible"]);
  assert.equal(theme.elements.formFieldInput__error.borderColor, "var(--usg-error)");
  assert.ok(theme.elements.formResendCodeLink["&:focus-visible"]);
}
console.log("PASS: official branding and typed shared appearance contracts");

const origin = process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : "http://127.0.0.1:5000";
const output = "generated-artifacts/clerk-branding";
await mkdir(output, { recursive: true });
const executablePath = execFileSync("sh", ["-c", "command -v chromium"], { encoding: "utf8" }).trim();
const browser = await chromium.launch({ executablePath, args: ["--no-sandbox"] });
try {
  const context = await browser.newContext();
  const source = await (await context.request.get(`${origin}/src/pages/ManagedSignIn.tsx`)).text();
  const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map(m => m[1]);
  const hookSource = await (await context.request.get(`${origin}/src/hooks/useAuth.tsx`)).text();
  const appSource = await (await context.request.get(`${origin}/src/App.tsx`)).text();
  const reactUrl = [...`${hookSource}\n${appSource}`.matchAll(/from\s+"([^"]+)"/g)].map(m => m[1]).find(url => /\/react\.js/.test(url));
  const clerkUrl = imports.find(url => /clerk_react/.test(url));
  assert.ok(reactUrl && clerkUrl);
  await context.close();
  for (const lang of ["en", "es"]) {
    for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
      const ctx = await browser.newContext({ viewport });
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      // No provider requests can occur in these fixtures.
      await page.route("**/src/hooks/useAuth.tsx*", route => route.fulfill({
        contentType: "application/javascript",
        body: `export const useAuth=()=>({...window.fixture,
          retryIdentity:async()=>{window.retryCount++;await new Promise(r=>setTimeout(r,180));},
          logout:async()=>{window.logoutCount++;await new Promise(r=>setTimeout(r,180));}});`,
      }));
      await page.route(`**${clerkUrl.split("?")[0]}*`, route => route.fulfill({
        contentType: "application/javascript",
        body: `import * as React from ${JSON.stringify(reactUrl)};
          const h=React.createElement||React.default.createElement;
          function widget(props,name){
            window.widgetProps=props;
            const styles=props.appearance.elements;
            return h("div",{style:styles.rootBox},
              h("div",{style:styles.cardBox,"data-testid":"fixture-widget"},
                h("p",null,"Synthetic "+name+" fixture — not a signed-in provider"),
                ...Array.from({length:name==="account"?12:1},(_,i)=>h("section",{key:i,style:{padding:"20px"}},
                  h("h2",null,name==="account"?"Account section "+(i+1):name),
                  h("label",null,"Fixture field",h("input",{style:styles.formFieldInput})),
                  h("button",{style:{...styles.formButtonPrimary,marginTop:"12px"}},"Fixture action")))));
          }
          export const SignIn=p=>widget(p,"sign-in");
          export const SignUp=p=>widget(p,"sign-up");
          export const UserProfile=p=>widget(p,"account");`,
      }));
      await page.route("**/__clerk-brand-test*", route => route.fulfill({
        contentType: "text/html",
        body: `<div id="root"></div><script type="module">
          import * as React from ${JSON.stringify(reactUrl)};
          import "/@vite/client";
          import RefreshRuntime from "/@react-refresh";
          RefreshRuntime.injectIntoGlobalHook(window);
          window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>t=>t;
          window.__vite_plugin_react_preamble_installed__=true;
          await import("/src/index.css");
          const {default:i18n}=await import("/src/lib/i18n.ts");
          await i18n.changeLanguage(${JSON.stringify(lang)});
          const kind=new URL(location.href).searchParams.get("kind");
          window.fixture={clerkSignedIn:kind!=="signin"&&kind!=="signup",isLoading:kind==="loading",
            identityError:kind==="verification"?{status:403,code:"EMAIL_VERIFICATION_REQUIRED"}:
            kind==="unavailable"?{status:503}:kind==="error"?{status:500}:null};
          window.retryCount=0;window.logoutCount=0;
          const entry=kind==="account"||kind==="loading"?"/src/pages/ManagedAccount.tsx":
            kind==="signin"||kind==="signup"?"/src/pages/ManagedSignIn.tsx":"/src/components/IdentityAccessStatus.tsx";
          const component=await import(entry);
          const domSource=await(await fetch("/src/main.tsx")).text();
          const domUrl=[...domSource.matchAll(/from\\s+"([^"]+)"/g)].map(m=>m[1]).find(u=>u.includes("react-dom_client"));
          const dom=await import(domUrl);
          (dom.createRoot||dom.default.createRoot)(document.getElementById("root")).render(
            (React.createElement||React.default.createElement)(component.default||component.IdentityAccessStatus,{signup:kind==="signup"}));
        </script>`,
      }));
      for (const kind of ["signin", "signup", "account", "loading", "verification", "unavailable", "error"]) {
        await page.goto(`${origin}/__clerk-brand-test?kind=${kind}`);
        await page.locator("main").waitFor();
        await page.evaluate(() => document.fonts.ready);
        if (kind !== "loading") {
          const logos = page.getByRole("img", { name: "U-Storage Go", exact: true });
          assert.equal(await logos.count(), 1, `${kind}: one official logo`);
          assert.match(await logos.getAttribute("src"), /\/brand\/v1\/logos\/official-color\.svg$/);
          assert.ok(await logos.evaluate(img => img.naturalWidth > 0), "official asset loads");
        } else {
          assert.equal(await page.locator("main").getAttribute("aria-busy"), "true");
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${kind}: no horizontal overflow`);
        assert.match(await page.locator("main").evaluate(el => getComputedStyle(el).fontFamily), /Montserrat/);
        if (kind === "account") {
          assert.equal(await page.evaluate(() => window.widgetProps.path), "/account");
          if (viewport.width > 700) assert.ok((await page.getByTestId("fixture-widget").boundingBox()).width > 800);
          await page.getByRole("heading", { name: "Account section 12" }).scrollIntoViewIfNeeded();
          assert.ok(await page.evaluate(() => scrollY > 0), "long account settings scroll");
        }
        if (kind === "signin" || kind === "signup") {
          assert.equal(await page.evaluate(() => window.widgetProps.forceRedirectUrl), "/auth/continue");
        }
        if (["verification", "unavailable", "error"].includes(kind)) {
          assert.doesNotMatch(await page.locator("main").innerText(), /Clerk/);
          const retry = page.locator(".usg-access-primary");
          await retry.click();
          await page.waitForFunction(() => window.retryCount === 1);
          await page.waitForFunction(() => !document.querySelector(".usg-access-primary").disabled);
          assert.equal(await page.locator(".usg-access-account").getAttribute("href"), "/account");
          await page.locator(".usg-access-signout").click();
          await page.waitForFunction(() => window.logoutCount === 1);
        }
        await page.screenshot({ path: `${output}/fixture-${kind}-${lang}-${viewport.width}.jpg`, fullPage: true });
      }
      // The application continuation validates returns against actual grants;
      // anonymous Clerk widgets never choose a privileged destination.
      for (const requested of [
        "/quote?draft=fixture#signup",
        "/mudanza/reserva",
        "//untrusted.invalid",
        "/\\untrusted.invalid",
      ]) {
        await page.evaluate(path => sessionStorage.setItem("launch_return_to", path), requested);
        await page.goto(`${origin}/__clerk-brand-test?kind=signup`);
        await page.getByTestId("fixture-widget").waitFor();
        assert.equal(await page.evaluate(() => window.widgetProps.forceRedirectUrl), "/auth/continue");
        assert.equal(await page.evaluate(() => sessionStorage.getItem("launch_return_to")), requested);
      }
      assert.deepEqual(errors, [], "fixture must not throw");
      await ctx.close();
      console.log(`PASS: synthetic wrappers, settings scroll, recovery actions, redirects (${lang}, ${viewport.width}px)`);
    }
  }
  if (process.argv.includes("--live")) {
    for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
      const ctx = await browser.newContext({ viewport });
      const page = await ctx.newPage();
      for (const route of ["/sign-in", "/sign-up"]) {
        await page.goto(`${origin}${route}`);
        await page.locator(".cl-formFieldInput").first().waitFor();
        for (const lang of ["es", "en"]) {
          const targetLanguage = lang === "es" ? "Switch language to Spanish" : "Cambiar idioma a inglés";
          const toggle = page.getByRole("button", { name: targetLanguage });
          if (await toggle.count()) await toggle.click();
          await page.waitForTimeout(600);
          assert.equal(await page.getByRole("img", { name: "U-Storage Go", exact: true }).count(), 1);
          assert.equal(await page.getByTestId("nav-mobile-bottom").count(), 0, "auth controls must not be covered by fixed mobile navigation");
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          const button = page.locator(".cl-formButtonPrimary").first();
          assert.equal(await button.evaluate(el => getComputedStyle(el).color), "rgb(36, 21, 46)");
          assert.equal(await page.locator(".cl-formFieldInput").first().evaluate(el => getComputedStyle(el).borderWidth), "1px", "provider variants must retain visible field borders");
          await page.locator(".cl-formFieldInput").first().focus();
          await page.screenshot({ path: `${output}/live-${route.slice(1)}-${lang}-${viewport.width}.jpg`, fullPage: true });
          // Empty required fields exercise validation without submitting an identity.
          await button.click();
          assert.ok(await page.locator(".cl-formFieldInput").first().evaluate(el => !el.checkValidity()));
          await page.screenshot({ path: `${output}/live-validation-${route.slice(1)}-${lang}-${viewport.width}.jpg`, fullPage: true });
        }
      }
      await ctx.close();
      console.log(`PASS: real anonymous Clerk sign-in/sign-up, both languages (${viewport.width}px); no credentials submitted`);
    }
  }
} finally {
  await browser.close();
}
