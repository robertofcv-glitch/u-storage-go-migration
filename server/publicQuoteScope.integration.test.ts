import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import rateLimit from "express-rate-limit";
import { createServer } from "node:http";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { users, userRoles, platformRoles, platformRoleModules } from "@shared/schema";
import { chargeDraftCreation, chargeGuestSubmission, meteredQuoteBudget, sendQuoteBudgetError } from "./services/quoteAbuseBudgets";
import { publicQuoteLimitsEnabled } from "./services/publicQuoteLimits";

test.after(() => pool.end());
test("trusted staff scope separates all metered families from public browser/IP budgets and retains global safety", async () => {
  process.env.SESSION_SECRET = "synthetic_scope_secret";
  for (const kind of ["CHAT", "UPLOAD", "CALCULATION"]) {
    process.env[`QUOTE_BUDGET_${kind}_15M`] = "1";
    process.env[`QUOTE_BUDGET_IP_${kind}_15M`] = "1";
  }
  process.env.QUOTE_BUDGET_DRAFTS_15M = "1";
  process.env.QUOTE_BUDGET_SUBMISSIONS_15M = "1";
  const [staff] = await db.insert(users).values({ email: "scope-staff@example.test", fullName: "Synthetic staff" }).returning();
  const [customer] = await db.insert(users).values({ email: "scope-client@example.test", fullName: "Synthetic client" }).returning();
  const [role] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "commercial"));
  assert.ok(role);
  await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:quotes" }).onConflictDoNothing();
  await db.insert(userRoles).values({ userId: staff.id, role: "commercial", isActive: true });
  const app = express(); app.use(express.json({ limit: "2mb" }));
  // Synthetic authentication fixture only; production resolves this with Clerk.
  app.use((req, _res, next) => {
    if (req.get("fixture-actor") === "staff") (req as any).clerkLocalUserId = staff.id;
    if (req.get("fixture-actor") === "client") (req as any).clerkLocalUserId = customer.id;
    (req as any).session = { activePlatformRole: req.get("fixture-role") || "commercial" };
    next();
  });
  let work = 0;
  for (const kind of ["chat", "upload", "calculation"] as const)
    app.post(`/${kind}`, meteredQuoteBudget(kind), (_req, res) => { work++; res.json({ ok: true, internal: res.locals.internalQuote }); });
  app.post("/transport", rateLimit({ windowMs: 60_000, limit: 1,
    skip: () => !publicQuoteLimitsEnabled() }), (_req, res) => res.json({ ok: true }));
  app.post("/login-guard", rateLimit({ windowMs: 60_000, limit: 1 }),
    (_req, res) => res.json({ ok: true }));
  for (const kind of ["draft", "submission"])
    app.post(`/${kind}`, async (req, res) => {
      try {
        if (kind === "draft") await chargeDraftCreation(req, res);
        else await db.transaction(tx => chargeGuestSubmission(tx, req, res));
        res.json({ ok: true });
      } catch (error) { if (!sendQuoteBudgetError(res, error)) throw error; }
    });
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  let cookie = "";
  const send = async (kind: string, actor = "", extra: Record<string, string> = {}, body: any = {}) => {
    const res = await fetch(`http://127.0.0.1:${address.port}/${kind}`, {
      method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, "fixture-actor": actor, ...extra },
      body: JSON.stringify(body),
    });
    const visitor = res.headers.getSetCookie().find(c => c.startsWith("usg_visitor="));
    if (visitor) cookie = visitor.split(";")[0];
    return res;
  };
  try {
    for (const kind of ["chat", "upload", "calculation"]) {
      // Internal first must not consume the public allowance on the same IP.
      assert.equal((await send(kind, "staff")).status, 200);
      if (kind === "chat") assert.equal(cookie, "", "internal admission never mints a public visitor cookie");
      assert.equal((await send(kind)).status, 200);
      const before = work;
      const rejected = await send(kind, "", { Origin: "https://example.test/admin", Referer: "https://example.test/admin", "x-internal-quote": "true" },
        { internal: true, role: "super_admin", assistedMode: true });
      assert.equal(rejected.status, 429);
      assert.equal(work, before);
      assert.equal((await send(kind, "client")).status, 429, "customer sign-in is not staff authority");
      assert.equal((await send(kind, "staff", { "fixture-role": "accounting" })).status, 429, "unassigned role never grants scope");
      assert.equal((await send(kind, "staff")).status, 200, "staff shares exhausted browser and IP");
      process.env[`QUOTE_BUDGET_GLOBAL_${kind.toUpperCase()}_15M`] = "3";
      const beforeSafety = work;
      const ceiling = await send(kind, "staff");
      assert.equal(ceiling.status, 429);
      const data = await ceiling.json();
      assert.equal(data.code, "QUOTE_BUDGET_SAFETY");
      assert.equal(data.phone, undefined);
      assert.doesNotMatch(data.message, /800|límite de cotizaciones/);
      assert.equal(work, beforeSafety, "global ceilings suppress provider work for staff too");
    }
    const input = await send("chat", "staff", {}, { message: "x".repeat(8001) });
    assert.equal(input.status, 413);
    for (const kind of ["draft", "submission"]) {
      assert.equal((await send(kind)).status, 200);
      const response = await send(kind);
      assert.equal(response.status, 429);
      assert.match((await response.json()).message, /Con mucho gusto/);
      for (const actor of ["client", "staff"])
        for (let i = 0; i < 2; i++) assert.equal((await send(kind, actor)).status, 200, "existing signed-in persistence policy remains unchanged");
    }
    assert.equal((await send("transport")).status, 200);
    assert.equal((await send("transport")).status, 429);
    process.env.PUBLIC_QUOTE_LIMITS_ENABLED = "false";
    assert.equal(publicQuoteLimitsEnabled(), false);
    for (const kind of ["CHAT", "UPLOAD", "CALCULATION"])
      process.env[`QUOTE_BUDGET_GLOBAL_${kind}_15M`] = "100";
    process.env.QUOTE_BUDGET_UPLOAD_BYTES_DAY = "1";
    process.env.QUOTE_BUDGET_CALCULATION_SPEND_DAY = "1";
    for (const kind of ["chat", "upload", "calculation", "draft", "submission", "transport"]) {
      for (let i = 0; i < 3; i++) {
        const response = await send(kind);
        assert.equal(response.status, 200, `${kind}: exhausted public allowances pause without clearing ledgers`);
        if (["chat", "upload", "calculation"].includes(kind))
          assert.equal((await response.json()).internal, false, "testing mode never confers internal authority");
      }
    }
    assert.equal((await send("calculation", "client")).status, 200, "ordinary customer testing also skips public quotas");
    assert.equal((await send("login-guard")).status, 200);
    assert.equal((await send("login-guard")).status, 429, "authentication abuse controls remain enforced");
    assert.equal((await send("chat", "", {}, { message: "x".repeat(8001) })).status, 413, "hard input caps stay enforced");
    process.env.QUOTE_BUDGET_GLOBAL_CHAT_15M = "1";
    const safety = await send("chat");
    assert.equal(safety.status, 429);
    assert.equal((await safety.json()).code, "QUOTE_BUDGET_SAFETY", "global provider ceilings remain enforced while paused");
    delete process.env.QUOTE_BUDGET_CALCULATION_SPEND_DAY;
    delete process.env.QUOTE_BUDGET_UPLOAD_BYTES_DAY;
    process.env.PUBLIC_QUOTE_LIMITS_ENABLED = "true";
    for (const kind of ["draft", "submission", "calculation", "transport"])
      assert.equal((await send(kind)).status, 429, `${kind}: existing public windows resume without resetting counters`);
    process.env.PUBLIC_QUOTE_LIMITS_ENABLED = "unexpected";
    assert.equal(publicQuoteLimitsEnabled(), true, "only the exact explicit false value pauses limits");
    delete process.env.PUBLIC_QUOTE_LIMITS_ENABLED;
    assert.equal(publicQuoteLimitsEnabled(), true, "normal protection is the default");
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    delete process.env.PUBLIC_QUOTE_LIMITS_ENABLED;
    for (const key of Object.keys(process.env).filter(k => k.startsWith("QUOTE_BUDGET_"))) delete process.env[key];
  }
});
