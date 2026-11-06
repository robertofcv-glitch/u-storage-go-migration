import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { chromium, type BrowserContext } from "playwright";
import { clerkClient } from "@clerk/express";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { storage } from "./storage";
import { users, userRoles, moverProfiles, aiAgentConfig, ustorageBranches, quotes, inventoryCategories,
  quoteOfferRevisions, quoteCustomerDecisions, partnerVehicles, vehicleAvailabilityWindows, truckTypes, assignmentReservations, adminPermissions,
  authIdentities, freshLaunchState } from "../shared/schema";
import { DEFAULT_AI_MODEL } from "./aiProvider";
import { registerRoutes } from "./routes";

// Only the guarded npm-test runner can import db. All providers below are
// synthetic; Clerk is controlled, app routes/authorization/DB are real.
// This does NOT demonstrate actual Clerk email verification or recovery.
test("signed-in launch journeys on desktop and mobile with controlled providers", { timeout: 180_000 }, async (t) => {
  process.env.SESSION_SECRET = randomBytes(32).toString("hex");
  process.env.REPL_ID = "synthetic-launch-client";
  process.env.ANTHROPIC_API_KEY = "synthetic-not-a-provider-credential";
  process.env.GOOGLE_PLACES_API_KEY = "synthetic-not-a-google-credential";
  process.env.FRESH_LAUNCH_MODE = "true";
  // The SDK caches its client only when a secret is configured. A non-working
  // fixture value stabilizes the mocked client; no real credential is inherited.
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  const localFetch = globalThis.fetch;
  let providerCalls = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.href === "https://replit.com/oidc/.well-known/openid-configuration") {
      return Response.json({
        issuer: "https://replit.com/oidc", authorization_endpoint: "https://example.invalid/authorize",
        token_endpoint: "https://example.invalid/token", jwks_uri: "https://example.invalid/jwks",
        response_types_supported: ["code"], subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
      });
    }
    if (url.href === "https://api.anthropic.com/v1/messages") {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, DEFAULT_AI_MODEL);
      assert.ok(!("temperature" in body), "Sonnet compatible request");
      providerCalls++;
      return Response.json({ model: DEFAULT_AI_MODEL, stop_reason: "end_turn",
        content: [{ type: "text", text: '[{"name":"Synthetic chair","quantity":2,"room":"living","category":"chairs"}]' }] });
    }
    if (url.href === "https://routes.googleapis.com/directions/v2:computeRoutes") {
      return Response.json({ routes: [{ distanceMeters: 6000, duration: "1740s" }] });
    }
    if (url.origin === "https://maps.googleapis.com" && url.pathname === "/maps/api/geocode/json") {
      return Response.json({ status: "ZERO_RESULTS", results: [] });
    }
    if (url.href === "https://places.googleapis.com/v1/places:searchText") return Response.json({ places: [] });
    if (url.href === "https://places.googleapis.com/v1/places:autocomplete") return Response.json({ suggestions: [] });
    return localFetch(input, init);
  };
  const directory = await mkdtemp(path.join(tmpdir(), "launch-media-"));
  const video = path.join(directory, "room.mp4");
  execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-f", "lavfi", "-i",
    "color=red:s=96x64:r=2:d=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", video]);
  const app = express();
  const server = createServer(app);
  app.use(express.json({ limit: "15mb" }));
  app.use(express.urlencoded({ extended: false }));
  const providerSessions = new Map<string,string>();
  app.use((req, _res, next) => {
        const sessionId = `synthetic-quote-session-${width}`;
        const subject = `Fixture email support ${width}`;
    // SDK brand is fixture-only; production is branded by clerkMiddleware.
    (req as any).auth = Object.assign(
      () => ({ tokenType: "session_token", userId: subject || null, sessionId: subject ? sessionId : null }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  app.get("/__fixture/provider-session", (req,res) => {
        const sessionId = `synthetic-quote-session-${width}`;
    res.json({isLoaded:true,isSignedIn:!!sessionId && providerSessions.has(sessionId),sessionId:sessionId || null});
  });
  app.post("/__fixture/sign-out", (req,res) => {
        const sessionId = `synthetic-quote-session-${width}`;
    if (sessionId) providerSessions.delete(sessionId);
    res.clearCookie("fixture_provider").sendStatus(204);
  });
  mock.method(clerkClient.sessions,"getSession",async(sessionId:string) => ({
    status:providerSessions.has(sessionId)?"active":"revoked",userId:providerSessions.get(sessionId),
  }));
  mock.method(clerkClient.users,"getUser",async(subject:string) => ({
    id:subject, passwordEnabled:true,
    primaryEmailAddressId:"primary",emailAddresses:[{id:"primary",emailAddress:`${subject}@example.test`,verification:{status:"verified"}}],
  }));
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let vite: Awaited<ReturnType<typeof import("vite")["createServer"]>> | undefined;
  try {
    const accounts = await db.insert(users).values(["client", "mover", "admin", "client"].map((role, index) => ({
      email: `launch-${index}@example.test`, fullName: `Synthetic ${role} ${index}`,
      userType: role, password: null,
    }))).returning();
    await db.insert(authIdentities).values(accounts.map((a,i)=>({subject:`launch-${i}`,userId:a.id,initialVerifiedEmail:a.email!})));
    await db.insert(freshLaunchState).values({key:"setup-imported",manifestDigest:"synthetic-fixture-only"});
    await db.insert(userRoles).values(accounts.flatMap((account, index) => [
      { userId: account.id, role: account.userType! },
      ...(index === 2 ? [{ userId: account.id, role: "operations" }] : []),
    ]));
    // Ordinary clients start without a company.
    await db.insert(adminPermissions).values({ userId: accounts[2].id, canManageQuotes: true, isSuperAdmin: false });
    const [syntheticPartner] = await db.insert(moverProfiles).values({
      userId: accounts[1].id, companyName: "Synthetic launch mover",
      partnerStatus: "active", onboardingComplete: true,
    }).returning();
    await storage.ensureCompanyOwnerMembership(syntheticPartner.id, accounts[1].id);
    await db.insert(aiAgentConfig).values({ active: true, model: DEFAULT_AI_MODEL,
      greeting: "Synthetic greeting", greetingEs: "Saludo sintético", systemPrompt: "Synthetic inventory assistant" });
    await db.insert(inventoryCategories).values({
      key: "chairs", labelEs: "Sillas", labelEn: "Chairs", avgWeightKg: "8", avgVolumeM3: "0.3",
    });
    await registerRoutes(server, app);
    // Serve real frontend source, not a test replacement for protected pages.
    const { createServer: createVite } = await import("vite");
    const packageInfo = JSON.parse(await readFile("package.json","utf8"));
    const browserDeps = Object.keys(packageInfo.dependencies).filter(name =>
      name.startsWith("@radix-ui/") || ["react","react-dom","wouter","@tanstack/react-query",
        "react-hook-form","zod","sonner","date-fns","react-day-picker","lucide-react",
        "i18next","react-i18next","i18next-browser-languagedetector","recharts"].includes(name));
    vite = await createVite({ cacheDir:path.join(directory,"vite-cache"),
      optimizeDeps:{include:[...browserDeps,"@hookform/resolvers/zod","date-fns/locale","react/jsx-runtime","react-dom/client"]},
      resolve:{alias:[{find:/^@clerk\/react$/,replacement:path.resolve("server/testSupport/clerkBrowserFixture.tsx")}]},
      server: { middlewareMode: true, hmr: false }, appType: "spa" });
    app.use(vite.middlewares);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const baseURL = `http://127.0.0.1:${address.port}`;
    console.log(`Isolated launch preview port: ${address.port}`);
    browser = await chromium.launch({
      executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
      headless: true, args: ["--no-sandbox"],
    });
    const contexts: BrowserContext[] = [];
    const browserErrors: string[] = [];
    async function login(index: number, width: number) {
      const context = await browser!.newContext({ baseURL, viewport: { width, height: 900 } });
      contexts.push(context);
      // Block browser analytics, fonts and external widgets: no live calls.
      await context.route("**/*", route => new URL(route.request().url()).origin === baseURL
        ? route.continue() : route.abort());
      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      page.on("pageerror", error => browserErrors.push(error.message));
      const providerSessionId = randomBytes(32).toString("hex");
      providerSessions.set(providerSessionId,`launch-${index}`);
      await context.addCookies([{name:"fixture_provider",value:providerSessionId,url:baseURL,httpOnly:true,sameSite:"Lax"}]);
      await page.goto("/dashboard/quotes");
      const verified = await context.request.get("/api/auth/user");
      assert.equal(verified.status(), 200, await verified.text());
      return { context, page };
    }
    const branch = (await db.select().from(ustorageBranches))[0];

        const context = await browser!.newContext({ baseURL, viewport: { width, height: 900 } });
        const { context, page } = await login(0, width);
        await page.goto("/dashboard/new-quote");
        await page.getByTestId("input-quote-from-address").fill("Synthetic origin address");
        await page.getByTestId("input-quote-to-address").fill("Synthetic destination address");
        await page.getByTestId("button-move-availability-calendar").click();
        await page.locator(".move-booking-calendar nav button").last().click();
        await page.locator(".move-booking-calendar td button:not(:disabled)").nth(10).click();
        await page.getByRole("button", { name: /^Usar solo el \d+ de / }).click();
        await page.getByTestId("button-next").click();
        await page.locator('input[type=file]').first().waitFor({ state: "attached" });
      const image = await sharp({ create: { width: 80, height: 80, channels: 3, background: "#987654" } }).png().toBuffer();

        const uploaded = page.waitForResponse(r => r.url().endsWith("/api/clara/inventory-upload"));
        const uploadDone = page.waitForResponse(r => r.url().endsWith("/api/clara/inventory-upload"));
        await page.locator('input[type=file]').first().setInputFiles({ name: "room.png", mimeType: "image/png", buffer: image });
        assert.equal((await uploadDone).status(), 200);
        await page.getByText(/Found 2 items|Encontré 2 artículos/).waitFor();
        for (const file of [
          { name: "inventory.txt", mimeType: "text/plain", buffer: Buffer.from("2 Synthetic chairs") },
          { name: "room.mp4", mimeType: "video/mp4", buffer: await readFile(video) },
        ]) {
          const [uploaded] = await Promise.all([
            page.waitForResponse(r => r.url().endsWith("/api/clara/inventory-upload")),
            page.locator('input[type=file]').first().setInputFiles(file),
          ]);
          assert.equal(uploaded.status(), 200);
          await page.getByText(/Found 2 items|Encontré 2 artículos/).last().waitFor();
        }
        assert.match(await page.locator("body").innerText(), /audio.*disponible|Audio is unavailable/i);
        // Inject one controlled failed routing response, then let the real route
        // execute against the controlled Google transport on retry.
        await page.route("**/api/quotes/calculate-estimate", route =>
          route.fulfill({ status: 503, contentType: "application/json",
            body: JSON.stringify({ code: "PROVIDER_UNAVAILABLE", message: "Synthetic routing outage" }) }), { times: 1 });
        await page.getByTestId("button-next").click();
        await page.getByTestId("driving-route-error").waitFor();
        await page.getByTestId("button-next").click();
        await page.getByTestId("textarea-client-notes").fill("Synthetic wizard notes");
        await page.getByTestId("button-next").click();
        await page.getByTestId("driving-route-summary").waitFor();
        const quoteId = await page.evaluate(() => {
          const session = sessionStorage.getItem("ruku_quote_session_id");
          return sessionStorage.getItem(`ruku_partial_quote_${session}`);
        });
        assert.ok(quoteId);
        const submitted = page.waitForResponse(r => r.url().endsWith(`/api/quotes/${quoteId}/link-user`));
        await page.getByTestId("button-submit-quote").click();
        assert.equal((await submitted).status(), 200);
        await page.waitForURL("**/dashboard/quotes");
        const persisted = await storage.getQuote(quoteId);
        assert.equal(persisted?.isPartial, false);
        assert.equal(persisted?.clientNotes, "Synthetic wizard notes");
        assert.equal((await storage.getInventoryByQuote(quoteId))[0].quantity, 2);
        assert.equal((await storage.getInventoryByQuote(quoteId)).reduce((sum, item) => sum + item.quantity, 0), 6);
        assert.equal((await context.request.post("/api/quotes/partial", { data: {
          id: quoteId, inventoryItems: [{ name: "Tampered", quantity: 50 }],
        } })).status(), 400, "submitted draft cannot be reopened without session proof");
      });
      await t.test(`${width}px customer create, edit, reload, PDF and access denials`, async () => {
        const { context, page } = await login(0, width);
        const other = await login(3, width);
        const sessionId = `synthetic-quote-session-${width}`;
        const result = await context.request.post("/api/quotes/partial", { data: {
          quoteSessionId: sessionId, fromAddress: "Synthetic origin",
          toAddress: branch.address, toBranchId: branch.id, homeSize: "medium",
          moveDate: "2035-02-01", inventoryItems: [
            { name: "Synthetic chair", quantity: 2, room: "living", category: "chairs" },
          ],
        } });
        assert.equal(result.status(), 200, await result.text());
        const { quote } = await result.json();
        assert.equal(quote.userId, accounts[0].id);
        assert.equal(quote.storageMoveType, "into_storage");
        // The wizard creates the details first, then saves inventory to its draft.
        const inventorySaved = await context.request.post("/api/quotes/partial", { data: {
          id: quote.id, quoteSessionId: sessionId,
          fromAddress: quote.fromAddress, toAddress: quote.toAddress, homeSize: "medium",
          inventoryItems: [{ name: "Synthetic chair", quantity: 2, room: "living", category: "chairs" }],
        } });
        assert.equal(inventorySaved.status(), 200, await inventorySaved.text());
        assert.equal((await other.context.request.get(`/api/quotes/${quote.id}`)).status(), 403);
        assert.equal((await other.context.request.get(`/api/quotes/${quote.id}/pdf/generate`)).status(), 403);
        for (const data of [
          { workflowStatus: "closed_won" }, { priceClientResponse: "accepted" },
          { priceProposalAmount: "1.00" }, { collectionStatus: "verified" }, { workflowMode: "legacy" },
        ]) assert.equal((await context.request.patch(`/api/quotes/${quote.id}`, { data })).status(), 403);
        const edit = await context.request.patch(`/api/quotes/${quote.id}`, {
          data: { fromBranchId: branch.id, toBranchId: null, toAddress: "Synthetic destination" },
        });
        assert.equal(edit.status(), 200);
        assert.equal((await edit.json()).quote.storageMoveType, "out_of_storage");
        await page.goto(`/dashboard/quotes/${quote.id}`);
        await page.getByTestId("toggle-inventory-collapse").click();
        const item = (await storage.getInventoryByQuote(quote.id))[0];
        await page.getByTestId(`trigger-category-${item.category}`).click();
        assert.equal(item.quantity, 2);
        const quantitySaved = page.waitForResponse(r => r.url().endsWith(`/api/inventory/${item.id}`) && r.request().method() === "PATCH");
        await page.getByTestId(`button-increase-quantity-${item.id}`).click();
        assert.equal((await quantitySaved).status(), 200);
        await page.reload();
        await page.getByTestId("toggle-inventory-collapse").waitFor();
        assert.equal((await storage.getInventoryByQuote(quote.id))[0].quantity, 3);
        for (const language of ["es", "en"]) {
          const pdf = await context.request.get(`/api/quotes/${quote.id}/pdf/generate?language=${language}`);
          assert.equal(pdf.status(), 200, await pdf.text());
          assert.equal(pdf.headers()["content-type"], "application/pdf");
          assert.equal((await pdf.body()).subarray(0, 5).toString(), "%PDF-");
        }
        const saved = await context.request.post(`/api/quotes/${quote.id}/pdf`, { data: { language: "es" } });
        assert.equal(saved.status(), 200, await saved.text());
        const pdfDocument = (await storage.getQuoteDocuments(quote.id))[0];
        const download = await context.request.get(`/api/quotes/${quote.id}/pdf/${pdfDocument.id}/download`);
        assert.equal(download.status(), 200);
        assert.match(download.headers()["content-disposition"], /attachment/);
        assert.deepEqual(await download.body(), Buffer.from(pdfDocument.pdfData!, "base64"));
        assert.equal((await other.context.request.get(`/api/quotes/${quote.id}/pdf/${pdfDocument.id}/download`)).status(), 403);
        for (const stage of [
          "sent", "awaiting_decision", "accepted_pending_booking_payment", "closed_won", "closed_lost", "expired", "cancelled",
          "price_awaiting_client", "dispatch_planning", "assignment_pending_partner", "solicited", "bidding",
          "bidding_open", "bidding_closed", "selection", "confirmed", "scheduled", "in_progress", "completed",
        ]) {
          await db.update(quotes).set({ workflowStatus: stage }).where(eq(quotes.id, quote.id));
          assert.equal((await context.request.patch(`/api/inventory/${item.id}`, { data: { quantity: 9 } })).status(), 403, stage);
          assert.equal((await context.request.delete(`/api/inventory/${item.id}`)).status(), 403, stage);
          assert.equal((await context.request.post("/api/inventory", { data: {
            quoteId: quote.id, itemName: "Forbidden chair", quantity: 1,
          } })).status(), 403, stage);
          const unchanged = await storage.getInventoryByQuote(quote.id);
          assert.equal(unchanged.length, 1, `${stage}: rejected writes preserve inventory`);
          assert.equal(unchanged[0].quantity, 3, `${stage}: rejected writes preserve quantities`);
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.goto("/admin/dashboard/quotes");
        await page.waitForURL("**/dashboard");
        await page.goto("/mover/dashboard/jobs");
        await page.waitForURL("**/dashboard");
      });
      await t.test(`${width}px mover and restricted admin protected paths`, async () => {
        const mover = await login(1, width);
        await mover.page.goto("/mover/dashboard/jobs");
        await mover.page.getByRole("heading", { level: 1 }).waitFor();
        assert.match(mover.page.url(), /mover\/dashboard\/jobs/);
        assert.equal((await mover.context.request.get("/api/admin/quotes")).status(), 403);
        await mover.page.goto("/admin/dashboard/database");
        await mover.page.waitForURL("**/mover/dashboard");
        const admin = await login(2, width);
        await admin.page.goto("/admin/dashboard/quotes");
        await admin.page.getByRole("heading", { level: 1 }).waitFor();
        assert.equal((await admin.context.request.get("/api/admin/quotes")).status(), 200);
        for (const module of ["database", "payments", "roles"]) {
          await admin.page.goto(`/admin/dashboard/${module}`);
          await admin.page.getByRole("alert").filter({ hasText: "Access denied" }).waitFor();
        }
        for (const endpoint of ["db/tables", "stripe/profiles", "platform-roles"]) {
          const status = (await admin.context.request.get(`/api/admin/${endpoint}`)).status();
          assert.equal(status, endpoint.startsWith("stripe") ? 503 : 403);
        }
        assert.equal(await admin.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      });
      await t.test(`${width}px paused email inbox: real admin UI, private notes and persisted handoff`, async () => {
        const priorStoreMode = process.env.SUPPORT_INBOX_STORE_MODE;
        process.env.SUPPORT_INBOX_STORE_MODE = "replit-development";
        try {
        // Synthetic records only; no Gmail authorization, intake or real sends.
        await pool.query(`INSERT INTO support_mailboxes(id,address,sender_name,connection_id,environment,cutoff,approved_by,approval_digest)
          VALUES('email:development','hola-go@u-storagelogistics.com','U-Storage Go','fixture-mailbox','development',now(),'fixture','fixture')
          ON CONFLICT DO NOTHING`);
        await pool.query(`INSERT INTO support_mailboxes(id,address,sender_name,connection_id,environment,cutoff,approved_by,approval_digest)
          SELECT 'email:shared',address,sender_name,'canonical-content-only','shared',cutoff,approved_by,approval_digest
          FROM support_mailboxes WHERE id='email:development' ON CONFLICT DO NOTHING`);
        const subject = `Fixture email support ${width}`;
        const { rows: [ticket] } = await pool.query(`INSERT INTO support_tickets(mailbox_id,provider_thread_id,subject,participants)
          VALUES('email:shared',$1,$2,'["customer@example.test"]') RETURNING *`, [`fixture-thread-${width}`, subject]);
        await pool.query(`INSERT INTO support_email_messages(mailbox_id,generation,ticket_id,provider_id,rfc_message_id,origin,
          direction,from_address,to_addresses,subject,body,state) VALUES('email:shared',1,$1,$2,$3,'customer',
          'inbound','customer@example.test','["hola-go@u-storagelogistics.com"]',$4,'Fixture customer reply','received')`,
          [ticket.id, `fixture-message-${width}`, `<fixture-${width}@example.test>`, subject]);
        await pool.query(`INSERT INTO support_email_messages(mailbox_id,generation,ticket_id,provider_id,rfc_message_id,origin,
          direction,from_address,to_addresses,subject,body,state,source_environment,dispatch_environment)
          VALUES('email:shared',1,$1,$2,$3,'system','outbound','hola-go@u-storagelogistics.com','["customer@example.test"]',
            $4,'Fixture development update','accepted','development','development')`,
          [ticket.id, `fixture-development-${width}`, `<fixture-development-${width}@example.test>`, subject]);
        await pool.query("DELETE FROM support_mailboxes WHERE id='email:development'");
        const admin = await login(2, width);
        await admin.page.goto("/admin/dashboard/communications");
        await admin.page.getByRole("heading", { name: /Support inbox|Bandeja de soporte/ }).waitFor();
        await admin.page.getByText("U-Storage Go · hola-go@u-storagelogistics.com", { exact: true }).waitFor();
        await admin.page.getByText(/Development only · email inactive|Solo desarrollo · correo inactivo/, { exact: true }).waitFor();
        await admin.page.getByRole("button").filter({ hasText: subject }).click();
        await admin.page.getByText("Fixture customer reply", { exact: true }).waitFor();
        await admin.page.getByRole("button", { name: /Take over|Tomar control/, exact: true }).click();
        await admin.page.getByRole("button", { name: /Human takeover|Control humano/, exact: true }).waitFor();
        const note = `Private fixture note ${width}`;
        await admin.page.getByPlaceholder(/Add context for staff only|Añade contexto solo para el equipo/).fill(note);
        const noteSaved = admin.page.waitForResponse(response =>
          response.request().method() === "POST" && response.url().endsWith(`/tickets/${ticket.id}/notes`));
        await admin.page.getByRole("button", { name: /Add note|Añadir nota/, exact: true }).click();
        assert.equal((await noteSaved).status(), 201);
        await admin.page.getByText(note, { exact: true }).waitFor();
        const detail = await admin.context.request.get(`/api/admin/email-inbox/tickets/${ticket.id}`);
        assert.equal(detail.status(), 200);
        const data = await detail.json();
        assert.equal(data.ticket.humanTakeover, true);
        assert.equal(data.notes[0].body, note);
        assert.equal(data.messages.length, 2);
        const classified = admin.page.waitForResponse(response =>
          response.request().method() === "PATCH" && response.url().endsWith(`/tickets/${ticket.id}`));
        await admin.page.getByRole("button", { name: /Classify as production|Clasificar como producción/, exact: true }).click();
        assert.equal((await classified).status(), 200);
        const classifiedDetail = await (await admin.context.request.get(`/api/admin/email-inbox/tickets/${ticket.id}`)).json();
        assert.equal(classifiedDetail.messages.find((m: any) => m.direction === "inbound").environment, "production");
        assert.equal(classifiedDetail.messages.find((m: any) => m.direction === "outbound").environment, "development");
        for (const environment of ["development", "production"]) {
          const list = await (await admin.context.request.get(`/api/admin/email-inbox/tickets?environment=${environment}`)).json();
          assert.ok(list.tickets.some((t: any) => t.id === ticket.id), "mixed thread is discoverable from either environment filter");
        }
        if (width < 1024) await admin.page.getByRole("button", { name: /Back to list|Volver a la lista/, exact: true }).click();
        const [filtered] = await Promise.all([
          admin.page.waitForResponse(response =>
            response.url().includes("/api/admin/email-inbox/tickets?") && response.url().includes("environment=production")),
          admin.page.getByRole("button", { name: /^(Production|Producción)$/ }).click(),
        ]);
        assert.equal(filtered.status(), 200);
        await admin.page.getByRole("button").filter({ hasText: subject }).click();
        await admin.page.getByText("Fixture customer reply", { exact: true }).waitFor();
        await admin.page.getByText("Fixture development update", { exact: true }).waitFor();
        assert.equal(await admin.page.getByRole("button", { name: /Send reply|Enviar respuesta/, exact: true }).isDisabled(), true);
        assert.equal(await admin.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await mkdir("generated-artifacts", { recursive: true });
        await admin.page.screenshot({ path: `generated-artifacts/email-inbox-${width}.jpg`, type: "jpeg", quality: 70 });
      const customer = contexts[0];
        assert.equal((await customer.context.request.get(`/api/admin/email-inbox/tickets/${ticket.id}`)).status(), 403);
        } finally {
          if (priorStoreMode === undefined) delete process.env.SUPPORT_INBOX_STORE_MODE;
          else process.env.SUPPORT_INBOX_STORE_MODE = priorStoreMode;
        }
      });
      await t.test(`${width}px customer acceptance, admin dispatch, mover acceptance and booking gate`, async () => {
      const customer = contexts[0];
        const admin = await login(2, width);
        const mover = await login(1, width);
        // Synthetic already-delivered offer fixture: no live offer delivery.
        const [quote] = await db.insert(quotes).values({
          userId: accounts[0].id, fromAddress: "Synthetic dispatch origin", toAddress: "Synthetic dispatch destination",
          homeSize: "medium", workflowMode: "dispatch", workflowStatus: "awaiting_decision",
          serviceMode: "general_point_to_point", priceProposalAmount: "2500.00",
          priceProposalCurrency: "MXN", priceProposalVersion: 1, isPartial: false,
          commercialStage: "sent",
        }).returning();
        const [deliveredOffer] = await db.insert(quoteOfferRevisions).values({
          quoteId: quote.id, version: 1, amount: "2500.00", currency: "MXN",
          sentBy: accounts[2].id, paymentTerms: "Synthetic full payment verification",
        }).returning();
        await db.insert(quoteCustomerDecisions).values({ quoteId: quote.id, offerRevisionId: deliveredOffer.id,
          decision: "offer_sent", actorId: accounts[2].id });
        assert.equal((await customer.context.request.post(`/api/client/dispatch/quotes/${quote.id}/price-response`, {
          data: { response: "accepted", proposalVersion: 0 },
        })).status(), 409, "stale proposal cannot be accepted");
        await customer.page.goto(`/dashboard/quotes/${quote.id}`);
        const decision = customer.page.waitForResponse(r => r.url().endsWith("/price-response"));
        await customer.page.getByRole("button", { name: "Aceptar precio", exact: true }).click();
        assert.equal((await decision).status(), 200);
        assert.equal((await storage.getQuote(quote.id))?.workflowStatus, "sent");
        assert.equal((await customer.context.request.post(`/api/client/dispatch/quotes/${quote.id}/price-response`, {
          data: { response: "accepted", proposalVersion: 1 },
        })).status(), 409, "duplicate decision is rejected");
        const partner = (await db.select().from(moverProfiles).where(eq(moverProfiles.userId, accounts[1].id)))[0];
        const truck = (await db.select().from(truckTypes))[0];
        const [vehicle] = await db.insert(partnerVehicles).values({
          moverProfileId: partner.id, name: `Synthetic van ${width}`, truckTypeId: truck.id,
        }).returning();
        const startsAt = `2035-02-${width === 1280 ? "02" : "03"}T08:00:00Z`;
        const endsAt = `2035-02-${width === 1280 ? "02" : "03"}T13:00:00Z`;
        await db.insert(vehicleAvailabilityWindows).values({
          vehicleId: vehicle.id, startsAt: new Date(startsAt), endsAt: new Date(endsAt),
        });
        const assignmentResponse = await admin.context.request.post(`/api/admin/dispatch/quotes/${quote.id}/assignments`, {
          data: { moverProfileId: partner.id, vehicleIds: [vehicle.id], startsAt, endsAt },
        });
        assert.equal(assignmentResponse.status(), 201, await assignmentResponse.text());
        const assignment = await assignmentResponse.json();
        await mover.page.goto("/mover/dashboard/jobs");
        const [accepted] = await Promise.all([
          mover.page.waitForResponse(r => r.url().endsWith(`/assignments/${assignment.id}/respond`)),
          mover.page.getByTestId(`button-accept-assignment-${assignment.id}`).click(),
        ]);
        assert.equal(accepted.status(), 200);
        await mover.page.reload();
        await mover.page.getByTestId(`card-assignment-${assignment.id}`).getByText("Aceptada", { exact: true }).waitFor();
        assert.equal((await storage.getQuote(quote.id))?.workflowStatus, "sent");
        const [hold] = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, assignment.id));
        assert.equal(hold.status, "tentative");
        const handoff = await admin.context.request.post(`/api/admin/services/handoff/${quote.id}`);
        assert.equal(handoff.status(), 409, "pending booking must not be handed off");
        const bookings = await admin.context.request.get(`/api/admin/services?quoteId=${quote.id}`);
        assert.equal(bookings.status(), 200);
        const service = (await bookings.json()).services[0];
        assert.ok(service?.id, "acceptance must have created its booking container");
        const waived = await admin.context.request.post(`/api/admin/services/${service.id}/collection/waive`, {
          data: { notes: "Synthetic launch verification only; no payment provider contacted" },
        });
        assert.equal(waived.status(), 200, await waived.text());
        assert.equal((await storage.getQuote(quote.id))?.workflowStatus, "sent", "waived balances never confirm a sale");
        const receipt = await admin.context.request.post(`/api/admin/services/${service.id}/collections/bank-transfer`, {
          data: { amount: "2500.00", currency: "MXN", reference: "synthetic-receipt" },
        });
        assert.equal(receipt.status(), 200, await receipt.text());
        assert.equal((await storage.getQuote(quote.id))?.workflowStatus, "sent", "receipts alone never confirm");
        const verified = await admin.context.request.post(`/api/admin/services/${service.id}/collection/verify`, {
          data: { notes: "Synthetic verified full payment; no provider contacted" },
        });
        assert.equal(verified.status(), 200, await verified.text());
        assert.equal((await storage.getQuote(quote.id))?.workflowStatus, "closed_won");
        for (const data of [{ amount: "1.00", currency: "MXN" }, { amount: "2500.00", currency: "USD" }]) {
          const rewrite = await admin.context.request.post(`/api/admin/services/${service.id}/collections/bank-transfer`, { data });
          assert.equal(rewrite.status(), 409, "post-confirmation receipt cannot rewrite verified payment evidence");
        }
        const reversal = await admin.context.request.post(`/api/admin/services/${service.id}/collection/refund`, {
          data: { notes: "Synthetic direct reversal is not an approved finance workflow" },
        });
        assert.equal(reversal.status(), 409);
        assert.equal((await storage.getQuote(quote.id))?.commercialStage, "confirmed");
        await admin.page.goto(`/admin/dashboard/services/${service.id}`);
        await admin.page.getByRole("status").filter({ hasText: "El pago confirmado es inmutable" }).waitFor();
        assert.equal(await admin.page.getByRole("button", { name: "Registrar importe recibido (no confirma)", exact: true }).isDisabled(), true);
        const [confirmed] = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, assignment.id));
        assert.equal(confirmed.status, "confirmed");
        const completedHandoff = await admin.context.request.post(`/api/admin/services/handoff/${quote.id}`);
        assert.equal(completedHandoff.status(), 201);
        assert.equal((await completedHandoff.json()).id, service.id, "handoff reuses the accepted booking");
        await customer.page.reload();
        await customer.page.getByText("Servicio confirmado", { exact: true }).waitFor();
        assert.equal(await customer.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await mkdir("generated-artifacts/launch-verification", { recursive: true });
        await customer.page.screenshot({ path: `generated-artifacts/launch-verification/customer-confirmed-${width}.png`, fullPage: true });
      });
    }
    await t.test("real image, document, CSV and video upload routes; audio unavailable; failed file recovery", async () => {
      const customer = contexts[0];
      const image = await sharp({ create: { width: 80, height: 80, channels: 3, background: "#987654" } }).png().toBuffer();

        const uploaded = page.waitForResponse(r => r.url().endsWith("/api/clara/inventory-upload"));
      for (const [name, mimeType, buffer] of [
        ["room.png", "image/png", image],
        ["inventory.txt", "text/plain", Buffer.from("2 Synthetic chairs")],
        ["room.mp4", "video/mp4", await readFile(video)],
        ["inventory.csv", "text/csv", Buffer.from("name,quantity,room,category\nSynthetic chair,2,living,chairs")],
      ] as const) {
        const response = await customer.request.post("/api/clara/inventory-upload", {
          multipart: { language: "en", file: { name, mimeType, buffer } },
        });
        assert.equal(response.status(), 200, await response.text());
        assert.ok((await response.json()).items.length > 0);
      }
      const config = await customer.request.get("/api/clara/config");
      assert.equal((await config.json()).audioAvailable, false);
      const audio = await customer.request.post("/api/clara/inventory-upload", {
        multipart: { file: { name: "voice.wav", mimeType: "audio/wav", buffer: Buffer.from("synthetic") } },
      });
      assert.equal(audio.status(), 503);
      assert.equal((await audio.json()).code, "TRANSCRIPTION_NOT_CONFIGURED");
      const before = providerCalls;
      const broken = await customer.request.post("/api/clara/inventory-upload", {
        multipart: { file: { name: "broken.png", mimeType: "image/png", buffer: Buffer.from("broken") } },
      });
      assert.equal(broken.status(), 400);
      assert.equal((await broken.json()).code, "INVALID_IMAGE");
      assert.equal(providerCalls, before, "invalid media must not reach provider");
      assert.ok(providerCalls >= 3, "controlled multimodal provider exercised");
      const features = await customer.request.get("/api/features");
      const readiness = await features.json();
      assert.equal(readiness.outboundPaused, true);
      for (const feature of ["payments", "email", "whatsapp", "crm"]) {
        assert.equal(readiness.features[feature].available, false);
        assert.equal(readiness.features[feature].state, "turned_off");
      }
      assert.equal((await customer.request.post("/api/auth/email-logout")).status(),410);
      await customer.request.post("/__fixture/sign-out");
      assert.equal((await customer.request.get("/api/auth/user")).status(), 401);
    });
    assert.deepEqual(browserErrors, [], "no uncaught browser exceptions in signed-in journeys");
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await vite?.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
    globalThis.fetch = localFetch;
    await rm(directory, { recursive: true, force: true });
  }
});

        const page = await context.newPage();

        const draft = await page.evaluate(() => {
          const session = sessionStorage.getItem("ruku_quote_session_id")!;
          return { session, id: sessionStorage.getItem(`ruku_partial_quote_${session}`)! };
        });

        const recovered = await page.evaluate(session => JSON.parse(sessionStorage.getItem(`ruku_quote_draft_${session}`) || "{}"), draft.session);
