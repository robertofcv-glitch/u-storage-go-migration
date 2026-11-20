import { createHash, randomUUID } from "node:crypto";
import { pool } from "../db";
import { safeErrorMetadata } from "../privateLogging";
import { platformInvitationOperationWriter } from "./platformInvitationPersistence";

export const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export class DefinitiveRejection extends Error {
  constructor(message = "Provider rejected operation", public status?: number, public code?: string | number) { super(message); }
}
export class DeliveryNeedsReview extends Error {
  constructor() { super("Operation is in progress or needs provider reconciliation; do not resend"); }
}
/** Proof from the dispatch boundary, never inferred from an HTTP/SQL status. */
export class BeforeProviderDispatch extends Error {
  constructor(public cause: unknown) { super(cause instanceof Error ? cause.message : "Provider dispatch was not started"); }
  get code() { return (this.cause as any)?.code; }
  get status() { return (this.cause as any)?.status; }
}
const beforeDispatchErrors = new WeakSet<object>();
/** Preserve existing InboxError/validation types for other callers. */
export function markBeforeProviderDispatch(error: unknown) {
  if (error && typeof error === "object") { beforeDispatchErrors.add(error); return error; }
  return new BeforeProviderDispatch(error);
}
export function isBeforeProviderDispatch(error: unknown) {
  return error instanceof BeforeProviderDispatch ||
    !!error && typeof error === "object" && beforeDispatchErrors.has(error);
}

/** A persisted intent, not exactly-once delivery. No automatic retry of unknown outcomes. */
export async function durableDelivery(
  provider: string, key: string, payload: unknown, send: () => Promise<string>,
  options: { safeUpsert?: boolean; leaseMs?: number } = {},
): Promise<string> {
  const hash = fingerprint(payload);
  const token = randomUUID();
  const operationPool = platformInvitationOperationWriter(key) || pool;
  const client = await operationPool.connect();
  let previousAttempt = false;
  let priorInspected = false;
  try {
    await client.query("BEGIN");
    if (provider === "gmail") {
      const { rows: [prior] } = await client.query("SELECT state,attempts FROM delivery_operations WHERE key=$1", [key]);
      previousAttempt = !!prior && (prior.attempts > 0 || prior.state !== "pending");
      priorInspected = true;
    }
    await client.query(`INSERT INTO delivery_operations(key,provider,payload_hash)
      VALUES($1,$2,$3) ON CONFLICT(key) DO NOTHING`, [key, provider, hash]);
    const { rows: [row] } = await client.query("SELECT * FROM delivery_operations WHERE key=$1 FOR UPDATE", [key]);
    previousAttempt = row?.attempts > 0 || row?.state !== "pending";
    if (row.provider !== provider || row.payload_hash !== hash) throw new Error("Operation identity conflict");
    if (row.state === "accepted") { await client.query("COMMIT"); return row.provider_id; }
    if (row.state === "sending" && new Date(row.lease_until).getTime() <= Date.now()) {
      await client.query("UPDATE delivery_operations SET state=$2 WHERE key=$1",
        [key, options.safeUpsert ? "pending" : "review"]);
      row.state = options.safeUpsert ? "pending" : "review";
    }
    if (row.state !== "pending" || row.attempts >= 8) {
      await client.query("COMMIT");
      throw new DeliveryNeedsReview();
    }
    await client.query(`UPDATE delivery_operations SET state='sending', claim_token=$2,
      lease_until=now()+($3::int * interval '1 millisecond'), attempts=attempts+1, updated_at=now() WHERE key=$1`,
      [key, token, options.leaseMs ?? 60_000]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (provider !== "gmail" || !priorInspected || previousAttempt || error instanceof DeliveryNeedsReview) throw error;
    throw new BeforeProviderDispatch(error);
  } finally { client.release(); }

  try {
    const id = await send();
    if (!id) throw new Error("Provider acceptance unconfirmed");
    const saved = await operationPool.query(`UPDATE delivery_operations SET state='accepted',provider_id=$3,updated_at=now()
      WHERE key=$1 AND claim_token=$2 AND state='sending' RETURNING key`, [key, token, id]);
    if (!saved.rowCount) throw new DeliveryNeedsReview();
    return id;
  } catch (error) {
    // Includes provider-accepted/local-write-failed windows. Leaving review
    // durable is more important than surfacing provider error text.
    await operationPool.query(`UPDATE delivery_operations SET state=$3,updated_at=now()
      WHERE key=$1 AND claim_token=$2 AND state='sending'`, [key, token,
      error instanceof DefinitiveRejection || options.safeUpsert ? "pending" : "review"]);
    throw error;
  }
}

/** Only explicit provider rejections are retryable; network/5xx are ambiguous. */
export async function classifyProviderCall<T>(call: () => Promise<T>): Promise<T> {
  try { return await call(); }
  catch (error: any) {
    const status = Number(error?.status ?? error?.response?.status ?? error?.code);
    if (Number.isInteger(status) && status >= 400 && status < 500 && status !== 408)
      throw new DefinitiveRejection("Provider rejected operation", status, safeErrorMetadata(error).code);
    throw new DeliveryNeedsReview();
  }
}
