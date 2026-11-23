import { getTableColumns, getTableName, sql } from "drizzle-orm";
import { quotePriceAdjustments, quoteAdjustmentRefunds } from "@shared/schema";
import { db } from "../db";
import { sentSectionFailure } from "../quoteFeatureReadFailure";
import { QuoteLifecycleError } from "./quoteLifecycle";

export const PAYMENT_SETUP_MESSAGE = "Falta preparar la configuración de pagos de esta base de datos. Solicita a soporte la instalación revisada; reintentar no la instala. No se guardaron cambios.";
export const ADJUSTMENT_SETUP_MESSAGE = "No se puede verificar el historial de ajustes y reembolsos. Se muestra solo la oferta original; los movimientos financieros requieren completar la configuración.";

/** Uncached catalogue read: a later approved repair must be visible immediately.
 * This checks storage, not a user's authority or the absence of obligations. */
export async function adjustmentStorageReady(executor: any = db): Promise<boolean> {
  const tables = [quotePriceAdjustments, quoteAdjustmentRefunds];
  const result = await executor.execute(sql`select table_name, column_name from information_schema.columns
    where table_schema='public' and table_name in ('quote_price_adjustments','quote_adjustment_refunds')`);
  const present = new Set(result.rows.map((r: any) => `${r.table_name}.${r.column_name}`));
  return tables.every(table => Object.values(getTableColumns(table))
    .every(column => present.has(`${getTableName(table)}.${column.name}`)));
}

export function paymentSetupFailure(kind: "settlement" | "adjustments"): never {
  const stage = kind === "settlement" ? "quote-payment-setup" : "quote-adjustments";
  const failure = sentSectionFailure({ code: kind === "settlement" ? "42883" : "42P01" }, stage);
  if (failure.status !== "unavailable") throw new Error("Expected unavailable setup");
  throw new QuoteLifecycleError(kind === "settlement" ? PAYMENT_SETUP_MESSAGE : ADJUSTMENT_SETUP_MESSAGE,
    503, { code: kind === "settlement" ? "QUOTE_PAYMENT_SETUP_REQUIRED" : "QUOTE_ADJUSTMENTS_SETUP_REQUIRED",
      ...failure });
}

/** Call under the quote lock on writers; never use a successful UI read as a lease. */
export async function requireAdjustmentStorage(executor: any) {
  if (!await adjustmentStorageReady(executor)) paymentSetupFailure("adjustments");
}
