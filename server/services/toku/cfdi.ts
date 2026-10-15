import { TokuError } from "./adapter";

/** Future orchestration contract ONLY. Deliberately no transport dependency:
 * a flag or historical event replay must never issue/stamp/cancel a CFDI. */
export const futureCfdiSteps = Object.freeze([
  "POST /customer-billing-data", "POST /invoice-billing-data", "POST /billing-documents/pue",
]);
export function issueCfdi(): never {
  throw new TokuError("cfdi_pending_facturama_setup", 423);
}
