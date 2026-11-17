import { z } from "zod";
import { moneyMinor } from "./quoteLifecycle";

export const REVIEW_KEYS = ["inventory", "route", "timing", "contact", "scope", "pricing"] as const;
export function accessIsDocumented(value: string) {
  const text = value.toLowerCase();
  return [["floor", "piso", "planta"], ["elevator", "elevador", "ascensor", "lift"],
    ["parking", "estacionamiento", "aparcam", "carga"], ["entry", "acceso", "restric", "entrada"]]
    .every(words => words.some(word => text.includes(word)));
}
export const reviewDetailsSchema = z.object({
  originAccess: z.string().trim().max(4000),
  destinationAccess: z.string().trim().max(4000),
  agreedHours: z.string().trim().max(1000),
  specialRequirements: z.string().trim().max(4000),
}).strict();
const text = z.string().trim().min(1).max(10000);
const money = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/);
/** Syntactic safety only, never provider verification or evidence of payment. */
export function publicPaymentUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return value.length <= 2000 && url.protocol === "https:" && !url.username && !url.password &&
      url.hostname.includes(".") && !/(^|\.)localhost$|\.local$|\.test$|^[\d.]+$|:/.test(url.hostname);
  } catch { return false; }
}
export const finalOfferInput = z.object({
  guided: z.boolean().optional(),
  manualAgreementId: z.string().uuid().optional(),
  expectedReviewVersion: z.number().int().nonnegative(),
  amount: money, currency: z.string().regex(/^[A-Z]{3}$/),
  subtotal: money, taxes: money, fees: money,
  baseSubtotal: money.optional(),
  pricingAgreement: z.object({
    baseAmount: money,
    maneuverAdjustment: z.string().regex(/^-?\d{1,8}(\.\d{1,2})?$/),
    reason: z.string().trim().max(4000),
  }).strict().optional(),
  addOnAmounts: z.record(z.string(), money).optional(),
  terms: z.string().trim().max(10000).default(""),
  exclusions: z.string().trim().max(10000).default(""), policyVersion: z.string().trim().max(100).optional(),
  paymentInstructions: z.string().trim().max(10000).default(""),
  paymentProvider: z.enum(["existing", "toku"]).default("existing"),
  paymentAuthorization: z.string().trim().min(10).max(4000).optional(),
  hostedUrl: z.string().url().max(2000).optional(),
  linkVerification: z.string().trim().min(10).max(4000).optional(),
  deadline: z.union([z.date(), z.string().datetime({ offset: true }).transform(value => new Date(value))]),
  agreedServiceStart: z.string().datetime({ offset: true }).optional(),
  serviceTimezone: z.string().max(100).optional(),
  originCityId: z.string().min(1).max(100).optional(),
  destinationCityId: z.string().min(1).max(100).optional(),
  agreedServiceLocal: z.string().max(100).optional(),
  deadlineLocal: z.string().max(100).optional(),
  serviceDisambiguation: z.enum(["earlier", "later"]).optional(),
  deadlineDisambiguation: z.enum(["earlier", "later"]).optional(),
  deadlineOverrideReason: z.string().trim().min(10).max(2000).optional(),
  deadlineOverrideEvidence: z.string().trim().min(10).max(2000).optional(),
}).strict().superRefine((v, ctx) => {
  if (!v.guided && v.pricingAgreement && v.pricingAgreement.reason.length < 10)
    ctx.addIssue({ code: "custom", message: "Pricing agreement requires at least 10 characters of evidence" });
  const total = moneyMinor(v.amount)!;
  if (total <= 0n || total !== moneyMinor(v.subtotal)! + moneyMinor(v.taxes)! + moneyMinor(v.fees)!)
    ctx.addIssue({ code: "custom", message: "Total must equal subtotal plus taxes plus fees and be positive" });
  if (v.hostedUrl) {
    if (!publicPaymentUrl(v.hostedUrl))
      ctx.addIssue({ code: "custom", path: ["hostedUrl"], message: "Hosted link requires a public HTTPS URL without credentials" });
  }
  if (v.paymentInstructions && !v.hostedUrl && v.paymentProvider !== "toku" && !v.paymentAuthorization)
    ctx.addIssue({ code: "custom", path: ["paymentAuthorization"], message: "Document authorization for supplied payment instructions, or omit them to send the payment link separately" });
  if (v.paymentProvider === "toku" && (v.currency !== "MXN" || v.hostedUrl))
    ctx.addIssue({ code: "custom", message: "Managed Toku requires MXN and a link bound after preparation" });
});

/** Canonical ordering prevents reordered JSON keys from invalidating evidence. */
export function canonical(value: any): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k] ?? null)}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}
