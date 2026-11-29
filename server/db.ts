import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from "@shared/schema";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";
import { quoteAuditContext } from "./quoteAuditContext";
import { hasQuoteWriteScope } from "./quotePersistenceContext";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import type { Request } from "express";
import { cityGeneralPricingSchema, cityTruckPricingSchema, cityTruckActivationSchema } from "@shared/cityPricing";
import { and, eq, sql } from "drizzle-orm";
import { safeWebsiteView } from "@shared/websiteAnalytics";
import { canonicalWebsiteEvidence } from "./services/campaignEvidence";
import type { CampaignEvidence } from "@shared/campaignAttribution";
import { logEvent } from "./privateLogging";

// node:test sets NODE_TEST_CONTEXT in workers, including direct tsx --test runs.
// Never let a test silently inherit the restored application's database.
if (process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === "test" ||
    process.argv.some(arg => /\.test\.[cm]?[jt]sx?$/.test(arg))) {
  assertIsolatedTestTarget(process.env);
}

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

// Every pool in this process must use the same startup-selected target.
const connectionString = process.env.DATABASE_URL;
// Opaque process-local reference for this startup-selected database. It is not
// derived from the URL, credentials, host, database name or business data.
export const databaseTargetReference = randomUUID();

// The SQL role-authority helper is installed by a separately approved migration;
// Publish never installs functions. Where it is missing, the request has already
// passed the application's current-role check (authMiddleware) and writes proceed
// under that check, as they did before the helper existed. Calling a missing
// helper would fail every staff save with SQLSTATE 42883.
export const PLATFORM_AUTHORITY_INSTALLED_SQL =
  "select to_regprocedure('public.platform_lock_authority(text,text,text[])') is not null as installed";
// The general pool saves normally on the existing platform. Who may change what
// is decided by app roles, permissions, ownership checks and database guards,
// not by forcing this connection read-only. MIGRATION_MODE only pauses outbound
// services (email, WhatsApp, payments, CRM, background delivery).
export const pool = new Pool({
  connectionString,
  connectionTimeoutMillis: 10_000,
  statement_timeout: 15_000,
  ...(process.env.NODE_ENV === "test" ? { idleTimeoutMillis: 100 } : {}),
});
// pg emits 'error' when an idle connection is reset. Without a listener,
// EventEmitter turns that recoverable pool event into an uncaught exception and
// terminates the whole server, interrupting unrelated authentication requests.
// pg removes the broken idle client itself; never log its raw error or retry
// an in-flight query here.
pool.on("error", error => {
  logEvent("database.pool_idle_error", { error }, "warn");
});
// Attach request identity to a transaction, not to a pooled session. Never put
// request data/credentials in SQL text or leave identity on a reused connection.
function attachQuoteAuditContext(targetPool: Pool) {
targetPool.on("connect", client => {
  const query = client.query.bind(client) as any;
  let inTransaction = false;
  let transactionAuthorizationPending = false;
  let transactionAudit: ReturnType<typeof quoteAuditContext.getStore>;
  (client as any).query = (config: any, ...args: any[]) => {
    const text = typeof config === "string" ? config : config?.text;
    const context = quoteAuditContext.getStore();
    const callback = typeof args.at(-1) === "function" ? args.pop() : null;
    const run = async () => {
      const authorize = async (audit = context) => {
        if (audit?.actorId && audit.platformRequirements?.size) {
          // Installed guard resolves and locks the current account, selected
          // assignment and stored role until commit. Gate-time reads are not a
          // permission lease. Without it, the application check stands alone.
          // Checked per transaction so a later approved installation applies.
          const installed = await query(PLATFORM_AUTHORITY_INSTALLED_SQL);
          if (installed.rows[0]?.installed === true) await query("select platform_lock_authority($1, $2, $3::text[])",
            [audit.actorId, audit.platformRole ?? null, [...audit.platformRequirements]]);
        }
      };
      if (/^begin\b/i.test(text || "")) {
        const result = await query(config, ...args);
        inTransaction = true;
        transactionAudit = context;
        transactionAuthorizationPending = true;
        return result;
      }
      if (/^(commit|rollback)\b/i.test(text || "")) {
        try { return await query(config, ...args); } finally {
          inTransaction = false; transactionAuthorizationPending = false; transactionAudit = undefined;
        }
      }
      if (inTransaction && transactionAuthorizationPending) {
        transactionAuthorizationPending = false;
        if (transactionAudit) {
          await query("select set_config('app.quote_actor', $1, true), set_config('app.platform_role', $2, true)",
            [transactionAudit.actorId || "", transactionAudit.platformRole || ""]);
          const mode = await query("select current_setting('transaction_read_only') AS read_only");
          if (mode.rows[0]?.read_only === "off") await authorize(transactionAudit);
        }
      }
      if (context && !inTransaction && /^\s*(insert|update|delete)\b/i.test(text || "")) {
        await query("begin");
        try {
          await query("select set_config('app.quote_actor', $1, true)", [context.actorId || ""]);
          await query("select set_config('app.platform_role', $1, true)", [context.platformRole || ""]);
          await authorize();
          const result = await query(config, ...args);
          await query("commit");
          return result;
        } catch (error) {
          await query("rollback");
          throw error;
        }
      }
      return query(config, ...args);
    };
    if (callback) { run().then(result => callback(null, result), error => callback(error)); return; }
    return run();
  };
});
}
attachQuoteAuditContext(pool);
/** Drizzle's BEGIN runs before its release/finally block. Policy rejection must
 * happen inside that block, but still before any command callback or side effect. */
