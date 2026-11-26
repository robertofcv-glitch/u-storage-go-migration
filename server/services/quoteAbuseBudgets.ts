import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Request, RequestHandler, Response } from "express";
import { Pool } from "pg";
import { sql } from "drizzle-orm";
import { logEvent } from "../privateLogging";
import type { createAiClient } from "../aiProvider";
import { BudgetInfrastructureError, budgetStage, budgetFailureMetadata } from "./quoteBudgetDiagnostics";
import { internalQuoteScope } from "./internalQuoteScope";
import { publicQuoteLimitsEnabled } from "./publicQuoteLimits";
import { quoteRecoveryKind, quoteRecoveryMessage } from "@shared/quoteLimitRecovery";

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
// Dedicated ledger connection, not a general write-scope bypass. Its only
// writes target quote_abuse_budgets; no runtime DDL or business-data writes.
const ledgerPool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4,
  connectionTimeoutMillis: 5_000, statement_timeout: 10_000, idleTimeoutMillis: 100 });
type Executor = { execute: (query: any) => Promise<any> };
type Event = { t: number; n: number };
type State = { events: Event[]; leases: Record<string, number> };
type Rule = { key: string; window: number; max: number; cost: number; concurrency?: number; safety?: boolean };
export class QuoteBudgetError extends Error {
  readonly isQuoteBudgetError = true;
  constructor(public code: string, public retryAt?: number, public status = 429) { super(code); }
}
function configured(name: string, initial: number): number {
  const raw = process.env[`QUOTE_BUDGET_${name}`];
  if (raw === undefined) return initial;
  const n = Number(raw);
   if (!Number.isSafeInteger(n) || n < 1) throw new BudgetInfrastructureError("budget-configuration", new Error("Invalid configuration"));
  return n;
}
function digest(value: string) {
   if (!process.env.SESSION_SECRET) throw new BudgetInfrastructureError("budget-signing", new Error("Signing unavailable"));
  return createHmac("sha256", process.env.SESSION_SECRET).update(`quote-budget:v1:${value}`).digest("hex");
}
export function anonymousVisitor(req: Request, res: Response): string {
  if (res.locals.quoteVisitor) return res.locals.quoteVisitor;
  const token = /(?:^|;\s*)usg_visitor=([^;]+)/.exec(req.headers.cookie || "")?.[1];
  let id: string | undefined;
  if (token && /^[0-9a-f-]{36}\.\d{13}\.[0-9a-f]{64}$/.test(token)) {
    const [candidate, issued, signature] = token.split(".");
    const expected = digest(`${candidate}.${issued}`);
    if (Number(issued) <= Date.now() && Date.now() - Number(issued) < 30 * DAY &&
        timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) id = candidate;
  }
  if (!id) {
    id = randomUUID();
    const value = `${id}.${Date.now()}`;
    res.cookie("usg_visitor", `${value}.${digest(value)}`, {
      httpOnly: true, sameSite: "lax", secure: req.secure, maxAge: 30 * DAY, path: "/",
    });
  }
  res.locals.quoteVisitor = id;
  return id;
}
function identities(req: Request, res: Response) {
  return { visitor: anonymousVisitor(req, res), ip: req.ip || "unknown" };
}
function rule(subject: string, name: string, window: number, max: number, cost = 1, concurrency?: number): Rule {
  return { key: digest(`${subject}:${name}`), window, max, cost, concurrency, safety: subject === "global" };
}
/** Must be called inside a transaction. Sorted locks serialize across workers. */
export async function reserveBudget(tx: Executor, rules: Rule[], lease?: string, now = Date.now()) {
  for (const key of [...new Set(rules.map(r => r.key))].sort())
     await budgetStage("budget-lock", () => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 27))`));
  const rows = new Map<string, State>();
  for (const key of new Set(rules.map(r => r.key))) {
     const result = await budgetStage("budget-read", () => tx.execute(sql`SELECT state FROM quote_abuse_budgets WHERE key = ${key}`));
    const state = result.rows[0]?.state as State | undefined;
    rows.set(key, {
      events: (state?.events || []).filter(e => e.t > now - DAY),
      leases: Object.fromEntries(Object.entries(state?.leases || {}).filter(([, expiry]) => expiry > now)),
    });
  }
  let retryAt = 0;
  let safety = false;
  for (const r of rules) {
    const state = rows.get(r.key)!;
    const events = state.events.filter(e => e.t > now - r.window);
    let total = events.reduce((sum, e) => sum + e.n, 0);
    if (total + r.cost > r.max) {
      safety ||= !!r.safety;
      if (r.cost > r.max) throw new QuoteBudgetError(r.safety ? "QUOTE_BUDGET_SAFETY" : "QUOTE_BUDGET_INPUT", undefined, r.safety ? 429 : 413);
      for (const event of events) {
        total -= event.n;
        if (total + r.cost <= r.max) { retryAt = Math.max(retryAt, event.t + r.window); break; }
      }
    }
    if (r.concurrency && Object.keys(state.leases).length >= r.concurrency) {
      safety ||= !!r.safety;
      retryAt = Math.max(retryAt, Math.min(...Object.values(state.leases)));
    }
  }
  if (retryAt) throw new QuoteBudgetError(safety ? "QUOTE_BUDGET_SAFETY" : "QUOTE_BUDGET_LIMIT", retryAt);
  for (const [key, state] of rows) {
    // Multiple windows on the same key are constraints, not extra charges.
    state.events.push({ t: now, n: rules.find(r => r.key === key)!.cost });
    if (lease && rules.some(r => r.key === key && r.concurrency)) state.leases[lease] = now + 10 * MINUTE;
     await budgetStage("budget-write", () => tx.execute(sql`INSERT INTO quote_abuse_budgets(key,state,expires_at)
      VALUES (${key},${JSON.stringify(state)}::jsonb,${new Date(now + DAY)})
       ON CONFLICT(key) DO UPDATE SET state=excluded.state, expires_at=excluded.expires_at`));
  }
}
export async function ledgerTransaction<T>(work: (tx: Executor) => Promise<T>, pool = ledgerPool) {
  const client = await budgetStage("budget-connect", () => pool.connect());
  let discard = false;
  try {
    await budgetStage("budget-begin", () => client.query("BEGIN"));
    const result = await work({ execute: async query => {
      // Drizzle SQL compilation without accessing a business-data writer.
      const { PgDialect } = await import("drizzle-orm/pg-core");
      const compiled = new PgDialect().sqlToQuery(query);
      return client.query(compiled.sql, compiled.params);
    } });
    await budgetStage("budget-commit", () => client.query("COMMIT"));
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); }
    catch (rollbackError) {
      // A failed rollback must never replace the original admission failure.
      logEvent("quote.budget_rollback_failed", { error: rollbackError, result: "failed" }, "error");
      if (error instanceof BudgetInfrastructureError) error.rollbackError = rollbackError;
      discard = true;
    }
    throw error;
  } finally { client.release(discard); }
}
/** Read-only prerequisite check using the SAME connection role as admission.
 * No ledger contents, DDL, counters, provider calls or business data reads. */
export async function inspectQuoteBudgetReadiness() {
  try {
    digest("readiness");
    for (const name of Object.keys(process.env).filter(name => name.startsWith("QUOTE_BUDGET_")))
      configured(name.slice("QUOTE_BUDGET_".length), 1);
    await ledgerTransaction(async tx => {
      await budgetStage("budget-readiness", async () => {
        await tx.execute(sql`SELECT key,state,expires_at FROM quote_abuse_budgets LIMIT 0`);
        const result = await tx.execute(sql`SELECT
          (has_table_privilege(current_user, 'quote_abuse_budgets', 'SELECT')
            AND has_table_privilege(current_user, 'quote_abuse_budgets', 'INSERT')
            AND has_table_privilege(current_user, 'quote_abuse_budgets', 'UPDATE')
            AND has_table_privilege(current_user, 'quote_abuse_budgets', 'DELETE')) AS allowed,
          current_setting('transaction_read_only') = 'on' AS read_only,
          (has_function_privilege(current_user, 'pg_advisory_xact_lock(bigint)', 'EXECUTE')
            AND has_function_privilege(current_user, 'hashtextextended(text,bigint)', 'EXECUTE')) AS allowed_functions,
          (SELECT count(*) = 3 FROM pg_attribute
            WHERE attrelid='quote_abuse_budgets'::regclass AND NOT attisdropped
              AND ((attname='key' AND atttypid='varchar'::regtype AND atttypmod=68)
                OR (attname='state' AND atttypid='jsonb'::regtype AND attnotnull)
                OR (attname='expires_at' AND atttypid='timestamptz'::regtype AND attnotnull))) AS column_types,
          EXISTS (SELECT 1 FROM pg_index WHERE indrelid='quote_abuse_budgets'::regclass
            AND indisunique AND indisvalid AND indnatts=1
            AND indkey[0]=(SELECT attnum FROM pg_attribute
              WHERE attrelid='quote_abuse_budgets'::regclass AND attname='key')) AS conflict_key`);
        if (!result.rows[0]?.allowed) throw Object.assign(new Error("Ledger privileges unavailable"), { code: "42501" });
        if (!result.rows[0]?.allowed_functions) throw Object.assign(new Error("Ledger locking unavailable"), { code: "42501" });
        if (result.rows[0]?.read_only) throw Object.assign(new Error("Ledger is read only"), { code: "25006" });
        if (!result.rows[0]?.conflict_key) throw Object.assign(new Error("Ledger key unavailable"), { code: "42703" });
        if (!result.rows[0]?.column_types) throw Object.assign(new Error("Ledger shape unavailable"), { code: "42703" });
      });
    });
    logEvent("quote.budget_readiness", { stage: "budget-readiness", result: "ready" });
    return true;
  } catch (error) {
    logEvent("quote.budget_readiness", { ...budgetFailureMetadata(error), result: "not-ready", status: 503 }, "error");
    return false;
  }
}
function unavailable(error: unknown): never {
  if (error instanceof QuoteBudgetError) throw error;
  logEvent("quote.budget_unavailable", { ...budgetFailureMetadata(error), status: 503, result: "blocked" }, "error");
  throw new QuoteBudgetError("QUOTE_BUDGET_UNAVAILABLE", undefined, 503);
}
export async function chargeGuestSubmission(tx: Executor, req: Request, res: Response) {
  if ((req as any).clerkLocalUserId || !publicQuoteLimitsEnabled()) return;
  try {
  const { visitor, ip } = identities(req, res);
  await reserveBudget(tx, [
    rule(`v:${visitor}`, "submission", DAY, configured("SUBMISSIONS_DAY", 3)),
    rule(`v:${visitor}`, "submission", 15 * MINUTE, configured("SUBMISSIONS_15M", 2)),
    rule(`ip:${ip}`, "submission", 15 * MINUTE, configured("IP_SUBMISSIONS_15M", 40)),
    rule(`ip:${ip}`, "submission", DAY, configured("IP_SUBMISSIONS_DAY", 200)),
   ]); } catch (error) {
     if (error instanceof QuoteBudgetError && error.code === "QUOTE_BUDGET_LIMIT") error.code = "QUOTE_BUDGET_SUBMISSION_LIMIT";
     unavailable(error);
   }
}
export function sendQuoteBudgetError(res: Response, error: unknown) {
  if (!(error instanceof QuoteBudgetError)) return false;
  const retryAfter = error.retryAt ? Math.max(1, Math.ceil((error.retryAt - Date.now()) / 1000)) : undefined;
  const supportReference = res.getHeader("X-Request-ID");
  if (retryAfter) res.set("Retry-After", String(retryAfter));
  logEvent("quote.budget_rejected", { status: error.status, result: "blocked" }, "warn");
  res.status(error.status).set("Cache-Control", "no-store").json({
    code: error.code, retryAt: error.retryAt ? new Date(error.retryAt).toISOString() : undefined,
     supportReference: typeof supportReference === "string" ? supportReference : undefined,
    message: quoteRecoveryMessage(quoteRecoveryKind(error.code), !res.req.get("accept-language")?.startsWith("en"), res.locals.internalQuote === true),
    ...(res.locals.internalQuote ? {} : { contactUrl: "/quote-access", phone: "8009660000" }),
  });
  return true;
}
export async function chargeDraftCreation(req: Request, res: Response) {
  if ((req as any).clerkLocalUserId || !publicQuoteLimitsEnabled()) return;
  try {
  const { visitor, ip } = identities(req, res);
  await ledgerTransaction(tx => reserveBudget(tx, [
    rule(`v:${visitor}`, "draft", 15 * MINUTE, configured("DRAFTS_15M", 10)),
    rule(`v:${visitor}`, "draft", DAY, configured("DRAFTS_DAY", 30)),
    rule(`ip:${ip}`, "draft", 15 * MINUTE, configured("IP_DRAFTS_15M", 80)),
    rule(`ip:${ip}`, "draft", DAY, configured("IP_DRAFTS_DAY", 400)),
   ])); } catch (error) {
     if (error instanceof QuoteBudgetError && error.code === "QUOTE_BUDGET_LIMIT") error.code = "QUOTE_BUDGET_DRAFT_LIMIT";
     unavailable(error);
   }
}
export function meteredQuoteBudget(kind: "chat" | "upload" | "calculation"): RequestHandler {
  return async (req, res, next) => {
    try {
      const internal = await internalQuoteScope(req);
      res.locals.internalQuote = internal;
      const publicIdentity = internal ? undefined : identities(req, res);
      const bytes = Buffer.byteLength(JSON.stringify(req.body || {}));
      if (kind !== "upload" && (bytes > configured("INPUT_BYTES", 96_000) ||
          (req.body?.message?.length || 0) > 8000 ||
          (req.body?.conversationHistory?.length || 0) > 80 ||
          Math.max(req.body?.inventory?.length || 0, req.body?.items?.length || 0, req.body?.inventoryItems?.length || 0) > 500))
        throw new QuoteBudgetError("QUOTE_BUDGET_INPUT", undefined, 413);
      const upload = kind === "upload", calculation = kind === "calculation";
      const lease = randomUUID();
      const rules = [
        rule("global", kind, 15 * MINUTE, configured(`GLOBAL_${kind.toUpperCase()}_15M`, 600), 1, 20),
        rule("global", kind, DAY, configured(`GLOBAL_${kind.toUpperCase()}_DAY`, 6000)),
      ];
      if (calculation) {
        // Route/geocoding and recalculation capacity is independent of AI
        // capacity. Reserve conservative weighted work units, not currency.
        rules.push(
          rule("global", "calculation-spend", DAY, configured("GLOBAL_CALCULATION_SPEND_DAY", 60_000_000), 10_000),
        );
      }
      if (!calculation) {
        // Conservative spend units: reserve worst-case input/output before a
        // provider call, including recovery and upload frame/transcription work.
        // The adapter may attempt both the primary and fallback provider.
        const cost = upload ? 500_000 : 200_000;
        rules.push(
          rule("global", "spend", DAY, configured("GLOBAL_SPEND_DAY", 80_000_000), cost),
          rule("global", "provider", 15 * MINUTE, configured("GLOBAL_REQUESTS_15M", 600), 1, 20),
        );
      }
      if (publicIdentity && publicQuoteLimitsEnabled()) {
        const { visitor, ip } = publicIdentity;
        const requestMax = configured(`${kind.toUpperCase()}_15M`, upload ? 12 : 60);
        rules.push(
          rule(`v:${visitor}`, kind, 15 * MINUTE, requestMax, 1, 2),
          rule(`v:${visitor}`, kind, DAY, configured(`${kind.toUpperCase()}_DAY`, upload ? 24 : 200)),
          rule(`ip:${ip}`, kind, 15 * MINUTE, configured(`IP_${kind.toUpperCase()}_15M`, requestMax * 10), 1, 12),
        );
        if (calculation) rules.push(
          rule(`v:${visitor}`, "calculation-spend", DAY, configured("CALCULATION_SPEND_DAY", 2_000_000), 10_000),
          rule(`ip:${ip}`, "calculation-spend", DAY, configured("IP_CALCULATION_SPEND_DAY", 20_000_000), 10_000),
        );
        else {
          const cost = upload ? 500_000 : 200_000;
          rules.push(
            rule(`v:${visitor}`, "spend", DAY, configured("VISITOR_SPEND_DAY", 8_000_000), cost),
            rule(`ip:${ip}`, "spend", DAY, configured("IP_SPEND_DAY", 40_000_000), cost),
            rule(`v:${visitor}`, "provider", DAY, 1000, 1, 2),
            rule(`ip:${ip}`, "provider", DAY, 10_000, 1, 12),
          );
        }
      }
      if (upload) {
        const length = Number(req.get("content-length"));
        if (!Number.isSafeInteger(length) || length <= 0 || length > 26 * 1024 * 1024)
          throw new QuoteBudgetError("QUOTE_BUDGET_UPLOAD_BYTES", undefined, 413);
        if (publicIdentity && publicQuoteLimitsEnabled()) rules.push(rule(`v:${publicIdentity.visitor}`, "upload-bytes", DAY, configured("UPLOAD_BYTES_DAY", 100 * 1024 * 1024), length));
      }
      await ledgerTransaction(async tx => {
        // Bounded opportunistic retention cleanup. Active ledgers never reset.
        await budgetStage("budget-cleanup", () => tx.execute(sql`DELETE FROM quote_abuse_budgets WHERE key IN
          (SELECT key FROM quote_abuse_budgets WHERE expires_at < now() LIMIT 50)`));
        await reserveBudget(tx, rules, lease);
      });
      // Release only when handler work ends, not on browser disconnect.
      res.once("finish", () => { void releaseLease(rules, lease); });
      (res.locals as any).releaseQuoteBudget = () => releaseLease(rules, lease);
      next();
    } catch (error) {
      if (sendQuoteBudgetError(res, error)) return;
      try { unavailable(error); }
      catch (classified) { sendQuoteBudgetError(res, classified); }
    }
  };
}
async function releaseLease(rules: Rule[], lease: string) {
  try {
    await ledgerTransaction(async tx => {
      for (const key of [...new Set(rules.filter(r => r.concurrency).map(r => r.key))].sort()) {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 27))`);
        await tx.execute(sql`UPDATE quote_abuse_budgets SET state=jsonb_set(state,'{leases}', (state->'leases') - ${lease}) WHERE key=${key}`);
      }
    });
  } catch (error) { logEvent("quote.budget_unavailable", {
     ...budgetFailureMetadata(error), stage: "budget-release", status: 503, result: "failed",
   }, "warn"); }
}

