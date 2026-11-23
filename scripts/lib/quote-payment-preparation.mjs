import { readFile } from "node:fs/promises";

/**
 * Bounded SQL for executeSql({environment:"development"}), never a connection
 * string runner, startup hook, post-merge hook or production installer.
 * Review catalogue hashes before constructing the approved transaction.
 */
export async function quotePaymentPreparation({ receiptGuardHash, fullPaymentHash }) {
  if (![receiptGuardHash, fullPaymentHash].every(value => /^[a-f0-9]{32}$/.test(value)))
    throw new Error("Reviewed catalogue hashes are required");
  const adjustment = await readFile(new URL("../../migrations/0080_quote_price_adjustments.sql", import.meta.url), "utf8");
  const settlement = await readFile(new URL("../../migrations/0086_sent_quote_settlement.sql", import.meta.url), "utf8");
  return `BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SELECT pg_advisory_xact_lock(hashtextextended('quote-payment-preparation',0));
DO $preflight$ BEGIN
 IF to_regprocedure('platform_actor_has_permission(text,text)') IS NULL
   OR to_regprocedure('platform_role_permissions(text,text)') IS NULL
   OR to_regprocedure('platform_role_guard_contract()') IS NULL THEN
   RAISE EXCEPTION 'Current-role authority prerequisite is absent; no payment setup installed';
 END IF;
 IF NOT platform_role_guard_contract() THEN
   RAISE EXCEPTION 'Current-role guards differ; no payment setup installed';
 END IF;
 IF md5(pg_get_functiondef(to_regprocedure('guard_quote_receipt()'))) IS DISTINCT FROM '${receiptGuardHash}'
   OR md5(pg_get_functiondef(to_regprocedure('quote_has_full_payment(quotes)'))) IS DISTINCT FROM '${fullPaymentHash}' THEN
   RAISE EXCEPTION 'Financial guard drift; no payment setup installed';
 END IF;
 IF to_regclass('quote_price_adjustments') IS NOT NULL OR to_regclass('quote_adjustment_refunds') IS NOT NULL THEN
   RAISE EXCEPTION 'Adjustment storage already exists; inspect it instead of overwriting guards';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('quote_payment_receipts')
   AND tgname='quote_receipt_guard' AND tgfoid=to_regprocedure('guard_quote_receipt()')
   AND tgenabled='O' AND NOT tgisinternal) THEN
   RAISE EXCEPTION 'Enabled receipt guard prerequisite is absent';
 END IF;
END $preflight$;
${adjustment}
${settlement}
DO $postcheck$ BEGIN
 IF to_regprocedure('quote_historical_payment_terms(quotes,quote_offer_revisions)') IS NULL
   OR position('quote_historical_payment_terms' in pg_get_functiondef('guard_quote_receipt()'::regprocedure))=0
   OR position('payment.commercial_acceptance' in pg_get_functiondef('quote_has_full_payment(quotes)'::regprocedure))=0
   OR (SELECT count(*) FROM pg_trigger WHERE
     (tgrelid=to_regclass('quote_price_adjustments') AND tgname='guard_quote_price_adjustment'
       OR tgrelid=to_regclass('quote_adjustment_refunds') AND tgname='guard_quote_adjustment_refund')
     AND tgfoid=to_regprocedure('guard_quote_price_adjustment()') AND tgenabled='O' AND NOT tgisinternal)<>2 THEN
   RAISE EXCEPTION 'Payment setup post-install check failed';
 END IF;
END $postcheck$;
COMMIT;`;
}