function auditedDatabase(client: Pool) {
  const database = drizzle({ client, schema });
  return new Proxy(database, {
    get(target, property, receiver) {
      if (property === "transaction") {
        return (work: Parameters<typeof database.transaction>[0],
          options?: Parameters<typeof database.transaction>[1]) =>
          target.transaction(async tx => {
            if (quoteAuditContext.getStore()) await tx.execute(sql`SELECT 1`);
            return work(tx);
          }, options);
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
const generalDb = auditedDatabase(pool);
const transactionContext = new AsyncLocalStorage<{ database: typeof generalDb; active: boolean }>();
/** Reuse the current request's transaction in storage helpers, without granting
 * any additional write capability or selecting a different connection pool. */
export function inDatabaseTransaction<T>(work: () => Promise<T>): Promise<T> {
  return db.transaction(tx => {
    const scope = { database: tx as unknown as typeof generalDb, active: true };
    return transactionContext.run(scope, work).finally(() => { scope.active = false; });
  });
}
let quotePool: Pool | undefined;
let quoteDb: typeof generalDb | undefined;
let reviewPool: Pool | undefined;
let reviewDb: typeof generalDb | undefined;
function getQuoteDatabase(): typeof generalDb {
  if (!quoteDb) {
    quotePool = new Pool({
      connectionString, max: 4,
      connectionTimeoutMillis: 10_000, statement_timeout: 15_000,
      ...(process.env.NODE_ENV === "test" ? { idleTimeoutMillis: 100 } : {}),
    });
    attachQuoteAuditContext(quotePool);
    quoteDb = auditedDatabase(quotePool);
  }
  return quoteDb;
}
/** Read-only inspection of the dedicated writer; never enters a write scope. */
export async function inspectQuoteWriterReadiness() {
  const result = await getQuoteDatabase().execute(
    (await import("drizzle-orm")).sql`SELECT current_setting('transaction_read_only')='off' AS writable`);
  return result.rows[0]?.writable === true;
}
/** Inspect the selected writer without entering or granting a request write scope. */
export async function inspectQuoteWriter<T>(inspect: (database: typeof generalDb) => Promise<T>): Promise<T> {
  return inspect(getQuoteDatabase());
}
/** Only authenticated lifecycle and version-bound review/preparation commands use this transaction. It never
 * grants ambient access to the capture writer or changes the general pool. */
export function inQuoteCommercialTransaction<T>(
  work: (tx: Parameters<Parameters<typeof generalDb.transaction>[0]>[0]) => Promise<T>,
): Promise<T> {
  if (!reviewDb) {
    reviewPool = new Pool({
      connectionString, max: 2,
      connectionTimeoutMillis: 10_000, statement_timeout: 15_000,
      ...(process.env.NODE_ENV === "test" ? { idleTimeoutMillis: 100 } : {}),
    });
    attachQuoteAuditContext(reviewPool);
    reviewDb = auditedDatabase(reviewPool);
  }
  return reviewDb.transaction(work);
}
// Existing services continue to use db; only an approved, active quote request
// selects the dedicated quote writer (with its own readiness checks).
export const db: typeof generalDb = new Proxy(generalDb, {
  get(target, property) {
    const transaction = transactionContext.getStore();
    const selected = transaction?.active ? transaction.database : (hasQuoteWriteScope() ? getQuoteDatabase() : target);
    const value = Reflect.get(selected, property);
    return typeof value === "function" ? value.bind(selected) : value;
  },
});
export async function closeQuoteDatabase() {
  await quotePool?.end();
  await reviewPool?.end();
  quotePool = undefined;
  quoteDb = undefined;
  reviewPool = undefined;
  reviewDb = undefined;
}

// In-place Clerk provisioning keeps its own narrowly used connection pool. It
// predates the writable general pool and is retained for account operations.
let accountPool: Pool | undefined;
let accountDb: typeof db | undefined;
export function getAccountDatabase(): typeof db {
  if (process.env.CLERK_ACCOUNT_MODE !== "existing-platform") return db;
  if (!accountDb) {
    accountPool = new Pool({
      connectionString,
      connectionTimeoutMillis: 10_000, statement_timeout: 15_000,
      ...(process.env.NODE_ENV === "test" ? { idleTimeoutMillis: 100 } : {}),
    });
    accountDb = drizzle({ client: accountPool, schema });
  }
  return accountDb;
}
export async function closeAccountDatabase() {
  await accountPool?.end();
  accountPool = undefined;
  accountDb = undefined;
}

// This pool is never selected by `db`, exposed to callbacks, or installed in
// AsyncLocalStorage. Only these two allowlisted commands can use it.
let pricingPool: Pool | undefined;
export async function persistCityPricing(req: Request, cityId: string,
  command: "general" | "truck" | "activation", payload: unknown) {
  const { getCallerUserId, getPlatformAdminAccess } = await import("./authMiddleware");
  const actorId = getCallerUserId(req);
  if (!actorId) throw Object.assign(new Error("Authentication required"), { status: 401 });
  const access = await getPlatformAdminAccess(actorId, (req as any).session?.activePlatformRole);
  // Preserve the existing city-route Settings authorization, including selected role.
  if (!access.effectivePermissions.includes("*") &&
      !(access.effectivePermissions.includes("module:settings") && access.effectivePermissions.includes("action:settings:manage")))
    throw Object.assign(new Error("This workspace role cannot edit city pricing"), { status: 403 });
  const general = command === "general" ? cityGeneralPricingSchema.parse(payload) : undefined;
  const truck = command === "truck" ? cityTruckPricingSchema.parse(payload) : undefined;
  const activation = command === "activation" ? cityTruckActivationSchema.parse(payload) : undefined;
  if (!general && !truck && !activation) throw new Error("Invalid pricing command");
  pricingPool ??= new Pool({ connectionString, max: 2, connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000, ...(process.env.NODE_ENV === "test" ? { idleTimeoutMillis: 100 } : {}) });
  // No general writer handle escapes, even if code retains the returned result.
  const writer = drizzle({ client: pricingPool, schema });
  return writer.transaction(async tx => {
    if (activation) {
      const { resolvePlatformContext } = await import("./platformAccessPolicy");
      const [actor] = await tx.select({ isActive: schema.users.isActive }).from(schema.users)
        .where(eq(schema.users.id, actorId)).for("share");
      const current = await resolvePlatformContext(actorId, (req as any).session?.activePlatformRole, tx);
      const permissions = current.access.effectivePermissions;
      if (!actor?.isActive || !(permissions.includes("*") ||
        permissions.includes("module:settings") && permissions.includes("action:settings:manage")))
        throw Object.assign(new Error("This workspace role cannot edit city pricing"), { status: 403 });
    }
    const installed = await tx.execute(sql.raw(PLATFORM_AUTHORITY_INSTALLED_SQL));
    if (installed.rows[0]?.installed === true) await tx.execute(sql`select platform_lock_authority(${actorId},
      ${(req as any).session?.activePlatformRole || null}, ARRAY['module:settings','action:settings:manage']::text[])`);
    await tx.execute(sql`select set_config('app.quote_actor', ${actorId}, true)`);
    const [city] = await tx.select({ id: schema.cities.id }).from(schema.cities)
      .where(eq(schema.cities.id, cityId)).for("update");
    if (!city) throw Object.assign(new Error("Ciudad no encontrada."), { status: 404 });
    let saved;
    if (general) {
      [saved] = await tx.update(schema.cities).set({ ...general, updatedAt: new Date() })
        .where(eq(schema.cities.id, cityId)).returning();
    } else if (truck) {
      const [type] = await tx.select({ id: schema.truckTypes.id }).from(schema.truckTypes)
        .where(eq(schema.truckTypes.id, truck.truckTypeId));
      if (!type) throw Object.assign(new Error("Tipo de camión no encontrado."), { status: 404 });
      // The city row lock serializes concurrent upserts without requiring a
      // schema change on the restored target.
      const [existing] = await tx.select({ id: schema.cityTruckPricing.id }).from(schema.cityTruckPricing)
        .where(and(eq(schema.cityTruckPricing.cityId, cityId), eq(schema.cityTruckPricing.truckTypeId, truck.truckTypeId)));
      if (existing) {
        [saved] = await tx.update(schema.cityTruckPricing).set({ ...truck, updatedAt: new Date() })
          .where(eq(schema.cityTruckPricing.id, existing.id)).returning();
      } else {
        [saved] = await tx.insert(schema.cityTruckPricing).values({ cityId, ...truck, quotingEnabled: false }).returning();
      }
    } else if (activation) {
      const rates = await tx.select().from(schema.cityTruckPricing).where(eq(schema.cityTruckPricing.cityId, cityId));
      // Lock shared catalog definitions while validating the global gate.
      const catalog = await tx.select().from(schema.truckTypes).for("share");
      const changes: typeof activation.selections = [];
      for (const selection of activation.selections) {
        const type = catalog.find(row => row.id === selection.truckTypeId);
        const rate = rates.find(row => row.truckTypeId === selection.truckTypeId);
        if (!type || !rate) throw Object.assign(new Error("Configura los precios de este camión antes de activarlo."), { status: 409 });
        if (selection.quotingEnabled && !type.isActive && rate.quotingEnabled !== true)
          throw Object.assign(new Error("Este camión está desactivado en el catálogo global."), { status: 409 });
        if (rate.quotingEnabled !== selection.quotingEnabled) changes.push(selection);
      }
      // Validate the whole command before updating; repeats are audit-free no-ops.
      if (!changes.length) return rates;
      for (const selection of changes) await tx.update(schema.cityTruckPricing)
        .set({ quotingEnabled: selection.quotingEnabled, updatedAt: new Date() })
        .where(and(eq(schema.cityTruckPricing.cityId, cityId), eq(schema.cityTruckPricing.truckTypeId, selection.truckTypeId)));
      saved = await tx.select().from(schema.cityTruckPricing).where(eq(schema.cityTruckPricing.cityId, cityId));
    }
    await tx.insert(schema.activityLogs).values({ userId: actorId, actorRole: access.activePlatformRole,
      action: "pricing.city_updated", entityType: "city", entityId: cityId,
       details: { command, fields: Object.keys(general || truck || activation!), ...(truck ? { truckTypeId: truck.truckTypeId } : {}),
         ...(activation ? { selections: activation.selections } : {}) } });
    return saved;
  });
}
export async function closePricingDatabase() {
  await pricingPool?.end();
  pricingPool = undefined;
}

// Blog removal authority never selects `db`, exposes a writer, accepts content
// payloads, or borrows another feature's persistence scope.
let blogActionPool: Pool | undefined;
export async function persistBlogRemoval(req: Request, id: string, command: "unpublish" | "delete") {
  const { getCallerUserId } = await import("./authMiddleware");
  const { resolvePlatformContext } = await import("./platformAccessPolicy");
  const { PLATFORM_ADMIN_ROLE_VALUES } = await import("@shared/platformAdmin");
  const actorId = getCallerUserId(req);
  if (!actorId) throw Object.assign(new Error("Authentication required"), { status: 401 });
  if (command !== "unpublish" && command !== "delete")
    throw Object.assign(new Error("Invalid blog command"), { status: 400 });
  blogActionPool ??= new Pool({ connectionString, max: 2, connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000, ...(process.env.NODE_ENV === "test" ? { idleTimeoutMillis: 100 } : {}) });
  const writer = drizzle({ client: blogActionPool, schema });
  return writer.transaction(async tx => {
    const [actor] = await tx.select({ isActive: schema.users.isActive }).from(schema.users)
      .where(eq(schema.users.id, actorId)).for("share");
    const { access } = await resolvePlatformContext(actorId, (req as any).session?.activePlatformRole, tx);
    if (!actor?.isActive || !(access.effectivePermissions.includes("*") ||
      access.effectivePermissions.includes("module:marketing") && access.effectivePermissions.includes("action:marketing:manage")))
      throw Object.assign(new Error("Marketing access required"), { status: 403 });
    const [existing] = await tx.select().from(schema.blogPosts).where(eq(schema.blogPosts.id, id)).for("update");
    if (!existing) throw Object.assign(new Error("Blog post not found"), { status: 404 });
    // Repeated unpublish requests are a no-op, not another audit event.
    if (command === "unpublish" && existing.status === "draft") return existing;
    const [saved] = command === "delete"
      ? await tx.delete(schema.blogPosts).where(eq(schema.blogPosts.id, id)).returning()
      : await tx.update(schema.blogPosts).set({ status: "draft", updatedBy: actorId, updatedAt: new Date() })
        .where(eq(schema.blogPosts.id, id)).returning();
    await tx.insert(schema.activityLogs).values({ userId: actorId, actorRole: access.activePlatformRole,
      action: command === "delete" ? "blog.deleted" : "blog.unpublished",
      entityType: "blog_post", entityId: id,
      details: { title: existing.titleEs, slug: existing.slug, previousStatus: existing.status } });
    return saved;
  });
}
export async function closeBlogActionDatabase() {
  await blogActionPool?.end();
  blogActionPool = undefined;
}

// The page-view writer keeps its own read-only-by-default pool: each command
// opts into a transaction-local READ WRITE and inserts validated telemetry rows only. No writer, SQL callback or
// ambient scope escapes this module. Never install schema here.
// Collection is on unless explicitly switched off. The retired
// WEBSITE_TELEMETRY_APPROVAL fingerprint is intentionally ignored.
let telemetryPool: Pool | undefined;
function telemetryDatabase() {
  telemetryPool ??= new Pool({ connectionString, max: 2, connectionTimeoutMillis: 2000,
    statement_timeout: 3000, idleTimeoutMillis: 1000, options: "-c default_transaction_read_only=on" });
  return drizzle({ client: telemetryPool, schema });
}
export function websiteTelemetryDisabled() {
  return /^(true|1|yes|on)$/i.test(process.env.WEBSITE_TELEMETRY_DISABLED?.trim() ?? "");
}
function telemetryWriter() {
  if (websiteTelemetryDisabled())
    throw Object.assign(new Error("Telemetry disabled"), { code: "TELEMETRY_DISABLED" });
  return telemetryDatabase();
}
/** Switch-independent, read-only inspection of the startup-selected telemetry
 * target. No write scope, callback, SQL text, connection URL or rows escape. */
export async function inspectWebsiteTelemetryStorage() {
  await telemetryDatabase().transaction(async tx => {
    await tx.execute(sql`set transaction read only`);
    // Include id: first-touch ordering depends on it even though reports do not.
    await tx.execute(sql`select id, page_path, locale, session_id, source_type, utm_source,
      utm_medium, utm_campaign, referrer_url, created_at from marketing_page_views limit 0`);
    const result = await tx.execute(sql`select
      has_table_privilege(current_user, 'marketing_page_views', 'INSERT') as insert_allowed,
      has_table_privilege(current_user, 'marketing_page_views', 'SELECT') as select_allowed,
      pg_is_in_recovery() as replica`);
    if (!result.rows[0]?.insert_allowed || !result.rows[0]?.select_allowed)
      throw Object.assign(new Error("Telemetry permission unavailable"), { code: "42501" });
    if (result.rows[0]?.replica)
      throw Object.assign(new Error("Telemetry read only"), { code: "25006" });
  });
}
export async function inspectWebsiteTelemetryWriter() {
  // READ WRITE is transaction-local, not a global or pooled-session release.
  return telemetryWriter().transaction(async tx => {
    await tx.execute(sql`set transaction read write`);
    await tx.execute(sql`select page_path, locale, session_id, source_type, utm_source,
      utm_medium, utm_campaign, referrer_url, created_at from marketing_page_views limit 0`);
    const result = await tx.execute(sql`select
      has_table_privilege(current_user, 'marketing_page_views', 'INSERT') as insert_allowed,
      has_table_privilege(current_user, 'marketing_page_views', 'SELECT') as select_allowed,
      current_setting('transaction_read_only') = 'off' as writable`);
    if (!result.rows[0]?.insert_allowed || !result.rows[0]?.select_allowed)
      throw Object.assign(new Error("Telemetry permission unavailable"), { code: "42501" });
    if (!result.rows[0]?.writable)
      throw Object.assign(new Error("Telemetry read only"), { code: "25006" });
  });
}
export async function persistWebsitePageView(payload: unknown, ownHosts: string[]) {
  // Revalidate at the persistence boundary; callers cannot supply stored fields.
  const view = safeWebsiteView(payload, ownHosts);
  if (!view) throw new Error("Invalid telemetry command");
  const environment = process.env.REPLIT_DEPLOYMENT === "1" ? "published" : "preview";
  const sessionId = view.sessionId
    ? createHash("sha256").update(`website:v1:${environment}:${view.sessionId}`).digest("hex") : null;
  await telemetryWriter().transaction(async tx => {
    await tx.execute(sql`set transaction read write`);
    await tx.execute(sql`set local lock_timeout = '1500ms'`);
    if (sessionId) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${sessionId}))`);
    const prior = sessionId ? await tx.execute(sql`SELECT to_jsonb(v)->'campaign_evidence' AS evidence
      FROM marketing_page_views v WHERE session_id=${sessionId}
      AND to_jsonb(v)->'campaign_evidence'->>'status'='recorded'
      ORDER BY created_at DESC,id DESC LIMIT 1`) : { rows: [] };
    const campaign = canonicalWebsiteEvidence((payload as Record<string, unknown>).campaignEvidence,
      view.sessionId, prior.rows[0]?.evidence as CampaignEvidence | undefined);
    const contactEvent = (payload as Record<string, unknown>).contactEvent;
    if (contactEvent !== undefined) {
      if (!["whatsapp", "phone", "email"].includes(contactEvent as string)) throw new Error("Invalid contact event");
      await tx.execute(sql`INSERT INTO campaign_contact_events(environment,event,evidence)
        VALUES (${environment},${contactEvent as string},${JSON.stringify(campaign)}::jsonb)`);
      return;
    }
    const [first] = sessionId ? await tx.select({
      sourceType: schema.marketingPageViews.sourceType, utmSource: schema.marketingPageViews.utmSource,
      utmMedium: schema.marketingPageViews.utmMedium, utmCampaign: schema.marketingPageViews.utmCampaign,
      referrerUrl: schema.marketingPageViews.referrerUrl,
    }).from(schema.marketingPageViews).where(eq(schema.marketingPageViews.sessionId, sessionId))
      .orderBy(schema.marketingPageViews.createdAt, schema.marketingPageViews.id).limit(1) : [];
    const [inserted] = await tx.insert(schema.marketingPageViews).values({
      pagePath: view.pagePath, locale: view.locale, sessionId,
      sourceType: first?.sourceType || `website:v1:${environment}:${view.channel}`,
      utmSource: first ? first.utmSource : view.utmSource,
      utmMedium: first ? first.utmMedium : view.utmMedium,
      utmCampaign: first ? first.utmCampaign : view.utmCampaign,
      utmContent: view.utmContent, utmTerm: view.utmTerm,
      referrerUrl: first ? first.referrerUrl : view.referrerUrl,
    }).returning({ id: schema.marketingPageViews.id });
    await tx.execute(sql`SAVEPOINT optional_campaign_view`);
    try {
      await tx.execute(sql`UPDATE marketing_page_views SET campaign_evidence=${JSON.stringify(campaign)}::jsonb
        WHERE id=${inserted.id}`);
      await tx.execute(sql`RELEASE SAVEPOINT optional_campaign_view`);
    } catch {
      await tx.execute(sql`ROLLBACK TO SAVEPOINT optional_campaign_view`);
      await tx.execute(sql`RELEASE SAVEPOINT optional_campaign_view`);
    }
  });
}
export async function closeWebsiteTelemetryDatabase() {
  await telemetryPool?.end();
  telemetryPool = undefined;
}
