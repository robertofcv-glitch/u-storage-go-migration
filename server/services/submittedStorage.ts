import crypto from "node:crypto";
import type { Quote } from "@shared/schema";
import { storageTransfer } from "@shared/storageTransfer";

// A narrow receipt capability, not quote access or draft-edit authority.
const lifetime = 7 * 24 * 60 * 60_000;
function signature(value: string) {
  if (!process.env.SESSION_SECRET) throw new Error("Receipt signing unavailable");
  return crypto.createHmac("sha256", process.env.SESSION_SECRET).update(`storage-receipt:${value}`).digest("base64url");
}
export function storageReceipt(quote: Pick<Quote, "id" | "quoteNumber" | "updatedAt">) {
  const payload = Buffer.from(JSON.stringify({ id: quote.id, expires: (quote.updatedAt?.getTime() || Date.now()) + lifetime })).toString("base64url");
  return { reference: quote.quoteNumber || quote.id, storageReceipt: `${payload}.${signature(payload)}` };
}
export function storageReceiptQuoteId(token: unknown): string | null {
  try {
    if (typeof token !== "string" || token.length > 1000) return null;
    const [payload, mac, extra] = token.split(".");
    if (!payload || !mac || extra) return null;
    const expected = Buffer.from(signature(payload));
    const actual = Buffer.from(mac);
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
    const value = JSON.parse(Buffer.from(payload, "base64url").toString());
    return typeof value.id === "string" && value.expires > Date.now() ? value.id : null;
  } catch { return null; }
}
export function submittedStorageSelection(quote: Quote) {
  const transfer = storageTransfer(quote.storageBranchSnapshot);
  if (quote.isPartial !== false || quote.storageMoveType !== "into_storage" ||
      quote.storageContractStatus !== "needs_unit" || quote.storageRentalIntent !== "reserve" ||
      quote.storageReservationStatus === "confirmed" || !quote.storageBranchId ||
      !quote.storageSelectedUnitCode?.trim() || quote.storageSelectedUnitCode.length > 100) return null;
  // A transfer may rent only its saved destination, never its origin.
  if (transfer && transfer.destination.id !== quote.storageBranchId) return null;
  return { branchId: transfer?.destination.id || quote.storageBranchId, code: quote.storageSelectedUnitCode };
}
