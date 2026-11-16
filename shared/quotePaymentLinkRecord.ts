import { z } from "zod";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}, "La fecha no es válida.");
const publicUrl = z.string().trim().max(2000).url().refine(value => {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password && u.hostname.includes(".") &&
      !u.hostname.includes(":") && !/^\d+(\.\d+){3}$/.test(u.hostname) &&
      !/(^|\.)(localhost|local|internal)$/.test(u.hostname);
  } catch { return false; }
}, "Usa un enlace HTTPS público, sin contraseñas.");

export const paymentLinkRecordInput = z.object({
  key: z.string().uuid(),
  provider: z.enum(["toku", "other"]),
  url: publicUrl,
  reference: z.string().trim().max(200).optional(),
  linkCreatedOn: day.optional(),
  linkExpiresOn: day.optional(),
  state: z.enum(["reference", "expired"]),
  notes: z.string().trim().max(2000).optional(),
}).strict().refine(value => !value.linkCreatedOn || !value.linkExpiresOn || value.linkCreatedOn <= value.linkExpiresOn,
  { path: ["linkExpiresOn"], message: "El vencimiento no puede preceder la creación del enlace." });

export type PaymentLinkRecordInput = z.infer<typeof paymentLinkRecordInput>;
export type PaymentLinkRecord = Omit<PaymentLinkRecordInput, "key"> & {
  id: string; recordedAt: string; actorName: string | null; recordOnly: true;
};
export function recordedLinkExpired(record: Pick<PaymentLinkRecord, "state" | "linkExpiresOn">, today = new Date().toISOString().slice(0, 10)) {
  return record.state === "expired" || !!record.linkExpiresOn && record.linkExpiresOn < today;
}
