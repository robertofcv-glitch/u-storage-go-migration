import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "../db";
import * as s from "@shared/schema";
import { INITIAL_SERVICE_SURVEY, type SurveyDefinition } from "@shared/serviceSurvey";
import {
  initializeServiceSurvey, readSurveyConfig, publishSurvey, createSurveyInvitation, readPublicSurvey,
  submitPublicSurvey, captureHistoricalSurvey, readServiceSurvey, serviceSurveyProjection, prepareSurveyWhatsApp,
  scheduleAutomaticSurveyTx, surveySchemaReady, encryptSurveyToken, decryptSurveyToken, revokeSurveyInvitation,
} from "./serviceSurveys";
import { dispatchSurveyEmail, requestSurveyEmail } from "./serviceSurveyDelivery";
import { DefinitiveRejection, BeforeProviderDispatch } from "./durableDelivery";
import { ensureServiceSurveys } from "../serviceSurveyInstall";

const release = async () => ({ ready: true, generation: 9, cutoff: "2026-11-06T04:30:00Z", environment: "test" });
test.before(async () => {
  process.env.SESSION_SECRET = "synthetic-survey-test-key-only";
  await db.execute(sql.raw(await readFile("migrations/0101_service_surveys.sql", "utf8")));
  await initializeServiceSurvey();
});
test.after(async () => { await pool.end(); });
async function fixture(stage = "in_progress") {
  const id = randomUUID(), qid = randomUUID();
  await db.insert(s.quotes).values({ id: qid, fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "small", serviceMode: "moving" });
  await db.insert(s.operationalServices).values({ id, quoteId: qid, stage,
    snapshot: { contact: { email: "synthetic@example.test", phone: "+52 55 1234 5678" } } });
  return { id, qid };
}
const token = (url: string) => new URL(url).hash.slice(1);
const full = (def: SurveyDefinition) => ({ answers: Object.fromEntries(def.questions.filter(q => q.active).map(q => [q.id, { value: q.kind === "rating5" ? 4 : 9 }])), comments: "", respondentName: "" });
async function config() {
  const c = await readSurveyConfig();
  assert.ok(c.ready && c.definition && c.versionId);
  return c as { ready: true; definition: SurveyDefinition; versionId: string; trigger: string };
}
test("one-time initialization and immutable versions preserve outstanding invitations, responses, inactive options and lineage", async () => {
  const f = await fixture(), before = await config();
  const link = await createSurveyInvitation(f.id, "staff:a");
  const stored = (await db.select().from(s.serviceSurveyInvitations).where(eq(s.serviceSurveyInvitations.serviceId, f.id)))[0];
  assert.notEqual(stored.tokenEncrypted, token(link.url));
  assert.equal(stored.tokenHash.includes(token(link.url)), false);
  assert.equal(decryptSurveyToken(encryptSurveyToken("synthetic")), "synthetic");
  const next = structuredClone(before.definition);
  next.questions[1].text = "Texto revisado de contacto";
  next.questions[1].options[0].active = false;
  next.questions[3].active = false;
  next.questions.push({ ...next.questions[3], id: randomUUID(), revision: 1, text: "Pregunta nueva", active: true });
  const published = await publishSurvey({ definition: next, expectedVersionId: before.versionId, trigger: "service_performed" }, "staff:publisher");
  assert.equal(published.definition.questions[1].revision, 2);
  assert.equal((await readPublicSurvey(token(link.url)) as any).definition.questions[1].text, before.definition.questions[1].text);
  await submitPublicSurvey(token(link.url), full(before.definition));
  assert.equal((await readServiceSurvey(f.id) as any).response.versionId, before.versionId);
  assert.deepEqual((await readServiceSurvey(f.id) as any).definition, before.definition);
  await initializeServiceSurvey(); await ensureServiceSurveys();
  const current = await config();
  assert.equal(current.versionId, published.versionId);
  assert.equal(current.definition.questions[3].active, false);
  const retained = await db.select().from(s.serviceSurveyOptions).where(eq(s.serviceSurveyOptions.id, next.questions[1].options[0].id));
  assert.equal(retained[0].active, false);
  assert.equal((await db.select().from(s.serviceSurveyQuestionRevisions).where(eq(s.serviceSurveyQuestionRevisions.questionId, next.questions[1].id))).length, 2);
  await assert.rejects(publishSurvey({ definition: next, expectedVersionId: before.versionId, trigger: "disabled" }, "staff:b"));
  const omitted = structuredClone(current.definition); omitted.questions = omitted.questions.filter(q => q.id !== next.questions.at(-1)!.id);
  const removed = await publishSurvey({ definition: omitted, expectedVersionId: current.versionId, trigger: "service_performed" }, "staff:b");
  assert.equal(removed.definition.questions.find(q => q.id === next.questions.at(-1)!.id)?.active, false);
});
test("concurrent digital submissions accept one immutable response, never alter in-service physical/commercial evidence", async () => {
  const f = await fixture(), c = await config(), link = await createSurveyInvitation(f.id, "staff:a");
  const before = await db.select().from(s.operationalServices).where(eq(s.operationalServices.id, f.id));
  const submissions = await Promise.all(Array.from({ length: 5 }, () => submitPublicSurvey(token(link.url), full(c.definition))));
  assert.ok(submissions.every(r => r.state === "answered"));
  assert.equal((await db.select().from(s.serviceSurveyResponses).where(eq(s.serviceSurveyResponses.serviceId, f.id))).length, 1);
  assert.deepEqual(await db.select().from(s.operationalServices).where(eq(s.operationalServices.id, f.id)), before);
  assert.equal((await db.select().from(s.servicePhysicalCompletions).where(eq(s.servicePhysicalCompletions.serviceId, f.id))).length, 0);
  assert.equal((await readPublicSurvey(token(link.url))).state, "answered");
  await assert.rejects(createSurveyInvitation(f.id, "staff:a"));
});
test("paper capture records partial evidence, actor, source and actual overall; no overall remains unclassified as rated", async () => {
  const f = await fixture("finished"), c = await config(), overall = c.definition.questions.find(q => q.overall)!;
  await captureHistoricalSurvey(f.id, { versionId: c.versionId, collectedAt: "2026-11-16T12:00:00Z", source: "Papel",
    evidence: "Original revisado", submission: { answers: { [overall.id]: { value: 3 }, [c.definition.questions[1].id]: { value: "illegible" } } } }, "staff:historian");
  const detail: any = await readServiceSurvey(f.id);
  assert.equal(detail.projection.status, "rated"); assert.equal(detail.response.incomplete, true);
  assert.equal(detail.response.recordedBy, "staff:historian"); assert.equal(detail.response.mode, "historical");
  await assert.rejects(captureHistoricalSurvey(f.id, {}, "staff:a"));
  const g = await fixture("closed");
  await captureHistoricalSurvey(g.id, { versionId: c.versionId, collectedAt: "2026-11-16T12:00:00Z", source: "Papel",
    evidence: "Original incompleto", submission: { answers: { [overall.id]: { value: "missing" } } } }, "staff:historian");
  assert.equal((await serviceSurveyProjection(g.id)).status, "unrated");
});
test("invitation eligibility, WhatsApp parity, revocation and expiry are safe and never fabricate email delivery", async () => {
  await assert.rejects(createSurveyInvitation((await fixture("confirmed")).id, "staff:a"));
  const f = await fixture("completed"), link = await createSurveyInvitation(f.id, "staff:a");
  const whatsapp = await prepareSurveyWhatsApp(f.id, "staff:a");
  assert.equal(whatsapp.url, link.url);
  assert.equal(new URL(whatsapp.whatsappUrl).searchParams.get("text")?.split(" ").at(-1), link.url);
  assert.equal(whatsapp.state, "sharing_prepared");
  assert.equal((await db.select().from(s.serviceSurveyDeliveries).where(eq(s.serviceSurveyDeliveries.serviceId, f.id))).length, 0);
  await revokeSurveyInvitation(f.id, "staff:a");
  assert.equal((await readPublicSurvey(token(link.url))).state, "revoked");
  await assert.rejects(submitPublicSurvey(token(link.url), full((await config()).definition)));
  const g = await fixture(), l = await createSurveyInvitation(g.id, "staff:a");
  await db.update(s.serviceSurveyInvitations).set({ expiresAt: new Date("2020-01-01") }).where(eq(s.serviceSurveyInvitations.serviceId, g.id));
  assert.equal((await readPublicSurvey(token(l.url))).state, "expired");
  assert.equal((await readPublicSurvey("invalid")).state, "invalid");
});
test("new authoritative transitions schedule once; early invitation/response, reads, settings and restart never mail history", async () => {
  const f = await fixture(), c = await config();
  const count = async () => (await db.select().from(s.serviceSurveyDeliveries)).length;
  const n = await count(); await readServiceSurvey(f.id); await initializeServiceSurvey();
  assert.equal(await count(), n);
  await db.transaction(tx => scheduleAutomaticSurveyTx(tx, { id: f.id, stage: "in_progress" }, "in_progress", "service_performed", "staff:a"));
  await db.transaction(tx => scheduleAutomaticSurveyTx(tx, { id: f.id, stage: "in_progress" }, "in_progress", "service_performed", "staff:a"));
  const queued = await db.select().from(s.serviceSurveyDeliveries).where(eq(s.serviceSurveyDeliveries.serviceId, f.id));
  assert.equal(queued.length, 1); assert.equal(queued[0].state, "suppressed", "preview work is terminal");
  const g = await fixture(); await createSurveyInvitation(g.id, "staff:a");
  await db.transaction(tx => scheduleAutomaticSurveyTx(tx, { id: g.id }, "in_progress", "service_performed", "staff:a"));
  assert.equal((await db.select().from(s.serviceSurveyDeliveries).where(eq(s.serviceSurveyDeliveries.serviceId, g.id))).length, 0);
  await publishSurvey({ definition: c.definition, expectedVersionId: c.versionId, trigger: "in_progress" }, "staff:a");
  const h = await fixture("en_route");
  await db.transaction(tx => scheduleAutomaticSurveyTx(tx, { id: h.id }, "en_route", "in_progress", "staff:a"));
  assert.equal((await db.select().from(s.serviceSurveyDeliveries).where(eq(s.serviceSurveyDeliveries.serviceId, h.id))).length, 1);
});
test("dispatcher claims exactly once, definite failures can be deliberate retries, ambiguous acceptance cannot be resent", async () => {
  const f = await fixture(), invite = await createSurveyInvitation(f.id, "staff:a");
  const i = (await db.select().from(s.serviceSurveyInvitations).where(eq(s.serviceSurveyInvitations.serviceId, f.id)))[0];
  const pending = async () => {
    const id = randomUUID();
    await db.insert(s.serviceSurveyDeliveries).values({ id, serviceId: f.id, invitationId: i.id, automatic: false, recipient: "synthetic@example.test",
      requestedBy: "staff:a", state: "pending", release: await release() });
    return id;
  };
  let calls = 0; const id = await pending();
  const send = async (_to: string, _subject: string, _html: string, _intent: string, text: string) => {
    calls++; assert.ok(text.includes(invite.url)); return { id: "synthetic-provider", state: "accepted" };
  };
  await Promise.all([dispatchSurveyEmail(id, send, release, true), dispatchSurveyEmail(id, send, release, true)]);
  assert.equal(calls, 1);
  assert.equal((await db.select().from(s.serviceSurveyDeliveries).where(eq(s.serviceSurveyDeliveries.id, id)))[0].state, "accepted");
  for (const error of [new DefinitiveRejection(), new BeforeProviderDispatch(new Error("offline")), new Error("timeout")]) {
    const next = await pending();
    await dispatchSurveyEmail(next, async () => { throw error; }, release, true);
    const r = (await db.select().from(s.serviceSurveyDeliveries).where(eq(s.serviceSurveyDeliveries.id, next)))[0];
    assert.equal(r.state, error.message === "timeout" ? "review" : "failed");
  }
  await assert.rejects(requestSurveyEmail(f.id, { resend: true }, "staff:a", release), /revisión/);
});
test("schema gap is unavailable rather than unanswered and optional queue cannot roll back performance transaction", async () => {
  const f = await fixture();
  await db.execute(sql`alter table service_survey_responses rename column overall to missing_overall`);
  try {
    assert.equal(await surveySchemaReady(), false);
    assert.equal((await serviceSurveyProjection(f.id)).status, "unavailable");
    await db.transaction(async tx => {
      await scheduleAutomaticSurveyTx(tx, { id: f.id }, "in_progress", "service_performed", "staff:a");
      await tx.execute(sql`select 1`);
    });
  } finally { await db.execute(sql`alter table service_survey_responses rename column missing_overall to overall`); }
});
