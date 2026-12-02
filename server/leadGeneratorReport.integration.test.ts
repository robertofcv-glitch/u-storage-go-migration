import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { clerkClient } from "@clerk/express";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { users, quotes, quoteActivityLog, quoteAuditEvents, quoteFinanceEvents, userRoles,
  platformRoles, platformRoleModules, freshLaunchState } from "@shared/schema";
import { leadCohort } from "@shared/leadGeneratorReport";
import { getLeadGeneratorReport } from "./services/leadGeneratorReport";
import { quoteAuditContext } from "./quoteAuditContext";
import { installPrivateConsole, requestLogging } from "./privateLogging";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";

test("aggregate report: independent credit, bounded privacy, selected-role access, missing schema and genuine zero", { timeout: 120_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_lead_report_test_secret";
  const now = new Date(), cohort = leadCohort({}, now), submission = new Date(cohort.start);
  const prerequisiteQuery = sql.raw(await readFile("scripts/inspect-commercial-report-mandatory.sql", "utf8"));
  assert.ok((await db.execute(prerequisiteQuery)).rows.every(row => row.readable === true),
    "owner-run schema-only query matches a ready report target");
  const later = new Date(submission.getTime() + 1000), confirmedAt = new Date(now.getTime() - 1000);
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  await db.insert(users).values([
    { id: "generator", fullName: "Ana Generadora", email: "synthetic-generator@example.test" },
    { id: "closer", fullName: "Beatriz Comercial", email: "synthetic-closer@example.test" },
  ]);
  const base = { fromAddress: "Synthetic private origin", toAddress: "Synthetic private destination", homeSize: "studio",
    serviceMode: "ordinary", contactEmail: "same-customer@example.test", isPartial: false };
  await db.insert(quotes).values([
    { ...base, id: "assisted", quoteOrigin: "assisted", createdByAdminId: "generator", followUpOwnerId: "closer",
      ownerAtConfirmationId: "closer", commercialConfirmedAt: confirmedAt, commercialStage: "cancelled" },
    { ...base, id: "separate-genuine-request", commercialStage: "confirmed", followUpOwnerId: "closer" },
    { ...base, id: "unknown-first", commercialStage: "under_review", followUpOwnerId: "generator",
      finalReview: { administrativeOutcome: { kind: "advanced_with_warnings", target: "confirmed",
        actorId: "closer", recordedAt: confirmedAt.toISOString() } } },
    { ...base, id: "nonstaff", commercialStage: "submitted_new", userId: "generator" },
    { ...base, id: "revision-evidenced", commercialStage: "completed" },
    { ...base, id: "undated", createdAt: now, commercialStage: "submitted_new", quoteOrigin: "assisted", createdByAdminId: "generator" },
    { ...base, id: "initialized", commercialStage: "under_review", commercialVersion: 7 },
    { ...base, id: "draft", quoteOrigin: "assisted", createdByAdminId: "generator", commercialStage: "draft", isPartial: true },
    { ...base, id: "started-lost", quoteOrigin: "assisted", createdByAdminId: "generator", commercialStage: "lost", isPartial: true },
    { ...base, id: "before-month", commercialStage: "submitted_new" },
  ]);
  const event = (quoteId: string, actorId: string | null, actorType: string, createdAt = submission) =>
    ({ quoteId, actorId, actorType, createdAt, actionType: "quote_submitted", description: "Synthetic submitted request" });
  await db.insert(quoteActivityLog).values([
    event("assisted", "closer", "admin"), event("assisted", "closer", "admin", later),
    event("separate-genuine-request", "generator", "admin"), event("separate-genuine-request", "closer", "admin", later),
    event("unknown-first", null, "system"), event("unknown-first", "closer", "admin", later),
    event("nonstaff", "generator", "client"),
    { ...event("revision-evidenced", "generator", "admin", later), metadata: { submissionRevision: 4 } },
    { quoteId: "initialized", actorId: "closer", actorType: "admin", createdAt: later,
      actionType: "commercial.classification_initialized", description: "Synthetic historical claim", metadata: { initializedVersion: 7 } },
    event("before-month", "generator", "admin", new Date(submission.getTime() - 1)),
  ]);
  await db.insert(quoteAuditEvents).values([
    { quoteId: "revision-evidenced", actorId: "generator", actorType: "user", createdAt: submission, revision: 4,
      eventType: "quotes.update", changes: { commercial_stage: { after: "submitted_new" } } },
    { quoteId: "initialized", actorId: "closer", actorType: "user", createdAt: later, revision: 7,
      eventType: "quotes.update", changes: { commercial_stage: { after: "submitted_new" } } },
  ]);
  await db.insert(quoteFinanceEvents).values({
    quoteId: "assisted", type: "payment.confirmed", actorId: "payment-processor", reason: "full_verified_payment",
    createdAt: confirmedAt, data: { bookingSalespersonId: "closer", evidenceVersion: "verified-booking-v1" },
  });
  let snapshot: any;
  await quoteAuditContext.run({ actorId: "generator" }, async () => {
    const report = await getLeadGeneratorReport("generator");
    assert.equal(report.personal.leads, 3);
    assert.equal(report.personal.confirmed, 2, "both closed-success stages convert without payment evidence");
    assert.equal(report.team.confirmed, 3, "SQL projects administrative placement into commercial conversion");
    assert.equal(report.team.performed, 0, "stage alone does not fabricate verified performance");
    assert.equal(report.personal.cancelledAfterConfirmation, 1);
    assert.equal(report.team.leads, 5);
    assert.equal(report.coverage.undatedSubmitted, 2);
    assert.equal(report.employees.length, 1);
    assert.equal(report.employees[0].name, "Ana Generadora");
    assert.equal(report.employees[0].rank, 1);
    assert.deepEqual(report.excluded.map(s => s.leads), [1, 1, 0]);
    for (const privateValue of ["same-customer", "private", "closer", "quoteId", "email", "payment-processor"])
      assert.equal(JSON.stringify(report).includes(privateValue), false, privateValue);
    snapshot = report;
  });
  const zero = await getLeadGeneratorReport("zero-history-person");
  assert.equal(zero.personal.leads, 0);
  assert.equal(zero.personal.confirmed, 0);
  assert.equal(zero.personal.conversionRate, 0);
  await db.insert(quotes).values({ ...base, id: "future-marker", commercialStage: "submitted_new" });
  await db.insert(quoteAuditEvents).values({ quoteId: "future-marker", actorId: "generator", actorType: "user",
    createdAt: submission, revision: 9, eventType: "quotes.update", changes: { commercial_stage: { after: "submitted_new" } } });
  await db.insert(quoteActivityLog).values({ ...event("future-marker", "generator", "admin", new Date(now.getTime() + 86400000)),
    metadata: { submissionRevision: 9 } });
  const noFutureCredit = await getLeadGeneratorReport("generator");
  assert.equal(noFutureCredit.team.leads, 6, "future metadata cannot suppress already observed generic submission evidence");
  assert.equal(noFutureCredit.personal.leads, 3, "future staff evidence earns no credit at this observation");
  await db.delete(quoteActivityLog).where(eq(quoteActivityLog.quoteId, "future-marker"));
  await db.delete(quoteAuditEvents).where(eq(quoteAuditEvents.quoteId, "future-marker"));
  await db.delete(quotes).where(eq(quotes.id, "future-marker"));
  assert.equal(zero.team.leads, snapshot.team.leads);
  assert.equal(zero.employees.some(row => row.isCurrentPerson), false);
  await db.update(quotes).set({ followUpOwnerId: "generator" }).where(eq(quotes.id, "assisted"));
  assert.equal((await getLeadGeneratorReport("closer")).personal.leads, 0, "reassignment never rewrites generation");

  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, primaryEmailAddressId: "primary", emailAddresses: [{ id: "primary",
      emailAddress: subject === "root" ? INITIAL_ADMIN_EMAIL : "synthetic-report-viewer@u-storagelogistics.com",
      verification: { status: "verified" } }],
  }));
  const app = express(), server = createServer(app);
  const logLines: string[] = [];
  const restoreLogging = installPrivateConsole(line => logLines.push(line));
  app.use(requestLogging);
  app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }),
      { [Symbol.for("@clerk/express.auth")]: true }); next();
  });
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  let cookie = "";
  const request = async (path: string, method = "GET", body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method, headers: { Cookie: `fixture_provider=viewer; ${cookie}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const next = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (next) cookie = next.split(";")[0];
    return response;
  };
  try {
    const identity = await request("/api/impersonate/current");
    assert.equal(identity.status, 200);
    const viewerId = (await identity.json()).user.id;
    const [role] = await db.insert(platformRoles).values({ slug: "report_viewer", name: "Report viewer" }).returning();
    await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:quotes" });
    await db.insert(userRoles).values([{ userId: viewerId, role: "admin" }, { userId: viewerId, role: role.slug }]);
    assert.equal((await request("/api/admin/active-platform-role", "POST", { role: role.slug })).status, 200);
    const path = "/api/admin/quotes/lead-generator-report";
    const response = await request(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal((await response.json()).personal.leads, 0);
    assert.equal((await (await request("/api/admin/assisted-quotes/create-access")).json()).canCreate, false,
      "report viewing does not imply assisted capture");
    await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "capability:quotes:assisted" });
    assert.equal((await (await request("/api/admin/assisted-quotes/create-access")).json()).canCreate, true);
    for (const query of ["?owner=generator", "?period=custom&from=2026-02-30&to=2026-03-02", "?period=custom"])
      assert.equal((await request(path + query)).status, 400);
    // Optional inventory/storage/sourcing failures are no longer dependencies.
    await db.execute(sql`alter table quotes rename column final_review to synthetic_missing_optional`);
    assert.equal((await request(path)).status, 200);
    await db.execute(sql`alter table quotes rename column synthetic_missing_optional to final_review`);
    await db.execute(sql`alter table quote_payment_receipts rename to synthetic_missing_receipts`);
    const partial = await (await request(path)).json();
    assert.equal(partial.personal.leads, 0);
    assert.equal(partial.personal.confirmed, 0);
    assert.equal(partial.team.confirmed, 3);
    assert.equal(partial.team.leads, 5);
    assert.equal(partial.coverage.finance, "unavailable");
    assert.equal(partial.coverage.reason, "schema_or_access_required");
    assert.equal(partial.employees[0].rank, 1);
    assert.match(partial.coverage.supportReference, /^[0-9a-f-]{36}$/);
    const receiptFailure = logLines.map(line => JSON.parse(line)).find(entry => entry.supportReference === partial.coverage.supportReference);
    assert.equal(receiptFailure.stage, "lead-report-receipts");
    assert.equal(receiptFailure.code, "42P01");
    assert.deepEqual(receiptFailure.reportDependencies, ["quote_payment_receipts"]);
    assert.match(receiptFailure.requestId, /^[0-9a-f-]{36}$/);
    await db.execute(sql`alter table synthetic_missing_receipts rename to quote_payment_receipts`);
    await db.execute(sql`alter table service_physical_completions rename to synthetic_missing_outcomes`);
    const incomplete = await (await request(path)).json();
    assert.equal(incomplete.team.confirmed, 3);
    assert.equal(incomplete.team.performed, null);
    assert.equal(incomplete.coverage.outcomes, "unavailable");
    await db.execute(sql`alter table synthetic_missing_outcomes rename to service_physical_completions`);
    await db.execute(sql`alter table quote_audit_events rename to synthetic_missing_attribution`);
    const missingEvidence = (await db.execute(prerequisiteQuery)).rows.filter(row => row.readable !== true);
    assert.ok(missingEvidence.length > 0);
    assert.ok(missingEvidence.every(row => String(row.dependency).startsWith("quote_audit_events.") && row.table_exists === false));
    const unavailable = await request(path);
    assert.equal(unavailable.status, 503);
    const unavailableBody = await unavailable.json();
    assert.equal(unavailableBody.reason, "schema_or_access_required");
    assert.match(unavailableBody.supportReference, /^[0-9a-f-]{36}$/);
    const mandatoryFailure = logLines.map(line => JSON.parse(line)).find(entry => entry.supportReference === unavailableBody.supportReference);
    assert.equal(mandatoryFailure.stage, "lead-report-attribution");
    assert.equal(mandatoryFailure.requestId, unavailable.headers.get("x-request-id"));
    assert.equal(mandatoryFailure.code, "42P01");
    assert.equal(mandatoryFailure.databaseTargetReference, receiptFailure.databaseTargetReference);
    for (const privateValue of ["same-customer", "Synthetic private", "select ", "synthetic_missing_attribution"])
      assert.equal(JSON.stringify({ logLines, unavailableBody }).includes(privateValue), false, privateValue);
    await db.execute(sql`alter table synthetic_missing_attribution rename to quote_audit_events`);
    const recovered = await request(path);
    assert.equal(recovered.status, 200);
    const recoveredReport = await recovered.json();
    assert.equal(recoveredReport.personal.leads, 0);
    assert.equal(recoveredReport.personal.confirmed, 0);
    assert.equal(recoveredReport.coverage.supportReference, undefined);
    await db.execute(sql`alter table quotes rename column owner_at_confirmation_id to synthetic_missing_booking`);
    const missingColumn = await request(path);
    assert.equal(missingColumn.status, 503);
    const missingColumnBody = await missingColumn.json();
    assert.equal(missingColumnBody.reason, "schema_or_access_required");
    const columnFailure = logLines.map(line => JSON.parse(line)).find(entry => entry.supportReference === missingColumnBody.supportReference);
    assert.equal(columnFailure.code, "42703");
    assert.equal(columnFailure.stage, "lead-report-attribution");
    await db.execute(sql`alter table quotes rename column synthetic_missing_booking to owner_at_confirmation_id`);
    assert.equal((await request(path)).status, 200, "mandatory column recovery restores the authenticated report");
    // Rehearse the owner-approved, development-only structural repair. An empty
    // new audit table cannot backfill history or make optional evidence healthy.
    const reviewedFoundation = await readFile("migrations/0017_quote_commercial_foundation.sql", "utf8");
    const auditStart = reviewedFoundation.indexOf("CREATE TABLE IF NOT EXISTS quote_audit_events (");
    const auditEnd = reviewedFoundation.indexOf("CREATE TABLE IF NOT EXISTS quote_business_actions (", auditStart);
    assert.ok(auditStart >= 0 && auditEnd > auditStart);
    const auditOnlyRepair = reviewedFoundation.slice(auditStart, auditEnd);
    const retainedAuditRows = await db.execute(sql`select count(*)::int as count from quote_audit_events`);
    await db.execute(sql`alter table quote_audit_events rename to synthetic_saved_audit_history`);
    await db.execute(sql`alter index quote_audit_quote_time rename to synthetic_saved_audit_index`);
    await db.execute(sql`alter table quote_payment_receipts rename to synthetic_saved_payment_evidence`);
    await db.execute(sql`alter table service_physical_completions rename to synthetic_saved_physical_evidence`);
    assert.equal((await request(path)).status, 503, "missing mandatory history is still unavailable");
    await db.execute(sql.raw(auditOnlyRepair));
    const additiveRecovery = await request(path);
    assert.equal(additiveRecovery.status, 200);
    const additiveReport = await additiveRecovery.json();
    assert.equal(additiveReport.personal.leads, 0);
    assert.equal(additiveReport.team.leads, 5, "retained activity/status evidence is not deleted or backfilled");
    assert.equal(additiveReport.coverage.finance, "unavailable");
    assert.equal(additiveReport.coverage.outcomes, "unavailable");
    assert.equal(additiveReport.team.confirmed, 3);
    assert.equal(additiveReport.team.performed, null);
    assert.ok(additiveReport.employees.every((row: { rank: number | null }) => row.rank === 1));
    const newAuditRows = await db.execute(sql`select count(*)::int as count from quote_audit_events`);
    assert.equal(newAuditRows.rows[0].count, 0, "the structural repair creates no historical evidence");
    await db.execute(sql`drop table quote_audit_events`);
    await db.execute(sql`alter table synthetic_saved_audit_history rename to quote_audit_events`);
    await db.execute(sql`alter index synthetic_saved_audit_index rename to quote_audit_quote_time`);
    assert.equal((await db.execute(sql`select count(*)::int as count from quote_audit_events`)).rows[0].count,
      retainedAuditRows.rows[0].count, "the retained historical rows survive the rehearsal unchanged");
    await db.execute(sql`alter table synthetic_saved_payment_evidence rename to quote_payment_receipts`);
    await db.execute(sql`alter table synthetic_saved_physical_evidence rename to service_physical_completions`);
    await db.delete(platformRoleModules).where(eq(platformRoleModules.roleId, role.id));
    assert.equal((await request(path)).status, 403, "selected-role revocation cannot expose team or personal data");
    assert.equal((await request("/api/admin/assisted-quotes/create-access")).status, 403);
  } finally {
    mock.restoreAll();
    restoreLogging();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
});
