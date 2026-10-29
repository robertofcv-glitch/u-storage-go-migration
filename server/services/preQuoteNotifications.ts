import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { preQuoteNotifications, quotes } from "@shared/schema";
import { PRE_QUOTE_EVENT, preQuoteTemplates, type PreQuoteAutomationStatus, type PreQuoteReceiptDetails } from "@shared/preQuoteCommunications";
import { quoteContactEmailSchema } from "@shared/quoteSubmission";
import { SUPPORT_MAILBOX } from "@shared/emailInbox";
import { migrationMode } from "../migrationSafety";
import { mailboxStatus } from "./supportMailboxControl";
import { sendAutomatedSupportEmail } from "./supportInboxSend";
import { preQuoteNotificationSchemaReady } from "./preQuoteNotificationSchema";
import { logEvent } from "../privateLogging";
import { trackWorker } from "./workerExecution";

type Quote = typeof quotes.$inferSelect;
type ReceiptPayload = {
  to: string | null; subject: string; text: string; html: string; language: "es" | "en";
};
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

export function renderPreQuoteReceipt(quote: Quote, channel: "email" | "whatsapp", language: "es" | "en", details: PreQuoteReceiptDetails = {}): ReceiptPayload {
  const template = preQuoteTemplates.find(item => item.channel === channel)!;
  const es = language === "es";
  const line = (label: string, value?: string | null) => value?.trim() ? `${label}: ${value.trim()}\n` : "";
  const section = (label: string, rows: string[]) => rows.length ? `\n${label}:\n${rows.map(row => `- ${row}`).join("\n")}\n` : "";
  const email = quoteContactEmailSchema.safeParse(quote.contactEmail);
  const serviceName = (item: { name: string; nameEs?: string | null }) => (es ? item.nameEs || item.name : item.name).trim();
  // Replace once, before HTML escaping: user input cannot inject placeholders,
  // markup, links, mail headers or script into the acknowledgement.
  const values: Record<string, string> = {
    name: quote.contactName?.trim() || (language === "es" ? "cliente" : "there"),
    reference: quote.quoteNumber || quote.id,
    origin: quote.fromAddress, destination: quote.toAddress,
    start: quote.moveAvailabilityStart || "", end: quote.moveAvailabilityEnd || "",
    contact: line(es ? "Nombre" : "Name", quote.contactName)
      + line(es ? "Correo" : "Email", email.success ? email.data : null)
      + line(es ? "Teléfono" : "Phone", quote.contactPhone),
    route: line(es ? "Origen" : "Origin", quote.fromAddress) + line(es ? "Destino" : "Destination", quote.toAddress),
    dates: line(es ? "Disponibilidad solicitada (sin confirmar)" : "Requested availability (not confirmed)",
      [quote.moveAvailabilityStart, quote.moveAvailabilityEnd].filter(Boolean).join(" — "))
      + line(es ? "Fechas preferidas (sin confirmar)" : "Preferred dates (not confirmed)", quote.preferredMoveDates?.join(", ")),
    inventory: section(es ? "Inventario solicitado" : "Requested inventory", (details.inventory || [])
      .filter(item => item.itemName.trim() && item.quantity != null && item.quantity > 0)
      .map(item => `${item.itemName.trim()} × ${item.quantity}`)),
    services: section(es ? "Servicios adicionales solicitados" : "Requested additional services", (details.services || [])
      .filter(item => serviceName(item)).map(item => serviceName(item) + (item.items?.length
        ? ` (${item.items.map(part => `${serviceName(part)} × ${part.quantity}`).join(", ")})` : ""))),
    notes: quote.clientNotes?.trim() ? `\n${es ? "Notas del cliente" : "Customer notes"}:\n${quote.clientNotes.trim()}\n` : "",
  };
  const interpolate = (text: string) => text.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key] || "");
  const text = interpolate(language === "es" ? template.bodyEs : template.bodyEn);
  const subject = interpolate(language === "es" ? template.subjectEs : template.subjectEn).replace(/[\r\n]/g, " ");
  return {
    to: channel === "email" ? (email.success ? email.data : null) : quote.contactPhone?.trim() || null,
    language, subject, text,
    html: `<div style="font-family:Montserrat,Arial,sans-serif;max-width:640px;margin:auto;color:#24152E">
      <h1 style="color:#4E2069">U-Storage Go</h1><div style="border-top:4px solid #FF6C00;white-space:pre-wrap;padding-top:20px">${escapeHtml(text)}</div></div>`,
  };
}

export async function preQuoteEmailAvailability(): Promise<PreQuoteAutomationStatus["email"]> {
  if (migrationMode) return { state: "paused", reason: "migration_safeguards" };
  try {
    const mailbox = await mailboxStatus();
    if (!mailbox.sendReady || !mailbox.generalReleaseApproved || mailbox.controlledRecipient)
      return { state: "paused", reason: "mailbox_activation_required" };
    if (mailbox.transactionalPolicy !== "allow")
      return { state: "paused", reason: "transactional_policy_paused" };
    return { state: "ready", reason: "approved_mailbox" };
  } catch {
    return { state: "paused", reason: "mailbox_not_ready" };
  }
}

/** Called only inside the successful submission transaction, never for drafts.
 * A held receipt cannot become eligible just because sending is later enabled.
 */
