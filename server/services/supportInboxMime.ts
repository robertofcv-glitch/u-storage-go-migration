import MailComposer from "nodemailer/lib/mail-composer";
import { simpleParser } from "mailparser";
import sanitizeHtml from "sanitize-html";
import { randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { emailAddress, SUPPORT_MAILBOX, SUPPORT_SENDER_NAME, type InboxAttachment } from "@shared/emailInbox";
import { InboxError } from "./supportGmailProvider";
import { EMAIL_LOGO } from "./emailPresentation";

export const safeMailText = (html: string) => sanitizeHtml(html, {
  allowedTags: [], allowedAttributes: {}, nonTextTags: ["script", "style", "textarea", "iframe", "object"],
}).slice(0, 100_000);
export type StoredAttachment = InboxAttachment & { data?: string };
const TRUCK_CID = "u-storage-go-truck@u-storage-go";
const TRUCK_MAX_BYTES = 160_000;
const TRUSTED_TRUCK_SHA256 = "10801f38e1eb56fb9ec266294ea9be5863a4f8e46bf6f55ed37e6e2d14729fb1";
let verifiedTruckPng: Buffer | undefined;

function trustedTruckPng(): Buffer {
  if (verifiedTruckPng) return verifiedTruckPng;
  const content = readFileSync(path.resolve("server/assets/qr-truck-cartoon.png"));
  const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!content.subarray(0, 8).equals(pngSignature) || content.length > TRUCK_MAX_BYTES ||
      createHash("sha256").update(content).digest("hex") !== TRUSTED_TRUCK_SHA256)
    throw new InboxError("INVALID_BRAND_IMAGE", "The approved U-Storage Go truck artwork is invalid", 500);
  verifiedTruckPng = content;
  return content;
}

