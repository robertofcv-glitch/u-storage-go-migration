import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";
import tailwindcss from "@tailwindcss/vite";

test("scoped email inbox carries context through reads and retires thread drafts on context changes", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "email-inbox-browser-"));
  const app = express();
  const server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const source = path.resolve("client/src/components/admin/email-inbox");
  const vite = await createVite({
    configFile: false,
    root: process.cwd(),
    cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), tailwindcss()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: [
      { find: "@/hooks/useAuth", replacement: path.join(source, "EmailInbox.browser.auth.ts") },
      { find: "react-i18next", replacement: path.join(source, "EmailInbox.browser.i18n.ts") },
      { find: "@shared", replacement: path.resolve("shared") },
      { find: "@", replacement: path.resolve("client/src") },
    ] },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } },
    appType: "custom",
  });
  app.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api/") || !req.headers.accept?.includes("text/html")) return next();
    void vite.transformIndexHtml(req.path,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.join(source, "EmailInbox.browser.fixture.tsx")}"></script></body></html>`)
      .then(html => res.type("html").send(html))
      .catch(next);
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const requests: URL[] = [];
  const sent: Record<string, unknown>[] = [];
  const notes: { id: string; body: string; actorId: string; createdAt: string }[] = [];
  const newEmails: Array<{ payload: any; intent: string | undefined }> = [];
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/admin/email-inbox/**", async route => {
      const url = new URL(route.request().url());
      requests.push(url);
      const pathName = url.pathname;
      if (pathName.endsWith("/tickets") && route.request().method() === "POST") {
        newEmails.push({ payload: route.request().postDataJSON(), intent: route.request().headers()["idempotency-key"] });
        return newEmails.length === 1
          ? route.fulfill({ status: 503, json: { message: "Synthetic provider interruption" } })
          : route.fulfill({ status: 201, json: { id: "human-new", state: "accepted", ticketId: "thread-a" } });
      }
      if (pathName.endsWith("/notes") && route.request().method() === "POST") {
        const payload = route.request().postDataJSON();
        const note = { id: "note-a", body: payload.body, actorId: "staff-a", createdAt: "2025-02-01T12:30:00.000Z" };
        notes.push(note);
        return route.fulfill({ status: 201, json: note });
      }
      if (pathName.endsWith("/reply") && route.request().method() === "POST") {
        sent.push(route.request().postDataJSON());
        return route.fulfill({ json: { id: "human-a", state: "accepted", ticketId: "thread-a" } });
      }
      if (pathName.endsWith("/link-candidates")) return route.fulfill({ json: { candidates: [{ id: "11111111-1111-4111-8111-111111111112", name: "María López", email: "cliente@example.test" }] } });
      if (pathName.endsWith("/status")) return route.fulfill({ json: {
        approvedAddress: "staff@example.test", senderName: "Ruku Move", from: "staff@example.test", replyTo: "staff@example.test",
        configured: true, connectionId: "fixture", environment: "development", shared: false, storeReady: true,
        readReady: true, sendReady: true, identityVerified: true, readEnabled: true, sendEnabled: true,
        cutoff: null, labelId: null, lastSyncedAt: null, syncError: null, retryAt: null, generation: 1,
        transactionalPolicy: "allow", controlledRecipient: "qa@example.test", roundTripVerified: false,
        generalReleaseApproved: false, reason: "ready", ownerCanConfigure: false,
      } });
      if (pathName.endsWith("/staff")) return route.fulfill({ json: { staff: [] } });
      if (pathName.endsWith("/customer-recipients")) return route.fulfill({ json: { to: ["qa@example.test"], customerId: "customer-a" } });
      if (pathName.endsWith("/recipients")) return route.fulfill({ json: {
        parentId: "11111111-1111-4111-8111-111111111111", to: ["qa@example.test"], cc: [],
        subject: "Seguimiento de mudanza", from: "staff@example.test", replyTo: "staff@example.test",
      } });
      if (pathName.includes("/attachments/")) return route.fulfill({ status: 200, contentType: "application/pdf", body: "fixture-pdf" });
      if (pathName.endsWith("/tickets/thread-a")) return route.fulfill({ json: {
        ticket: { id: "thread-a", channel: "email", subject: "Seguimiento de mudanza", participants: ["cliente@example.test"],
          status: "open", assignedTo: null, humanTakeover: false, updatedAt: "2025-02-01T12:00:00.000Z",
          quoteId: null, contactId: null, environments: [], linkEnvironment: null },
        messages: [{ id: "system-a", ticketId: "thread-a", origin: "system", direction: "outbound",
          from: "staff@example.test", senderName: "U-Storage Go", to: ["cliente@example.test"], cc: [],
          subject: "Seguimiento de mudanza", body: "Recibimos tu solicitud.", createdAt: "2025-02-01T11:00:00.000Z",
          state: "accepted", actorId: null, environment: "production", attachments: [] },
          { id: "message-a", ticketId: "thread-a", origin: "customer", direction: "inbound",
          from: "cliente@example.test", senderName: "Cliente", to: ["staff@example.test"], cc: [],
          subject: "Seguimiento de mudanza", body: "¿Podemos confirmar el horario?", createdAt: "2025-02-01T12:00:00.000Z",
          state: "received", actorId: null, environment: "production",
          attachments: [{ id: "attachment-a", filename: "recibo.pdf", mimeType: "application/pdf", size: 10, downloadable: true }] },
          ...(sent.length ? [{ id: "human-a", ticketId: "thread-a", origin: "human", direction: "outbound",
            from: "staff@example.test", senderName: "Personal", to: ["qa@example.test"], cc: [],
            subject: "Seguimiento de mudanza", body: sent[0].body, createdAt: "2025-02-01T13:00:00.000Z",
            state: "accepted", actorId: "staff-a", environment: "production", attachments: [] }] : [])],
        notes,
        customer: { id: "customer-a", name: "María López", email: "cliente@example.test" },
        quote: null,
        capabilities: { reply: true, privateNotes: true, assignment: true, status: true, attachments: true },
      } });
      if (pathName.endsWith("/tickets") && route.request().method() === "GET") return route.fulfill({ json: {
        tickets: [{ id: "thread-a", channel: "email", subject: "Seguimiento de mudanza", participants: ["cliente@example.test"],
          status: "open", assignedTo: null, humanTakeover: false, updatedAt: "2025-02-01T12:00:00.000Z",
          quoteId: null, contactId: null, environments: [], linkEnvironment: null }],
        hasMore: false,
      } });
      if (route.request().method() !== "GET") return route.fulfill({ json: {} });
      return route.fulfill({ json: {} });
    });

    await page.goto(`http://127.0.0.1:${address.port}/`);
    await page.getByRole("button", { name: /Seguimiento de mudanza/ }).waitFor();
    assert.ok(requests.some(url => url.pathname.endsWith("/tickets") && url.searchParams.get("customerId") === "customer-a"));
    await page.getByRole("button", { name: /Seguimiento de mudanza/ }).click();
    await page.getByText("María López").waitFor();
    await page.getByText("Redacta deliberadamente en español y revisa el texto antes de enviarlo. El texto del cliente no se traduce automáticamente.").waitFor();
    await page.getByText("Recibimos tu solicitud.", { exact: true }).waitFor();
    await page.getByText("Aceptado por Gmail", { exact: true }).waitFor();
    await page.getByText("Recibido", { exact: true }).waitFor();
    assert.ok(requests.some(url => url.pathname.endsWith("/tickets/thread-a") && url.searchParams.get("customerId") === "customer-a"));
    assert.ok(requests.some(url => url.pathname.endsWith("/recipients") && url.searchParams.get("customerId") === "customer-a"));
    await page.getByRole("button", { name: "recibo.pdf" }).click();
    assert.ok(requests.some(url => url.pathname.endsWith("/attachments/attachment-a") && url.searchParams.get("customerId") === "customer-a"));
    await page.locator("textarea[placeholder='Añade contexto solo para el equipo']").fill("Nota interna");
    await page.getByRole("button", { name: "Añadir nota" }).click();
    await page.getByText("Nota privada guardada").waitFor();
    await page.getByText("Nota interna", { exact: true }).waitFor();
    assert.ok(requests.some(url => url.pathname.endsWith("/notes") && url.searchParams.get("customerId") === "customer-a"));

    const draft = page.locator("textarea[placeholder^='Escribe una respuesta']");
    await draft.fill("Con gusto revisamos el horario.");
    await page.getByRole("button", { name: "Enviar respuesta", exact: true }).click();
    await page.getByText("Mensaje aceptado para procesamiento").waitFor();
    await page.getByText("Con gusto revisamos el horario.", { exact: true }).waitFor();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].body, "Con gusto revisamos el horario.");
    assert.equal(JSON.stringify(sent).includes("Nota interna"), false);
    await page.getByRole("button", { name: "Vincular cliente", exact: true }).click();
    await page.getByRole("textbox", { name: "Vincular cliente", exact: true }).fill("María");
    await page.getByRole("button", { name: /María López.*cliente@example.test.*ID:/ }).waitFor();
    assert.ok(requests.some(url => url.pathname.endsWith("/link-candidates") && url.searchParams.get("customerId") === "customer-a"));
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Nuevo correo", exact: true }).click();
    const compose = page.getByRole("dialog");
    await compose.getByText("Destinatarios exactos", { exact: false }).waitFor();
    assert.equal(await compose.locator("#new-mail-to").textContent(), "qa@example.test");
    await compose.locator("#new-mail-subject").fill("Consulta del cliente");
    await compose.getByPlaceholder("Escribe el mensaje", { exact: true }).fill("Revisamos las dos cotizaciones del cliente.");
    await compose.locator("input[type=file]").setInputFiles({ name: "fixture.txt", mimeType: "text/plain", buffer: Buffer.from("Synthetic attachment") });
    await compose.getByText("fixture.txt", { exact: true }).waitFor();
    await compose.getByRole("button", { name: "Crear y enviar" }).click();
    await page.getByText(/Synthetic provider interruption/).waitFor();
    assert.equal(await compose.getByPlaceholder("Escribe el mensaje", { exact: true }).inputValue(), "Revisamos las dos cotizaciones del cliente.");
    await compose.getByRole("button", { name: "Crear y enviar" }).click();
    await compose.waitFor({ state: "hidden" });
    assert.equal(newEmails.length, 2);
    assert.ok(newEmails[0].intent);
    assert.equal(newEmails[0].intent, newEmails[1].intent, "retry reuses exact send intent");
    assert.deepEqual(newEmails[1].payload.to, ["qa@example.test"]);
    assert.equal(newEmails[1].payload.quoteId, undefined, "new messages are customer-wide, never implicitly quote-linked");
    assert.equal(newEmails[1].payload.attachments[0].filename, "fixture.txt");
    await page.getByRole("button", { name: "Nuevo correo", exact: true }).click();
    assert.equal(await page.getByRole("dialog").locator("#new-mail-subject").inputValue(), "", "accepted send clears composition for a deliberate new email");
    await page.getByRole("dialog").getByRole("button", { name: "Cancelar", exact: true }).click();
    await draft.fill("Borrador privado del contexto anterior");
    await page.locator("textarea[placeholder='Añade contexto solo para el equipo']").fill("Nota sin guardar del contexto anterior");
    await page.getByRole("button", { name: "Cambiar alcance de prueba" }).click();
    await page.getByText("Vista filtrada a esta cotización o servicio").waitFor();
    assert.equal(await draft.count(), 0, "the keyed scope remount must discard the old thread draft and selection");
    assert.equal(await page.getByRole("button", { name: "Nuevo correo" }).isDisabled(), true, "scoped inboxes must not start new conversations");
    await page.getByRole("button", { name: /Seguimiento de mudanza/ }).waitFor();
    assert.ok(requests.some(url => url.pathname.endsWith("/tickets") && url.searchParams.get("quoteId") === "quote-b"));
    assert.ok(requests.every(url => url.searchParams.has("customerId") || url.searchParams.has("quoteId")), "every inbox API request carries its active context");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