export async function enqueuePreQuoteReceipts(
  tx: Pick<typeof db, "insert">, quote: Quote, language: "es" | "en",
  email: PreQuoteAutomationStatus["email"],
  details: PreQuoteReceiptDetails = {},
) {
  if (!preQuoteNotificationSchemaReady()) {
    logEvent("quote.notification_failed", { result: "blocked" }, "warn");
    return;
  }
  const expiresAt = new Date(Date.now() + 24 * 60 * 60_000);
  for (const channel of ["email", "whatsapp"] as const) {
    const payload = renderPreQuoteReceipt(quote, channel, language, details);
    await tx.insert(preQuoteNotifications).values({
      id: `pre-quote:${quote.id}:${channel}`, quoteId: quote.id, channel, payload, expiresAt,
      state: channel === "whatsapp" ? "not_configured" : !payload.to ? "skipped" : email.state === "ready" ? "pending" : "held",
    }).onConflictDoNothing();
  }
}

// A private writer is limited to this outbox's service. It does not release the
// application's read-only pool or inherit a public request's write scope.
let writerPool: Pool | undefined;
function writer() {
  if (!preQuoteNotificationSchemaReady()) throw new Error("Notification schema unavailable");
  writerPool ??= new Pool({
    connectionString: process.env.DATABASE_URL, max: 2,
    connectionTimeoutMillis: 10_000, statement_timeout: 15_000,
    ...(process.env.NODE_ENV === "test" ? { idleTimeoutMillis: 100 } : {}),
  });
  return drizzle(writerPool);
}
export async function closePreQuoteNotificationWriter() {
  await writerPool?.end(); writerPool = undefined;
}

export async function preQuoteAutomationStatus(): Promise<PreQuoteAutomationStatus> {
  const schemaReady = preQuoteNotificationSchemaReady();
  const counts: Record<string, number> = {};
  if (schemaReady) {
    const result = await db.execute(sql`SELECT state, count(*)::int AS count FROM pre_quote_notifications GROUP BY state`);
    for (const row of result.rows) counts[String(row.state)] = Number(row.count);
  }
  return {
    event: PRE_QUOTE_EVENT, schemaReady,
    email: schemaReady ? await preQuoteEmailAvailability() : { state: "paused", reason: "schema_not_ready" },
    whatsapp: { state: "not_configured", reason: "provider_and_template_approval_required" },
    templates: preQuoteTemplates, counts, sender: SUPPORT_MAILBOX,
  };
}

export type NotificationSender = (to: string, subject: string, html: string, operationId: string, quoteId: string) => Promise<{ id: string; state: string }>;
const sendReceipt: NotificationSender = (to, subject, html, operationId, quoteId) =>
  sendAutomatedSupportEmail(to, subject, html, undefined, operationId,
    { policy: "transactional", quoteId, templateKey: PRE_QUOTE_EVENT });

/** Claim before calling Gmail; uncertainty requires review, never blind retry.
 * No draft, historical quote scan, held receipt or WhatsApp is dispatchable.
 */
export async function processPreQuoteNotifications(
  send: NotificationSender = sendReceipt,
  availability = preQuoteEmailAvailability,
) {
  if (!preQuoteNotificationSchemaReady() || (await availability()).state !== "ready")
    return { state: "paused", processed: 0 };
  const database = writer();
  // Crash windows after claiming must be reviewed, even if Gmail was never called.
  await database.execute(sql`UPDATE pre_quote_notifications SET state='review', updated_at=now()
    WHERE state='sending' AND updated_at < now() - interval '10 minutes'`);
  await database.execute(sql`UPDATE pre_quote_notifications SET state='expired', updated_at=now()
    WHERE state='pending' AND expires_at <= now()`);
  let processed = 0;
  for (let index = 0; index < 10; index++) {
    if ((await availability()).state !== "ready") break;
    const row = await database.transaction(async tx => {
      const [item] = await tx.select().from(preQuoteNotifications)
        .where(and(eq(preQuoteNotifications.state, "pending"), eq(preQuoteNotifications.channel, "email")))
        .orderBy(preQuoteNotifications.createdAt).limit(1).for("update", { skipLocked: true });
      if (!item) return null;
      await tx.update(preQuoteNotifications).set({ state: "sending", updatedAt: new Date() })
        .where(eq(preQuoteNotifications.id, item.id));
      return item;
    });
    if (!row) break;
    try {
      const payload = row.payload as ReceiptPayload;
      if (!payload.to || new Date(row.expiresAt).getTime() <= Date.now()) {
        await database.update(preQuoteNotifications).set({ state: "expired", updatedAt: new Date() })
          .where(eq(preQuoteNotifications.id, row.id));
        continue;
      }
      const accepted = await send(payload.to, payload.subject, payload.html, row.id, row.quoteId);
      if (accepted.state !== "accepted" || !accepted.id) throw new Error("Acceptance unconfirmed");
      await database.update(preQuoteNotifications).set({
        state: "accepted", supportMessageId: accepted.id, updatedAt: new Date(),
      }).where(eq(preQuoteNotifications.id, row.id));
      processed++;
    } catch (error) {
      // A provider acceptance followed by local persistence failure is ambiguous.
      await database.update(preQuoteNotifications).set({ state: "review", updatedAt: new Date() })
        .where(eq(preQuoteNotifications.id, row.id));
      logEvent("quote.notification_failed", { error }, "error");
    }
  }
  return { state: "completed", processed };
}

let running = false;
let timer: ReturnType<typeof setInterval> | undefined;
export function wakePreQuoteNotificationWorker() {
  if (running || migrationMode || !preQuoteNotificationSchemaReady()) return;
  running = true;
  void trackWorker(() => processPreQuoteNotifications())
    .catch(error => logEvent("quote.notification_failed", { error }, "error"))
    .finally(() => { running = false; });
}
export function startPreQuoteNotificationWorker() {
  if (timer || migrationMode || !preQuoteNotificationSchemaReady()) return;
  timer = setInterval(wakePreQuoteNotificationWorker, 30_000);
  timer.unref();
  wakePreQuoteNotificationWorker();
}
