import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium, type Page } from "playwright";

// Synthetic provider boundary only. These fixtures deliberately do NOT claim
// that Clerk's hosted password/verification/session configuration was exercised.
const providerFixture = `
  import React, {useSyncExternalStore} from "react";
  const snapshot=()=>JSON.stringify([localStorage.getItem("fixture-session"),localStorage.getItem("fixture-loading")]);
  const subscribe=callback=>{
    window.addEventListener("fixture-session",callback);window.addEventListener("storage",callback);
    return ()=>{window.removeEventListener("fixture-session",callback);window.removeEventListener("storage",callback);};
  };
  window.fixtureSession=value=>{
    if(value)localStorage.setItem("fixture-session",value);else localStorage.removeItem("fixture-session");
    window.dispatchEvent(new Event("fixture-session"));
  };
  window.fixtureReady=()=>{localStorage.removeItem("fixture-loading");window.dispatchEvent(new Event("fixture-session"));};
  export function useAuth(){
    const [session,loading]=JSON.parse(useSyncExternalStore(subscribe,snapshot));
    return {isLoaded:loading!=="true",isSignedIn:!!session,sessionId:session};
  }
  export function useClerk(){return {signOut:async()=>window.fixtureSession(null)};}
  async function complete(props,code){
    const response=await fetch("/__fixture/auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code})});
    if(!response.ok){document.querySelector("[role=alert]").textContent="Verify your email";return;}
    const result=await response.json();
    if(result.requiresSignIn){window.location.assign(props.forceRedirectUrl);return;}
    window.fixtureSession("synthetic-session");
    window.location.assign(props.forceRedirectUrl);
  }
  export function SignUp(props){
    const verify=location.pathname.includes("/verify-email-address");
    window.fixtureSignupProps=props;
    if(verify)return React.createElement("form",{onSubmit:event=>{
      event.preventDefault();void complete(props,new FormData(event.currentTarget).get("code"));
    }},React.createElement("label",null,"Verification code",React.createElement("input",{name:"code",required:true})),
      React.createElement("p",{role:"alert"}),React.createElement("button",{type:"submit"},"Verify email"));
    return React.createElement("form",{"data-testid":"provider-registration",onSubmit:async event=>{
      event.preventDefault();
      await fetch("/__fixture/register",{method:"POST"});
      window.location.assign("/sign-up/verify-email-address?invitation=admin");
    }},
      React.createElement("label",null,"First name",React.createElement("input",{name:"firstName",required:true})),
      React.createElement("label",null,"Last name",React.createElement("input",{name:"lastName",required:true})),
      React.createElement("label",null,"Email",React.createElement("input",{name:"email",type:"email",required:true})),
      React.createElement("label",null,"Password",React.createElement("input",{name:"password",type:"password",required:true})),
      React.createElement("button",{type:"submit"},"Register with password"));
  }
  export function SignIn(props){
    return React.createElement("form",{"data-testid":"provider-signin",onSubmit:event=>{
      event.preventDefault();void complete(props,"signin");
    }},React.createElement("label",null,"Email",React.createElement("input",{name:"email",type:"email",required:true})),
      React.createElement("label",null,"Password",React.createElement("input",{name:"password",type:"password",required:true})),
      React.createElement("p",{role:"alert"}),React.createElement("button",{type:"submit"},"Sign in with password"));
  }
`;

