import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "../db";
import { users, userRoles, quotes, operationalServices, serviceTimelineEvents, quoteOfferRevisions,
  moverProfiles, partnerVehicles, partnerCrews, dispatchAssignments, assignmentReservations, crewAssignmentReservations } from "@shared/schema";
import { quoteCommand } from "./quoteLifecycle";
import { previewScheduledCorrection, executeScheduledCorrection } from "./scheduledClosureCorrection";
import { ensureScheduledCorrection } from "./scheduledCorrectionInstall";
import { ensureAcceptedServiceTx } from "./serviceOperations";
import { dispatchServiceConfirmation } from "./paidServiceConfirmation";
import express from "express";
import { createServer } from "node:http";
import { registerServiceOperationsRouter } from "../serviceOperationsRouter";
import { getQuoteFunnel } from "./quoteFunnel";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

let legacy: { actor: { id: string; activeRole: string }; quoteId: string; serviceId: string };
let performedQuoteId: string;
let legacyUnclassifiedQuoteId: string;
test.before(async () => {
  process.env.SESSION_SECRET = "synthetic-isolated-correction-test-key";
  // Explicit pre-guard historical fixture: old confirmed records may have no
  // real funds or execution. Never disable a live guard to manufacture one.
  const [actor] = await db.insert(users).values({ email: "legacy-correction@example.test", userType: "admin" }).returning();
  await db.insert(userRoles).values({ userId: actor.id, role: "super_admin" });
  const [q] = await db.insert(quotes).values({ fromAddress: "Historical synthetic origin", toAddress: "Historical synthetic destination",
    homeSize: "studio", serviceMode: "general_point_to_point", isPartial: false, commercialStage: "confirmed",
    workflowStatus: "closed_won", status: "confirmed", commercialConfirmedAt: new Date(), ownerAtConfirmationId: actor.id }).returning();
  const [service] = await db.insert(operationalServices).values({ quoteId: q.id, snapshot: {}, stage: "confirmed" }).returning();
  legacy = { actor: { id: actor.id, activeRole: "super_admin" }, quoteId: q.id, serviceId: service.id };
  const [unclassified] = await db.insert(quotes).values({ fromAddress: "Synthetic legacy origin", toAddress: "Synthetic legacy destination",
    homeSize: "studio", serviceMode: "general_point_to_point", isPartial: false,
    workflowStatus: "closed_won", status: "confirmed", commercialConfirmedAt: new Date() }).returning();
  legacyUnclassifiedQuoteId = unclassified.id;
  await db.insert(operationalServices).values({ quoteId: unclassified.id, snapshot: {}, stage: "confirmed" });
  const [performed] = await db.insert(quotes).values({ fromAddress: "Synthetic performed origin", toAddress: "Synthetic performed destination",
    homeSize: "studio", serviceMode: "general_point_to_point", isPartial: false, commercialStage: "confirmed",
    workflowStatus: "closed_won", status: "confirmed", commercialConfirmedAt: new Date() }).returning();
  performedQuoteId = performed.id;
  await db.insert(operationalServices).values({ quoteId: performed.id, snapshot: {}, stage: "in_progress", startedAt: new Date() });
  for (const name of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0023_quote_additional_charges.sql", "0029_sent_quote_followup.sql", "0059_paid_service_handoff.sql",
    "0062_service_execution.sql", "0063_commercial_outcomes.sql", "0064_unresolved_quote_intake.sql",
    "0072_review_entry_ownership.sql", "0075_assisted_initial_owner.sql", "0077_current_platform_role_guards.sql", "0079_manual_quote_loss.sql",
    "0080_quote_price_adjustments.sql", "0086_sent_quote_settlement.sql"])
    await db.execute(sql.raw(await readFile(`migrations/${name}`, "utf8")));
  assert.equal(await ensureScheduledCorrection(true).catch(error => {
    console.error({ position: error.position, where: error.where, internalQuery: error.internalQuery });
    throw error;
  }), true);
});
test.after(async () => { await pool.end(); });
test("correction installation preserves ordinary manual-loss and immutable history guard definitions", async () => {
  const { manualLossCapability } = await import("../manualLossGuardInstall");
  assert.deepEqual(await manualLossCapability(db), { ready: true });
  assert.equal((await pool.query("SELECT md5(prosrc) AS hash FROM pg_proc WHERE oid='quote_history_immutable()'::regprocedure")).rows[0].hash,
    "6db95c584da156c6212b25b1f49f4f73");
  assert.equal(await ensureScheduledCorrection(true), true, "restart verifies without overwriting guards");
});
test("historical authoritative confirmation without funds returns to sent without fabricating delivery", async () => {
  for (const quoteId of [legacy.quoteId, legacyUnclassifiedQuoteId]) {
  const p = await previewScheduledCorrection(legacy.actor, quoteId);
  assert.deepEqual(p.blockers, []);
  await executeScheduledCorrection(legacy.actor, quoteId, {
    token: p.token, confirmation: p.confirmation, reason: "Synthetic historical mistaken closure", permanentDeletion: true,
  });
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, quoteId) }))!;
  assert.equal(q.commercialStage, "sent");
  assert.equal(q.workflowStatus, "sent");
  assert.equal(q.commercialConfirmedAt, null);
  assert.equal(q.ownerAtConfirmationId, null);
  assert.equal(q.commercialSentAt, null);
  }
});
test("an already-started historical service is specifically blocked rather than deleted", async () => {
  await assert.rejects(previewScheduledCorrection(legacy.actor, performedQuoteId), /inició|etapa no corregible/);
  assert.ok(await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, performedQuoteId) }));
});
async function fixture() {
  const [admin, staff, customer] = await db.insert(users).values([
    { email: `${randomUUID()}@example.test`, userType: "admin" },
    { email: `${randomUUID()}@example.test`, userType: "admin" },
    { email: `${randomUUID()}@example.test`, userType: "client" },
  ]).returning();
  await db.insert(userRoles).values([{ userId: admin.id, role: "super_admin" }, { userId: staff.id, role: "ventas" }]);
  let [q] = await db.insert(quotes).values({ userId: customer.id, isPartial: false,
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio", serviceMode: "general_point_to_point" }).returning();
  [q] = await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review",
    priceProposalVersion: 1, priceProposalAmount: "100.00", priceProposalCurrency: "MXN",
    finalReview: { administrativeProgression: { kind: "advanced_without_sending", actorId: admin.id, recordedAt: new Date().toISOString() } } })
    .where(eq(quotes.id, q.id)).returning();
  const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: q.id, version: 1, amount: "100.00",
    currency: "MXN", sentBy: admin.id, snapshot: { quote: { userId: customer.id }, inventory: [] }, preparedAt: new Date() }).returning();
  const actor = { id: admin.id, activeRole: "super_admin" };
  const book = async () => {
    const current = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    return quoteCommand({ quoteId: q.id, actorId: admin.id, command: "transition", toStage: "confirmed",
      expectedVersion: current.commercialVersion, key: randomUUID(), reason: "Synthetic administrative booking",
      acknowledgeWarnings: true }, "super_admin");
  };
  await book();
  const service = (await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) }))!;
  assert.ok(service?.serviceNumber);
  const preview = () => previewScheduledCorrection(actor, q.id);
  const body = (p: any) => ({ token: p.token, reason: "Cierre Programada registrado por error", confirmation: p.confirmation, permanentDeletion: true as const });
  return { q, service, actor, staff, customer, offer, book, preview, body,
    execute: (p: any) => executeScheduledCorrection(actor, q.id, body(p)) };
}
test("correction atomically removes only the USG aggregate, retains quote/audit, replays and rebooks with a new folio", async () => {
  const f = await fixture();
  await pool.query("INSERT INTO service_preparations(service_id) VALUES($1)", [f.service.id]);
  await pool.query("INSERT INTO service_checklist_items(service_id,key) VALUES($1,'synthetic-check')", [f.service.id]);
  await pool.query("INSERT INTO service_execution_receipts(service_id,key,fingerprint,result) VALUES($1,'synthetic','synthetic','{}')", [f.service.id]);
  await pool.query(`INSERT INTO service_confirmations(service_id,quote_id,status,payload,reservation)
    VALUES($1,$2,'suppressed','{"original":"unsent"}','{}')`, [f.service.id, f.q.id]);
  const p = await f.preview();
  assert.deepEqual(p.blockers, []);
  const beforeReport = await getQuoteFunnel();
  const results = await Promise.all([f.execute(p), f.execute(p)]);
  assert.equal(results[0].correctionId, results[1].correctionId);
  assert.equal(await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, f.service.id) }), undefined);
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal(q.userId, f.customer.id);
  assert.equal(q.finalReview?.administrativeOutcome, null);
  assert.equal(q.commercialConfirmedAt, null);
  const afterReport = await getQuoteFunnel();
  assert.equal(afterReport.stages.find(s => s.stage === "confirmed")!.current,
    beforeReport.stages.find(s => s.stage === "confirmed")!.current - 1);
  assert.equal(afterReport.stages.find(s => s.stage === "sent")!.current,
    beforeReport.stages.find(s => s.stage === "sent")!.current + 1);
  for (const table of ["service_preparations", "service_execution_receipts", "service_checklist_items",
    "service_timeline_events", "service_confirmations", "service_collections"])
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE service_id=$1`, [f.service.id])).rows[0].n, 0, table);
  assert.deepEqual(await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, f.offer.id) }), f.offer);
  const audit = (await pool.query("SELECT * FROM scheduled_closure_corrections WHERE id=$1", [results[0].correctionId])).rows[0];
  assert.equal(audit.service_number, f.service.serviceNumber);
  assert.equal(audit.actor_id, f.actor.id);
  assert.equal(audit.reason, f.body(p).reason);
  await assert.rejects(pool.query("DELETE FROM scheduled_closure_corrections WHERE id=$1", [audit.id]), /immutable/);
  await assert.rejects(db.transaction(tx => ensureAcceptedServiceTx(tx, { ...f.q, commercialStage: "confirmed" }, f.actor.id)), /reserva cambió/);
  await assert.rejects(pool.query(`INSERT INTO operational_services(quote_id,snapshot) VALUES($1,'{}')`, [f.q.id]), /new explicit booking/);
  let sends = 0;
  await dispatchServiceConfirmation(f.q.id, async () => { sends++; return { state: "accepted", id: "must-not-send" }; },
    async () => ({ available: true } as any));
  assert.equal(sends, 0);
  await f.book();
  const fresh = (await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, f.q.id) }))!;
  assert.notEqual(fresh.id, f.service.id);
  assert.notEqual(fresh.serviceNumber, f.service.serviceNumber);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM operational_services WHERE quote_id=$1", [f.q.id])).rows[0].n, 1);
  // A replay of the old operation cannot remove the new booking.
  await f.execute(p);
  assert.ok(await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, fresh.id) }));
});
test("correction denies staff, customer, impersonation, role switching and inactive identity", async () => {
  const f = await fixture();
  const p = await f.preview();
  for (const actor of [{ id: f.staff.id }, { id: f.customer.id }, { ...f.actor, impersonating: true },
    { ...f.actor, activeRole: "ventas" }]) {
    await assert.rejects(previewScheduledCorrection(actor, f.q.id), (e: any) => e.status === 403);
    await assert.rejects(executeScheduledCorrection(actor, f.q.id, f.body(p)), (e: any) => e.status === 403);
  }
  await db.update(users).set({ isActive: false }).where(eq(users.id, f.actor.id));
  await assert.rejects(f.execute(p), (e: any) => e.status === 403);
});
test("stale previews, incorrect confirmation and changed tokens cannot delete anything", async () => {
  const f = await fixture(), p = await f.preview();
  await assert.rejects(executeScheduledCorrection(f.actor, f.q.id, { ...f.body(p), confirmation: "OTHER" }), /no coincide/);
  await assert.rejects(executeScheduledCorrection(f.actor, f.q.id, { ...f.body(p), token: p.token + "bad" }), /revisión/);
  await db.insert(serviceTimelineEvents).values({ serviceId: f.service.id, type: "synthetic.new_evidence" });
  await assert.rejects(f.execute(p), /registros cambiaron/);
  assert.ok(await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, f.service.id) }));
});
test("missing schema, performed evidence and provider uncertainty fail closed without partial cleanup", async () => {
  const f = await fixture(), p = await f.preview();
  await pool.query("ALTER TABLE quote_refunds RENAME TO correction_hidden_refunds");
  try { await assert.rejects(f.execute(p), (e: any) => e.status === 503); }
  finally { await pool.query("ALTER TABLE correction_hidden_refunds RENAME TO quote_refunds"); }
  await pool.query(`INSERT INTO service_confirmations(service_id,quote_id,status,payload,reservation,attempts)
    VALUES($1,$2,'sending','{}','{}',1)`, [f.service.id, f.q.id]);
  const blocked = await f.preview();
  assert.match(blocked.blockers.join(" "), /confirmación/);
  await assert.rejects(f.execute(blocked), /confirmación/);
  assert.ok(await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, f.service.id) }));
});
test("a failed operational delete rolls back the quote, immutable correction and earlier deletions", async () => {
  const f = await fixture(), p = await f.preview();
  await pool.query(`CREATE FUNCTION correction_test_failure() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Synthetic correction failure'; END $$;
    CREATE TRIGGER zz_correction_test_failure BEFORE DELETE ON operational_services FOR EACH ROW EXECUTE FUNCTION correction_test_failure()`);
  try { await assert.rejects(f.execute(p)); }
  finally { await pool.query("DROP TRIGGER zz_correction_test_failure ON operational_services; DROP FUNCTION correction_test_failure()"); }
  assert.ok(await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, f.service.id) }));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM scheduled_closure_corrections WHERE quote_id=$1", [f.q.id])).rows[0].n, 0);
  assert.ok((await pool.query("SELECT 1 FROM service_timeline_events WHERE service_id=$1", [f.service.id])).rowCount);
});
test("HTTP routes deny unauthorized calls and recover the rendered preview after managed-schema repair", { timeout: 120000 }, async () => {
  const f = await fixture(), p = await f.preview();
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-fixture-actor") || undefined;
    req.session = { activePlatformRole: req.clerkLocalUserId === f.actor.id ? "super_admin" : "ventas",
      ...(req.header("x-fixture-impersonating") ? { originalAdminUser: { id: f.actor.id }, impersonatedUser: { id: f.customer.id } } : {}) };
    next();
  });
  app.use("/api", registerServiceOperationsRouter());
  const server = createServer(app);
  const directory = await mkdtemp(nodePath.join(tmpdir(), "correction-api-ui-"));
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ configFile: false, root: process.cwd(), cacheDir: nodePath.join(directory, "vite"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } }, resolve: { alias: [
      { find: "@/hooks/useAuth", replacement: nodePath.resolve("client/src/components/quote/ScheduledClosureCorrection.browser.auth.ts") },
      { find: "@", replacement: nodePath.resolve("client/src") }, { find: "@shared", replacement: nodePath.resolve("shared") },
    ] }, server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom" });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/",
    `<html><body><div id="root"></div><script type="module" src="/@fs/${nodePath.resolve("client/src/components/quote/ScheduledClosureCorrection.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`, path = `/api/admin/quotes/${f.q.id}/scheduled-correction`;
  const call = (actor = "", impersonating = false, origin = base) => fetch(base + path, { method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin, "x-fixture-actor": actor,
      ...(impersonating ? { "x-fixture-impersonating": "yes" } : {}) }, body: JSON.stringify(f.body(p)) });
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ extraHTTPHeaders: { "x-fixture-actor": f.actor.id } });
  try {
    assert.equal((await call()).status, 401);
    assert.equal((await call(f.staff.id)).status, 403);
    assert.equal((await call(f.customer.id)).status, 403);
    assert.equal((await call(f.actor.id, true)).status, 403);
    assert.equal((await call(f.actor.id, false, "https://other.example.test")).status, 403);
    // Reproduce the CURRENT production incident: guards ready, four managed
    // evidence tables absent. Go through the actual authorized API, not a mock.
    const dependencies = ["partner_service_evidence", "quote_adjustment_refunds", "quote_price_adjustments", "mover_incident_events"];
    const snapshot = async () => (await pool.query(`SELECT
      (SELECT md5(to_jsonb(q)::text) FROM quotes q WHERE id=$1) AS quote,
      (SELECT md5(to_jsonb(s)::text) FROM operational_services s WHERE id=$2) AS service,
      (SELECT count(*) FROM scheduled_closure_corrections) AS corrections,
      (SELECT count(*) FROM quote_payment_receipts) AS payments,
      (SELECT count(*) FROM user_roles) AS roles`, [f.q.id, f.service.id])).rows[0];
    const original = await snapshot();
    for (const table of dependencies) await pool.query(`ALTER TABLE ${table} RENAME TO hidden_${table}`);
    try {
      const response = await fetch(base + path, { headers: { "x-fixture-actor": f.actor.id } });
      assert.equal(response.status, 503);
      const data = await response.json();
      assert.equal(data.code, "dependency_schema_missing");
      assert.equal(data.setupRequired, true);
      assert.match(data.message, /esquema administrado/);
      assert.equal(data.token, undefined);
      assert.doesNotMatch(JSON.stringify(data), /SELECT|relation|example\.test|Synthetic origin/);
      await page.goto(`${base}/?quoteId=${f.q.id}`);
      await page.getByRole("button", { name: "Regresar a Enviada" }).click();
      await page.getByText(/Preparación pendiente/).waitFor();
      assert.match(await page.getByRole("dialog").innerText(), /dependency_schema_missing/);
      assert.equal(await page.getByRole("button", { name: "Eliminar servicio" }).isDisabled(), true);
      const execute = await call(f.actor.id);
      assert.equal(execute.status, 503, "a previously issued token cannot bypass missing dependencies");
      assert.deepEqual(await snapshot(), original);
    } finally {
      for (const table of dependencies) await pool.query(`ALTER TABLE hidden_${table} RENAME TO ${table}`);
    }
    const recovered = await fetch(base + path, { headers: { "x-fixture-actor": f.actor.id } });
    assert.equal(recovered.status, 200);
    assert.deepEqual((await recovered.json()).blockers, []);
    await page.getByRole("button", { name: "Reintentar revisión" }).click();
    await page.getByLabel("Motivo de la corrección").waitFor();
    assert.match(await page.getByRole("dialog").innerText(), new RegExp(f.service.serviceNumber!));
    assert.deepEqual(await snapshot(), original, "recovered preview never corrects business records");
    const response = await call(f.actor.id);
    assert.equal(response.status, 200, await response.text());
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
test("financial history blocks correction and is never erased or claimed refunded", async () => {
  const f = await fixture();
  await pool.query(`INSERT INTO quote_finance_events(quote_id,type,reason,actor_id)
    VALUES($1,'payment.manual_attestation','Synthetic financial obligation',$2)`, [f.q.id, f.actor.id]);
  const p = await f.preview();
  assert.match(p.blockers.join(" "), /historial financiero/i);
  await assert.rejects(f.execute(p), /historial financiero/i);
  assert.ok(await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, f.service.id) }));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM quote_finance_events WHERE quote_id=$1", [f.q.id])).rows[0].n, 1);
});
test("an active operational writer blocks correction without partial cleanup, then invalidates its preview", async () => {
  const f = await fixture(), p = await f.preview();
  const writer = await pool.connect();
  try {
    await writer.query("BEGIN");
    await writer.query("INSERT INTO service_timeline_events(service_id,type) VALUES($1,'synthetic.concurrent')", [f.service.id]);
    await assert.rejects(f.execute(p), /otra operación/);
    await writer.query("COMMIT");
    await assert.rejects(f.execute(p), /registros cambiaron/);
    assert.ok(await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, f.service.id) }));
  } finally { await writer.query("ROLLBACK"); writer.release(); }
});
test("correction releases only the linked assignment reservations and preserves shared fleet and other reservations", async () => {
  const f = await fixture();
  const [profile] = await db.insert(moverProfiles).values({ userId: f.actor.id, companyName: "Synthetic correction fleet" }).returning();
  const [vehicle] = await db.insert(partnerVehicles).values({ moverProfileId: profile.id, name: "Synthetic shared truck" }).returning();
  const [crew] = await db.insert(partnerCrews).values({ moverProfileId: profile.id, name: "Synthetic shared crew", role: "helper" }).returning();
  const start = new Date(Date.now() + 86400000), end = new Date(+start + 3600000);
  const [linked, other] = await db.insert(dispatchAssignments).values([
    { quoteId: f.q.id, moverProfileId: profile.id, startsAt: start, endsAt: end, status: "accepted" },
    { quoteId: f.q.id, moverProfileId: profile.id, startsAt: new Date(+start + 7200000), endsAt: new Date(+end + 7200000), status: "proposed" },
  ]).returning();
  await db.update(operationalServices).set({ assignmentId: linked.id }).where(eq(operationalServices.id, f.service.id));
  await db.insert(assignmentReservations).values([linked, other].map(a => ({
    assignmentId: a.id, vehicleId: vehicle.id, startsAt: a.startsAt, endsAt: a.endsAt, status: "tentative",
  })));
  await db.insert(crewAssignmentReservations).values([linked, other].map(a => ({
    assignmentId: a.id, crewId: crew.id, startsAt: a.startsAt, endsAt: a.endsAt, status: "tentative",
  })));
  const p = await f.preview();
  assert.deepEqual(p.blockers, []);
  await f.execute(p);
  for (const table of ["assignment_reservations", "crew_assignment_reservations"]) {
    const rows = (await pool.query(`SELECT assignment_id,status FROM ${table} WHERE assignment_id=ANY($1::text[])`, [[linked.id, other.id]])).rows;
    assert.equal(rows.find(r => r.assignment_id === linked.id).status, "released");
    assert.equal(rows.find(r => r.assignment_id === other.id).status, "tentative");
  }
  assert.ok(await db.query.partnerVehicles.findFirst({ where: eq(partnerVehicles.id, vehicle.id) }));
  assert.ok(await db.query.partnerCrews.findFirst({ where: eq(partnerCrews.id, crew.id) }));
});