/** Caps every provider attempt, including Clara's evidence-based recovery and
 * video frame calls. Admission reserved this entire ceiling beforehand. */
export function boundedQuoteAi(client: ReturnType<typeof createAiClient>, upload = false) {
  let used = 0, calls = 0;
  const started = Date.now();
  return { chat: { completions: { create: async (request: Parameters<typeof client.chat.completions.create>[0]) => {
    let textBytes = 0, images = 0;
    for (const message of request.messages) {
      if (typeof message.content === "string") textBytes += Buffer.byteLength(message.content);
      else for (const part of message.content) {
        if (part.type === "text") textBytes += Buffer.byteLength(part.text);
        else images++;
      }
    }
    const output = Math.min(request.max_tokens || 2048, upload ? 16_000 : 4096);
    used += textBytes + images * 8192 + output;
    calls++;
    if (Date.now() - started > 8 * MINUTE || textBytes > 64_000 || images > 10 ||
        calls > (upload ? 12 : 2) || used > (upload ? 250_000 : 100_000))
      throw new QuoteBudgetError("QUOTE_BUDGET_INPUT", undefined, 413);
    return client.chat.completions.create({ ...request, max_tokens: output });
  } } } };
}

/** Invoke only AFTER the calculation route has checked current quote access.
 * Cache only that route's numeric/public estimate response, never prompts,
 * inventory, contacts, or private quote records. Same visitor, account, draft,
 * and exact input required. In-flight duplicates do not start another route API.
 */
