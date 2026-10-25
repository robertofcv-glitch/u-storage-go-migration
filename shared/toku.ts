import { z } from "zod";
import { fromZonedTime } from "date-fns-tz";

export const TOKU_API_VERSION = "2026-10-08";
export const TOKU_METHODS = ["card", "transfer_mx", "cash_mx", "codi", "wallet_mx", "wallet_mx_psp", "account_mx"] as const;
export const TOKU_EVENTS = ["transaction.success", "transaction.failed", "transaction.refund", "invoice.paid", "invoice.voided", "checkout_session.accessed", "checkout_session.expired", "chargeback.status_update", "billing_document.created"] as const;
export const TOKU_TIMEZONE = "America/Mexico_City";
export const tokuMoney = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).refine(v => minor(v) > 0n, "Importe positivo requerido / Positive amount required");
export function minor(value: string): bigint {
  if (!/^-?\d{1,10}(\.\d{1,2})?$/.test(value)) throw new Error("Importe inválido / Invalid amount");
  const negative = value.startsWith("-");
  const [whole, cents = ""] = value.replace("-", "").split(".");
  const n = BigInt(whole) * 100n + BigInt(cents.padEnd(2, "0"));
  return negative ? -n : n;
}
export function decimal(value: bigint) {
  return `${value < 0n ? "-" : ""}${(value < 0n ? -value : value) / 100n}.${String((value < 0n ? -value : value) % 100n).padStart(2, "0")}`;
}
export function providerMoney(value: unknown): string {
  const text = String(value);
  // Provider fee models use four decimal places even for whole MXN amounts.
  // Accept additional ZERO precision only; never round financial evidence.
  const normalized = text.replace(/(\.\d{2})0+$/, "$1");
  return decimal(minor(normalized));
}
export const fiscalSchema = z.object({
  rfc: z.string().trim().toUpperCase().max(13).default(""),
  razonSocial: z.string().trim().max(254).default(""),
  regimenFiscal: z.string().max(3).default(""),
  codigoPostalFiscal: z.string().max(5).default(""),
  usoCfdi: z.string().max(4).default(""),
  billingEmail: z.union([z.string().email(), z.literal("")]).default(""),
}).strict();
const regimes = new Set(["601","603","605","606","607","608","610","611","612","614","615","616","620","621","622","623","624","625","626"]);
const uses = new Set(["G01","G02","G03","I01","I02","I03","I04","I05","I06","I07","I08","D01","D02","D03","D04","D05","D06","D07","D08","D09","D10","S01","CP01","CN01"]);
export const createTokuLink = z.object({
  key: z.string().uuid(), customerName: z.string().trim().min(1).max(180),
  customerEmail: z.string().email().max(254), customerPhone: z.string().trim().max(30).default(""),
  amount: tokuMoney, concept: z.string().trim().min(1).max(500),
  quoteId: z.string().min(1).max(100).optional(), offerRevisionId: z.string().min(1).max(100).optional(),
  expiresAt: z.string().datetime({ offset: true }), methods: z.array(z.enum(TOKU_METHODS)).max(7).default([]),
  delivery: z.enum(["copy", "email", "sms", "whatsapp"]).default("copy"),
  wantsFactura: z.boolean().default(false), publicoGeneral: z.boolean().default(false),
  fiscal: fiscalSchema.prefault({}),
}).strict().superRefine((b, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: "custom", message });
  if (!!b.quoteId !== !!b.offerRevisionId) issue("Cotización y revisión requeridas / Quote and revision required");
  if (["sms", "whatsapp"].includes(b.delivery) && !/^\+[1-9]\d{7,14}$/.test(b.customerPhone)) issue("Teléfono E.164 requerido / E.164 phone required");
  if (b.wantsFactura && !b.publicoGeneral && (!/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(b.fiscal.rfc) ||
    !b.fiscal.razonSocial || !regimes.has(b.fiscal.regimenFiscal) || !/^\d{5}$/.test(b.fiscal.codigoPostalFiscal) ||
    !uses.has(b.fiscal.usoCfdi) || !b.fiscal.billingEmail)) issue("Datos fiscales incompletos / Fiscal data incomplete");
});
export function localDateBoundary(day: string, end = false): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(day + "T00:00:00Z").toISOString().slice(0, 10) !== day) throw new Error("Fecha inválida / Invalid date");
  const next = new Date(day + "T00:00:00Z");
  if (end) next.setUTCDate(next.getUTCDate() + 1);
  return fromZonedTime(next.toISOString().slice(0, 10) + "T00:00:00", TOKU_TIMEZONE);
}
export function csvCell(value: unknown) {
  let s = String(value ?? "");
  if (/^[\s\u0000-\u001f]*[=+\-@]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}
