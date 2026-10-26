import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { sql } from "drizzle-orm";
import { db, pool } from "./db";
import { anonymousVisitor, boundedQuoteAi, meteredQuoteBudget, QuoteBudgetError, reserveBudget, reuseQuoteCalculation } from "./services/quoteAbuseBudgets";
test.after(async () => { await pool.end(); });

test("durable rolling ledgers: boundaries, rollback, concurrency, restart reuse and no identity disclosure", async () => {
  process.env.SESSION_SECRET = "synthetic_quote_budget_secret";
  // Verify the reviewed additive release SQL, not just ORM fixture export.
  const migration = await readFile("migrations/0066_quote_abuse_budgets.sql", "utf8");
  await pool.query("DROP TABLE quote_abuse_budgets");
  await pool.query(migration); await pool.query(migration);
  const key = randomBytes(32).toString("hex");
  const minute = 60_000, day = 24 * 60 * minute, start = Date.now();
  const rules = [
    { key, window: day, max: 3, cost: 1 },
    { key, window: 15 * minute, max: 2, cost: 1 },
  ];
  const charge = (now: number) => db.transaction(tx => reserveBudget(tx, rules, undefined, now));
  await charge(start); await charge(start + 1);
  await assert.rejects(charge(start + 2), (error: any) =>
    error instanceof QuoteBudgetError && error.retryAt === start + 15 * minute);
  await charge(start + 15 * minute);
  await assert.rejects(charge(start + 30 * minute), (error: any) => error.retryAt === start + day);
  await charge(start + day); // strict rolling expiry, not midnight reset
  await assert.rejects(db.transaction(async tx => { await reserveBudget(tx, [{ key: "b".repeat(64), window: day, max: 1, cost: 1 }]); throw new Error("rollback"); }));
  assert.equal((await db.execute(sql`SELECT key FROM quote_abuse_budgets WHERE key=${"b".repeat(64)}`)).rows.length, 0);
  const concurrentKey = randomBytes(32).toString("hex");
  const results = await Promise.allSettled(Array.from({ length: 16 }, () => db.transaction(tx =>
    reserveBudget(tx, [{ key: concurrentKey, window: day, max: 2, cost: 1 }]))));
  assert.equal(results.filter(r => r.status === "fulfilled").length, 2);
  // Another executor/connection reads exactly the same committed ledger.
  const { Pool } = await import("pg");
  const second = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const read = await second.query("SELECT state FROM quote_abuse_budgets WHERE key=$1", [concurrentKey]);
    assert.equal(read.rows[0].state.events.length, 2);
    const child = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
      import { db, pool } from './server/db.ts';
      import { reserveBudget } from './server/services/quoteAbuseBudgets.ts';
      try {
        await db.transaction(tx => reserveBudget(tx, [{key:${JSON.stringify(concurrentKey)},window:86400000,max:2,cost:1}]));
        process.exitCode=1;
      } catch(error) {
        if(error.code!=='QUOTE_BUDGET_LIMIT') throw error;
        console.log('blocked');
      } finally { await pool.end(); }
    `], { env: process.env, encoding: "utf8" });
    assert.equal(child.trim(), "blocked", "A restarted process cannot reset committed limits");
  } finally { await second.end(); }
});

test("direct metered requests: visitor vs shared IP, concurrency and rejected provider-call suppression", { timeout: 60_000 }, async () => {
  process.env.SESSION_SECRET = "synthetic_quote_budget_secret";
  process.env.QUOTE_BUDGET_CHAT_15M = "2";
  process.env.QUOTE_BUDGET_IP_CHAT_15M = "6";
  const app = express(); app.use(express.json({ limit: "2mb" }));
  app.get("/identity", (req, res) => { anonymousVisitor(req, res); res.json({ ok: true }); });
  let calls = 0;
  const unblocks: Array<() => void> = [];
  let bothStarted!: () => void;
  const started = new Promise<void>(resolve => { bothStarted = resolve; });
  app.post("/chat", meteredQuoteBudget("chat"), async (req, res) => {
    calls++;
    res.json({ ok: true });
  });
  app.post("/calculation", meteredQuoteBudget("calculation"), async (_req, res) => {
    calls++;
    await new Promise<void>(resolve => { unblocks.push(resolve); if (unblocks.length === 2) bothStarted(); });
    res.json({ ok: true });
  });
  app.post("/upload", meteredQuoteBudget("upload"), (_req, res) => { calls++; res.json({ ok: true }); });
  let authorized = true, calculations = 0;
  app.post("/reuse", meteredQuoteBudget("calculation"), async (req, res) => {
    if (!authorized) { res.sendStatus(403); return; }
    if (await reuseQuoteCalculation(req, res)) return;
    calculations++; res.json({ estimatedCost: { low: 1000, high: 1500, currency: "MXN" } });
  });
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const identity = async () => {
    const response = await fetch(`${base}/identity`);
    const cookie = response.headers.get("set-cookie")!;
    assert.match(cookie, /HttpOnly/i); assert.match(cookie, /SameSite=Lax/i);
    return cookie.split(";")[0];
  };
  const send = (cookie: string, data: any = { message: "Chair" }, path = "/chat") => fetch(`${base}${path}`, {
    method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json", "Accept-Language": "en" },
    body: JSON.stringify(data),
  });
  try {
    const first = await identity(), sharedHousehold = await identity();
    assert.notEqual(first, sharedHousehold);
    assert.equal((await send(first)).status, 200);
    assert.equal((await send(first)).status, 200);
    const denied = await send(first, { message: "Chair", quoteSessionId: "forged-new-quote", isAuthenticated: true, visitorId: "forged" });
    assert.equal(denied.status, 429);
    const body = await denied.json();
    assert.ok(body.retryAt); assert.equal(body.phone, "8009660000"); assert.equal(body.contactUrl, "/quote-access");
    assert.doesNotMatch(JSON.stringify(body), /key|sha256|127\.0\.0\.1|attempts|remaining/i);
    assert.equal(calls, 2);
    assert.equal((await send(sharedHousehold)).status, 200, "one household IP is not one visitor");
    const before = calls;
    assert.equal((await send(sharedHousehold, { message: "x".repeat(8001) })).status, 413);
    assert.equal(calls, before);
    assert.equal((await send(await identity(), { conversationHistory: Array.from({ length: 81 }, () => ({})) })).status, 413);
    assert.equal((await send(await identity(), {}, "/upload")).status, 200);
    const bytes = "x".repeat(100_001);
    assert.equal((await send(await identity(), { message: "Chair", ignored: bytes })).status, 413);
    // Clearing/forging the visitor cookie cannot bypass the aggregate safeguard.
    for (let i = 0; i < 3; i++) assert.equal((await send("usg_visitor=forged")).status, 200);
    const count = calls;
    assert.equal((await send(await identity())).status, 429);
    assert.equal(calls, count);
    const concurrentVisitor = await identity();
    const pending = [send(concurrentVisitor, {}, "/calculation"), send(concurrentVisitor, {}, "/calculation")];
    await started;
    const providerCalls = calls;
    assert.equal((await send(concurrentVisitor, {}, "/calculation")).status, 429);
    assert.equal(calls, providerCalls);
    unblocks.forEach(release => release());
    assert.ok((await Promise.all(pending)).every(response => response.status === 200));
    process.env.QUOTE_BUDGET_UPLOAD_BYTES_DAY = "3";
    const uploadVisitor = await identity();
    assert.equal((await send(uploadVisitor, {}, "/upload")).status, 200);
    const uploadCalls = calls;
    assert.equal((await send(uploadVisitor, {}, "/upload")).status, 429);
    assert.equal(calls, uploadCalls);
    const reuseVisitor = await identity();
    const input = { quoteId: "synthetic-draft", quoteSessionId: "qs_synthetic_draft_for_reuse", items: [] };
    const initial = await send(reuseVisitor, input, "/reuse");
    assert.equal(initial.status, 200);
    const cached = await send(reuseVisitor, input, "/reuse");
    assert.equal(cached.status, 200);
    assert.deepEqual(await cached.json(), await initial.json());
    assert.equal(calculations, 1, "Safe exact-input replay must not call the route provider again");
    authorized = false;
    assert.equal((await send(reuseVisitor, input, "/reuse")).status, 403, "Cache never replaces authorization");
    delete process.env.QUOTE_BUDGET_UPLOAD_BYTES_DAY;
    process.env.QUOTE_BUDGET_VISITOR_SPEND_DAY = "500000";
    const spendVisitor = await identity();
    assert.equal((await send(spendVisitor, {}, "/upload")).status, 200);
    const spendCalls = calls;
    assert.equal((await send(spendVisitor, {}, "/upload")).status, 429,
      "Spend allowance is enforced independently of request and byte allowances");
    assert.equal(calls, spendCalls);
  } finally {
    unblocks.forEach(release => release());
    await new Promise<void>(resolve => server.close(() => resolve()));
    delete process.env.QUOTE_BUDGET_CHAT_15M; delete process.env.QUOTE_BUDGET_IP_CHAT_15M;
    delete process.env.QUOTE_BUDGET_UPLOAD_BYTES_DAY;
    delete process.env.QUOTE_BUDGET_VISITOR_SPEND_DAY;
  }
});

test("per-attempt provider ceilings bound output, recovery and cumulative input before transport", async () => {
  let calls = 0;
  const client = { chat: { completions: { create: async (request: any) => {
    calls++; assert.ok(request.max_tokens <= 4096);
    return { choices: [{ message: { role: "assistant" as const, content: "{}" } }], model: "synthetic" };
  } } } };
  const bounded = boundedQuoteAi(client);
  const request = { model: "synthetic", max_tokens: 90_000, messages: [{ role: "user" as const, content: "chair" }] };
  await bounded.chat.completions.create(request); await bounded.chat.completions.create(request);
  await assert.rejects(bounded.chat.completions.create(request), QuoteBudgetError);
  assert.equal(calls, 2);
  await assert.rejects(boundedQuoteAi(client).chat.completions.create({
    ...request, messages: [{ role: "user", content: "x".repeat(64_001) }],
  }), QuoteBudgetError);
  assert.equal(calls, 2);
});