export async function reuseQuoteCalculation(req: Request, res: Response, pricingSnapshot?: unknown): Promise<boolean> {
  if (!req.body.quoteId || typeof req.body.quoteSessionId !== "string") return false;
  const internal = await internalQuoteScope(req);
  const visitor = internal ? "internal" : anonymousVisitor(req, res);
  // Retire pre-contract entries that could contain default/stored distances.
  // Fingerprint the actual resolved inputs, not a process-local revision: saves
  // on another instance must also retire the old one-minute estimate.
  const key = digest(`reuse:configured-category-load:v4:${visitor}:${(req as any).clerkLocalUserId || "guest"}:${JSON.stringify(req.body)}:${JSON.stringify(pricingSnapshot)}`);
  const now = Date.now();
   const cached = await budgetStage("budget-reuse", () => ledgerTransaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 27))`);
    const result = await tx.execute(sql`SELECT state FROM quote_abuse_budgets WHERE key=${key} AND expires_at > now()`);
    const previous = result.rows[0]?.state;
    if (previous?.response) return previous.response;
    if (previous?.pending) throw new QuoteBudgetError("QUOTE_BUDGET_BUSY", now + 2000);
    await tx.execute(sql`INSERT INTO quote_abuse_budgets(key,state,expires_at)
      VALUES (${key},'{"pending":true}'::jsonb,${new Date(now + MINUTE)})
      ON CONFLICT(key) DO UPDATE SET state=excluded.state, expires_at=excluded.expires_at`);
    return null;
   })).catch(unavailable);
  if (cached) { res.json(cached); return true; }
  const original = res.json.bind(res);
  res.json = (body: any) => {
    if (res.statusCode !== 200) {
       void budgetStage("budget-reuse", () => ledgerTransaction(tx => tx.execute(sql`DELETE FROM quote_abuse_budgets WHERE key=${key}`))).catch(error => {
         logEvent("quote.budget_unavailable", { ...budgetFailureMetadata(error), status: 503, result: "failed" }, "warn");
       });
      return original(body);
    }
     void budgetStage("budget-reuse", () => ledgerTransaction(tx => tx.execute(sql`UPDATE quote_abuse_budgets
      SET state=${JSON.stringify({ response: body })}::jsonb, expires_at=${new Date(Date.now() + MINUTE)}
       WHERE key=${key}`))).catch(error => {
         logEvent("quote.budget_unavailable", { ...budgetFailureMetadata(error), status: 503, result: "failed" }, "warn");
       }).finally(() => original(body));
    return res;
  };
  return false;
}