export function validateAttachments(input: Array<{ filename: string; mimeType: string; data: string }>): StoredAttachment[] {
  let bytes = 0;
  return input.map(a => {
    const buffer = Buffer.from(a.data, "base64");
    bytes += buffer.length;
    if (bytes > 5 * 1024 * 1024 || buffer.length === 0)
      throw new InboxError("ATTACHMENT_LIMIT", "Attachments must be nonempty and total at most 5 MB", 400);
    const signatures: Record<string, boolean> = {
      "application/pdf": buffer.subarray(0, 5).toString() === "%PDF-",
      "image/png": buffer.subarray(0, 8).toString("hex") === "89504e470d0a1a0a",
      "image/jpeg": buffer.subarray(0, 3).toString("hex") === "ffd8ff",
      "text/plain": !buffer.includes(0),
    };
    if (!signatures[a.mimeType]) throw new InboxError("ATTACHMENT_TYPE", "Attachment contents do not match an allowed type", 400);
    return { id: randomUUID(), ...a, data: buffer.toString("base64"), size: buffer.length, downloadable: true };
  });
}
export function validateRfcId(value: string): string {
  if (!/^<[^<>\s\x00-\x1f]{1,200}>$/.test(value))
    throw new InboxError("INVALID_THREAD_HEADERS", "Message cannot be safely threaded", 400);
  return value;
}
export async function buildMime(input: {
  to: string[]; cc: string[]; subject: string; body: string; html?: string;
  messageId: string; parentRfcId?: string; references: string[]; attachments: StoredAttachment[];
  environment?: string;
}) {
  if (/[\r\n]/.test(input.subject) || input.subject.length > 998)
    throw new InboxError("INVALID_HEADER", "Invalid email subject", 400);
  // MailComposer (unlike the higher-level Nodemailer transport) does not
  // implement attachDataUrls. Explicitly embed our logo, the one hash-pinned
  // local truck illustration, and at most one bounded frozen route PNG. Never
  // fetch a URL or trust an arbitrary image supplied in email HTML.
  const hasBrandLogo = input.html?.includes(EMAIL_LOGO);
  const logoCid = "official-logo@u-storage-go";
  let html = hasBrandLogo ? input.html!.split(EMAIL_LOGO).join(`cid:${logoCid}`) : input.html;
  const truckMarkerCount = html?.match(/\bdata-final-offer-truck\s*=/g)?.length || 0;
  const truckElements = html?.match(/<img\b[^>]*\bdata-final-offer-truck="usg-go-v6"[^>]*>/gi) || [];
  if (truckMarkerCount > 1 || truckElements.length !== truckMarkerCount)
    throw new InboxError("INVALID_BRAND_IMAGE", "Invalid U-Storage Go truck artwork marker", 400);
  const truckAttachments: { filename: string; content: Buffer; cid: string; contentDisposition: "inline"; contentType: string }[] = [];
  if (truckMarkerCount === 1) {
    const content = trustedTruckPng();
    const cid = TRUCK_CID;
    const safeTruckElement = `<img src="cid:${cid}" width="112" alt="Camioneta ilustrada de U-Storage Go" style="display:block;width:112px;max-width:40%;height:auto;border:0;margin-left:auto">`;
    html = html!.replace(truckElements[0]!, safeTruckElement);
    truckAttachments.push({ filename: "U-Storage-Go-camion.png", content, cid,
      contentDisposition: "inline", contentType: "image/png" });
  }
  const routeAttachments: { filename: string; content: Buffer; cid: string; contentDisposition: "inline"; contentType: string }[] = [];
  html = html?.replace(/data-final-offer-route="([a-f0-9]{64})" src="data:image\/png;base64,([A-Za-z0-9+/=]+)"/g,
    (match, hash: string, base64: string) => {
      if (routeAttachments.length || base64.length > 400_000)
        throw new InboxError("INVALID_ROUTE_IMAGE", "Invalid frozen route image", 400);
      const content = Buffer.from(base64, "base64");
      if (!content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
          createHash("sha256").update(content).digest("hex") !== hash)
        throw new InboxError("INVALID_ROUTE_IMAGE", "Invalid frozen route image", 400);
      const cid = `route-${hash}@u-storage-go`;
      routeAttachments.push({ filename: "ruta-cotizacion.png", content, cid, contentDisposition: "inline", contentType: "image/png" });
      return `data-final-offer-route="${hash}" src="cid:${cid}"`;
    });
  const mime = new MailComposer({
    from: { name: SUPPORT_SENDER_NAME, address: SUPPORT_MAILBOX },
    replyTo: SUPPORT_MAILBOX,
    to: input.to.map(address => ({ address: emailAddress.parse(address), name: "" })),
    cc: input.cc.map(address => ({ address: emailAddress.parse(address), name: "" })),
    subject: input.subject, text: input.body, html,
    messageId: validateRfcId(input.messageId),
    inReplyTo: input.parentRfcId ? validateRfcId(input.parentRfcId) : undefined,
    references: input.references.map(validateRfcId),
    headers: input.environment && ["development", "production"].includes(input.environment)
      ? { "X-UStorage-Environment": input.environment } : undefined,
    attachments: [
      ...routeAttachments,
      ...truckAttachments,
      ...input.attachments.map(a => ({ filename: a.filename, contentType: a.mimeType, content: Buffer.from(a.data!, "base64") })),
      ...(hasBrandLogo ? [{ filename: "U-Storage-Go.png", contentType: "image/png",
        content: Buffer.from(EMAIL_LOGO.split(",")[1], "base64"), cid: logoCid, contentDisposition: "inline" as const }] : []),
    ],
    disableFileAccess: true, disableUrlAccess: true,
  }).compile();
  const raw = await new Promise<Buffer>((resolve, reject) => mime.build((error, bytes) => error ? reject(error) : resolve(bytes)));
  return raw.toString("base64url");
}
export async function parseProviderRaw(raw: string) {
  const bytes = Buffer.from(raw, "base64url");
  if (bytes.length > 10 * 1024 * 1024) throw new InboxError("MESSAGE_TOO_LARGE", "Message exceeds the safe import limit", 400);
  const parsed = await simpleParser(bytes, { skipImageLinks: true, skipHtmlToText: true, skipTextToHtml: true });
  const addresses = (field: any): string[] => {
    const values = (Array.isArray(field) ? field : field ? [field] : []).flatMap(x => x.value ?? []);
    return [...new Set<string>(values.flatMap((x: any) => {
      const result = emailAddress.safeParse(x.address);
      return result.success ? [result.data] : [];
    }))].slice(0, 40);
  };
  const attachments: StoredAttachment[] = parsed.attachments.slice(0, 20).map(a => {
    const allowed = ["application/pdf", "image/png", "image/jpeg", "text/plain"].includes(a.contentType) &&
      a.size <= 5 * 1024 * 1024;
    return { id: randomUUID(), filename: (a.filename || "attachment").replace(/[\\/\x00-\x1f]/g, "_").slice(0, 150),
      mimeType: a.contentType, size: a.size, downloadable: allowed,
      ...(allowed ? { data: a.content.toString("base64") } : {}) };
  });
  return {
    from: addresses(parsed.from)[0] ?? "", senderName: parsed.from?.value[0]?.name ?? null,
    to: addresses(parsed.to), cc: addresses(parsed.cc), replyTo: addresses(parsed.replyTo),
    subject: (parsed.subject || "(No subject)").replace(/[\r\n]/g, " ").slice(0, 998),
    rfcMessageId: parsed.messageId && /^<[^<>\s\x00-\x1f]{1,200}>$/.test(parsed.messageId) ? parsed.messageId : null,
    parentRfcId: parsed.inReplyTo ?? null,
    references: Array.isArray(parsed.references) ? parsed.references : parsed.references ? [parsed.references] : [],
    environment: ["development", "production"].includes(String(parsed.headers.get("x-ustorage-environment")))
      ? String(parsed.headers.get("x-ustorage-environment")) : null,
    body: (parsed.text || safeMailText(parsed.html || "")).slice(0, 100_000), attachments,
  };
}