test("invitation password-oriented application journey automatically activates and recovers without reenrollment", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "invitation-signup-"));
  const app = express(), server = createServer(app);
  app.use(express.json());
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: false }, appType: "custom",
    plugins: [{ name: "synthetic-invitation-provider", enforce: "pre",
      resolveId(source) { if (source === "@clerk/react") return "\0invitation-signup-provider"; },
      load(id) { if (id === "\0invitation-signup-provider") return providerFixture; },
    }],
  });
  let contextReady = false, verified = false, consumed = false, blocked = "";
  let grants = 0, attempts = 0, registrations = 0, identities = 0;
  let identityFailure = "", ambiguous = false, providerRequiresSignIn = false, accessRemoved = false;
  let identityGate: Promise<void> | null = null;
  let releaseIdentity: (() => void) | undefined;
  let contextGate: Promise<void> | null = null;
  let releaseContext: (() => void) | undefined;
  let preparations = 0, earlyStatusReads = 0;
  const user = (staff: boolean) => ({
    id: "synthetic-invitee", email: "synthetic@u-storage.com.mx", fullName: "Synthetic Invitee",
    roles: [{ role: "client" }, ...(staff ? [{ role: "admin" }] : [])],
    platformRoles: staff ? ["ventas"] : [], effectivePermissions: staff ? ["module:quotes"] : [],
  });
  app.post("/__fixture/register", (_req, res) => { registrations++; res.json({}); });
  app.post("/__fixture/auth", (req, res) => {
    if (!["123456", "signin"].includes(req.body.code)) return res.status(403).json({});
    if (providerRequiresSignIn && req.body.code !== "signin") return res.json({ requiresSignIn: true });
    verified = true; res.json({});
  });
  app.post("/api/platform-invitation/context", async (_req, res) => {
    preparations++;
    if (contextGate) await contextGate;
    contextReady = true; res.json({ status: "ready" });
  });
  app.get("/api/platform-invitation/status", (_req, res) => {
    if (!contextReady) { earlyStatusReads++; return res.status(404).json({ code: "INVITATION_CONTEXT_REQUIRED" }); }
    res.json({ status: blocked || (consumed ? "accepted" : "pending"),
      canAccept: verified && !consumed && !blocked, canContinue: verified && consumed && !blocked, roleName: "ventas" });
  });
  app.post("/api/platform-invitation/accept", (_req, res) => {
    attempts++;
    if (!contextReady || !verified || blocked || consumed) return res.status(409).json({ code: "INVITATION_ALREADY_ACCEPTED" });
    consumed = true; grants++;
    if (ambiguous) return res.status(503).json({ code: "INVITATION_UNAVAILABLE" });
    res.json({ invitation: { status: "accepted" } });
  });
  app.get("/api/impersonate/current", async (_req, res) => {
    identities++;
    if (identityGate) await identityGate;
    if (!verified) return res.status(403).json({ code: "EMAIL_VERIFICATION_REQUIRED" });
    if (identityFailure === "before" || consumed && identityFailure === "after")
      return res.status(503).json({ code: "IDENTITY_UNAVAILABLE_local-identity", retryable: false });
    res.json({ user: user(consumed && !accessRemoved), isImpersonated: false });
  });
  app.get(["/admin-invitation", /^\/sign-up(?:\/.*)?$/, "/sign-in", "/auth/continue"], async (req, res) => {
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/adminInvitationSignupBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const errors: string[] = [];
  const token = "11111111-1111-4111-8111-111111111111." + "s".repeat(43);
  const noAcceptance = async (page: Page) => assert.equal(await page.getByRole("button", {
    name: /Accept invitation|Aceptar invitación|Continue to workspace|Open workspace/,
  }).count(), 0);
  const credentials = async (page: Page) => {
    await page.getByLabel("Email", { exact: true }).fill("synthetic@u-storage.com.mx");
    await page.getByLabel("Password", { exact: true }).fill("Synthetic-fixture-only-123!");
  };
  try {
    for (const scenario of ["signup", "provider-signin-required", "signup-switch", "signin", "signed-in", "context-delayed", "provider-delayed", "delayed", "identity-failed", "refresh-failed", "ambiguous", "concurrent", "lost", "wrong_email", "expired", "revoked"]) {
      const signup = ["signup", "provider-signin-required", "signup-switch"].includes(scenario);
      contextReady = !["lost", "context-delayed"].includes(scenario); verified = !signup && !["signin", "lost"].includes(scenario);
      consumed = false; blocked = ["wrong_email", "expired", "revoked"].includes(scenario) ? scenario : "";
      grants = 0; attempts = 0; registrations = 0; identities = 0; identityFailure = "";
      ambiguous = scenario === "ambiguous";
      providerRequiresSignIn = scenario === "provider-signin-required";
      accessRemoved = false;
      releaseIdentity = undefined;
      preparations = 0; earlyStatusReads = 0;
      releaseContext = undefined;
      if (scenario === "context-delayed") contextGate = new Promise<void>(resolve => { releaseContext = resolve; });
      else contextGate = null;
      if (scenario === "delayed" || scenario === "concurrent") identityGate = new Promise<void>(resolve => { releaseIdentity = resolve; });
      else identityGate = null;
      if (scenario === "identity-failed") identityFailure = "before";
      if (scenario === "refresh-failed") identityFailure = "after";
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      if (verified) await context.addInitScript(() => localStorage.setItem("fixture-session", "synthetic-session"));
      if (scenario === "provider-delayed") await context.addInitScript(() => {
        if (!localStorage.getItem("fixture-loading-initialized")) {
          localStorage.setItem("fixture-loading-initialized", "true");
          localStorage.setItem("fixture-loading", "true");
        }
      });
      const page = await context.newPage();
      page.on("pageerror", error => errors.push(error.message));
      try {
        if (scenario === "lost") {
          await page.goto(base + "/sign-up?invitation=admin");
          await page.getByRole("alert").waitFor();
          assert.equal(new URL(page.url()).pathname, "/admin-invitation");
          assert.equal(await page.getByTestId("provider-registration").count(), 0);
          assert.equal(attempts, 0);
          continue;
        }
        const initialIdentity = scenario === "context-delayed" ? page.waitForResponse(response =>
          response.url().endsWith("/api/impersonate/current")) : null;
        await page.goto(base + "/admin-invitation" + (signup || scenario === "context-delayed" ? "#" + token : ""));
        if (signup) {
          await page.getByRole("button", { name: "Create account", exact: true }).click();
          await page.getByTestId("provider-registration").waitFor();
          assert.equal(await page.locator("#signup-first-name").count(), 0, "no application-only name screen");
          assert.equal(await page.evaluate(() => (window as any).fixtureSignupProps.signInForceRedirectUrl), "/auth/continue?invitation=admin");
          if (scenario === "signup-switch") {
            await page.getByRole("link", { name: "Already have an account · Sign in" }).click();
            await page.getByTestId("provider-signin").waitFor();
            await credentials(page);
            await page.getByRole("button", { name: "Sign in with password" }).click();
          } else {
          await page.getByLabel("First name").fill("Synthetic");
          await page.getByLabel("Last name").fill("Invitee");
          await credentials(page);
          await page.getByRole("button", { name: "Register with password" }).click();
          await page.getByLabel("Verification code").waitFor();
          await page.reload();
          await page.getByLabel("Verification code").fill("wrong");
          await page.getByRole("button", { name: "Verify email" }).click();
          await page.getByRole("alert").getByText("Verify your email").waitFor();
          assert.equal(attempts, 0, "no grant before verified authentication");
          assert.equal(registrations, 1, "verification reload never restarts registration");
          await page.getByLabel("Verification code").fill("123456");
          await page.getByRole("button", { name: "Verify email" }).click();
          if (providerRequiresSignIn) {
            await page.getByTestId("provider-signin").waitFor();
            assert.equal(registrations, 1);
            await credentials(page);
            await page.getByRole("button", { name: "Sign in with password" }).click();
          }
          }
        } else if (scenario === "signin") {
          await page.getByRole("button", { name: "Already have an account · Sign in" }).click();
          await page.getByTestId("provider-signin").waitFor();
          await credentials(page);
          await page.getByRole("button", { name: "Sign in with password" }).click();
        } else if (scenario === "context-delayed") {
          await initialIdentity;
          await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
          assert.equal(attempts, 0);
          assert.equal(earlyStatusReads, 0, "identity remount joins cookie-context establishment before reading status");
          assert.equal(preparations, 1, "context establishment is not duplicated by identity remount");
          releaseContext!(); contextGate = null;
        } else if (scenario === "provider-delayed" || scenario === "delayed" || scenario === "concurrent") {
          await page.getByRole("status").waitFor();
          assert.equal(attempts, 0);
          assert.equal(await page.getByTestId("provider-registration").count(), 0);
          if (scenario === "provider-delayed") await page.evaluate(() => (window as any).fixtureReady());
          else if (scenario === "concurrent") {
            const second = await context.newPage();
            second.on("pageerror", error => errors.push(error.message));
            await second.goto(base + "/admin-invitation");
            await second.getByRole("status").waitFor();
            releaseIdentity!(); identityGate = null;
            await second.getByTestId("destination").waitFor();
            await second.close();
          }
          else { releaseIdentity!(); identityGate = null; }
        } else if (scenario === "identity-failed") {
          await page.getByRole("button", { name: "Retry identity check" }).waitFor();
          assert.equal(attempts, 0);
          identityFailure = "";
          await page.getByRole("button", { name: "Retry identity check" }).click();
        } else if (["wrong_email", "expired", "revoked"].includes(scenario)) {
          await page.getByText(scenario === "wrong_email" ? "This account does not match" : scenario === "expired" ? "Invitation expired" : "Invitation revoked", { exact: true }).waitFor();
          await noAcceptance(page);
          assert.equal(attempts, 0);
          continue;
        }
        if (scenario === "refresh-failed") {
          await page.getByRole("button", { name: /^(Retry|Retry identity check)$/ }).waitFor();
          assert.equal(grants, 1);
          identityFailure = "";
          await page.getByRole("button", { name: /^(Retry|Retry identity check)$/ }).click();
        }
        await page.getByTestId("destination").waitFor();
        assert.equal(new URL(page.url()).pathname, "/admin/dashboard/quotes", scenario);
        await noAcceptance(page);
        assert.equal(grants, 1, scenario);
        assert.equal(registrations, signup && scenario !== "signup-switch" ? 1 : 0);
        assert.equal(await page.evaluate(() => sessionStorage.getItem("launch_return_to")), null);
        const before = attempts;
        // Remount/reload consumed context: current authorization only, no grant replay.
        await page.goto(base + "/admin-invitation");
        await page.getByTestId("destination").waitFor();
        assert.equal(attempts, before);
        assert.equal(grants, 1);
        if (scenario === "signed-in") {
          accessRemoved = true;
          await page.goto(base + "/admin-invitation");
          await page.getByTestId("destination").waitFor();
          assert.equal(new URL(page.url()).pathname, "/dashboard");
          assert.equal(attempts, before, "consumption cannot restore revoked staff access");
        }
      } catch (error) {
        console.error("Synthetic scenario failed", scenario, new URL(page.url()).pathname,
          { grants, attempts, registrations, identities, errors },
          await page.locator("body").innerText().catch(() => "Fixture unavailable"));
        throw error;
      } finally { releaseIdentity?.(); releaseContext?.(); await context.close(); }
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
