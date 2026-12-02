import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db, pool, closeAccountDatabase } from "./db";
import { contestParticipants, contests, contestSnapshots } from "@shared/contestSchema";
import { DEFAULT_CONTESTS, type Participant } from "@shared/contest";
import { calculateContest } from "./services/contestCalculation";
import { previewContestEmail, sendContestPreview, sendContestTest, type ContestTransport } from "./services/contestEmail";
import { markBeforeProviderDispatch } from "./services/durableDelivery";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";

test("test-send approval is persisted, actor/photo/content-bound, isolated from real recipients and required on final send", { timeout: 60000 }, async () => {
  assertIsolatedTestTarget(process.env);
  const captured: Array<{ to: string; subject: string; html: string; operation: string; cc: string[] }> = [];
  const transport: ContestTransport = { readiness: async () => ({ ready: true, reason: "Synthetic provider" }),
    send: async (to, subject, html, _attachment, operation, context) => {
      captured.push({ to, subject, html, operation: operation!, cc: context!.cc ?? [] }); return true;
    } };
  const p = (id: string, contestId: Participant["contestId"], kind: Participant["kind"] = "competitor"): Participant => ({
    id, userId: id, email: `${id}@staff.test`, name: id, contestId, teamKey: id, teamName: id, kind, matchStatus: "matched",
  });
  const participants = [p("admin", "branches", "admin"), p("other", "branches", "admin"),
    p("branch", "branches"), p("agent", "call_center"), p("manager", "call_center", "manager")];
  try {
    for (const person of participants) await pool.query("INSERT INTO users(id,email,full_name) VALUES($1,$2,$3)", [person.id, person.email, person.name]);
    await pool.query("INSERT INTO user_roles(user_id,role) SELECT id,'super_admin' FROM users");
    await db.insert(contests).values(DEFAULT_CONTESTS);
    await db.insert(contestParticipants).values(participants);
    const data = calculateContest({ contests: DEFAULT_CONTESTS, participants, overrides: [],
      leads: [{ id: "private-lead", reference: "RK-SYNTHETIC", generatorId: "branch", generatorName: "branch",
        submittedAt: "2026-11-25T18:00:00Z", programmedAt: "2026-11-26T18:00:00Z", inventory: true, stage: "confirmed",
        email: "CUSTOMER-SECRET@example.test", phone: "5512345678" }],
      asOf: "2026-11-30T20:00:00Z", capturedAt: "2026-11-30T20:00:00Z" });
    const snapshotId = randomUUID();
    await db.insert(contestSnapshots).values({ id: snapshotId, label: "Synthetic photo", cutAt: new Date(data.asOf),
      actorId: "admin", data });
    const preview = (draft = {}, contestId: "branches" | "call_center" = "branches") =>
      previewContestEmail("admin", snapshotId, contestId, "all", ["copy@staff.test"], draft, "admin@staff.test", transport);
    const first = await preview({ subject: "El avance de hoy", intro: "<script>Hola equipo</script>" });
    assert.equal(first.testDefaultEmail, "admin@staff.test"); assert.equal(first.testApproved, false);
    assert.match(first.messages[0].html, /&lt;script&gt;Hola equipo/);
    assert.doesNotMatch(first.messages[0].html, /<script>|CUSTOMER-SECRET|5512345678/);
    await assert.rejects(sendContestPreview("admin", first.previewToken, first.contentRevision, true, transport), /Envía una prueba/);
    await assert.rejects(sendContestPreview("other", first.previewToken, first.contentRevision, true, transport), /vista previa/);
    await assert.rejects(sendContestTest("admin", first.previewToken, "branch", undefined, randomUUID(), undefined, transport), /correo verificado/);
    const key = randomUUID();
    const result = await sendContestTest("admin", first.previewToken, "branch", undefined, key, "admin@staff.test", transport);
    assert.equal(result.testApproved, true);
    assert.deepEqual(captured.map(m => [m.to, m.cc]), [["admin@staff.test", []]]);
    assert.equal(captured[0].subject, "[PRUEBA] El avance de hoy");
    assert.equal(captured[0].html, first.messages[0].html, "test uses exact recipient's real persisted HTML and numbers");
    await sendContestTest("admin", first.previewToken, "branch", undefined, key, "admin@staff.test", transport);
    assert.equal(captured.length, 1, "same operation cannot send twice");
    await assert.rejects(sendContestTest("admin", first.previewToken, "branch", ["elsewhere@staff.test"], key, undefined, transport), /operación de prueba cambió/);
    await assert.rejects(sendContestPreview("admin", first.previewToken, first.contentRevision, false, transport), /Confirma/);
    await assert.rejects(sendContestPreview("admin", first.previewToken, "bad revision", true, transport), /Confirma/);
    const sent = await sendContestPreview("admin", first.previewToken, first.contentRevision, true, transport);
    assert.equal(sent.results[0].status, "accepted");
    assert.equal(captured[1].to, "branch@staff.test");
    assert.deepEqual(captured[1].cc, ["copy@staff.test"]);
    assert.equal(captured[1].subject, first.messages[0].subject);
    assert.equal(captured[1].html, first.messages[0].html);
    await sendContestPreview("admin", first.previewToken, first.contentRevision, true, transport);
    assert.equal(captured.length, 2);
    const logs = (await pool.query("select status,payload,recipient,cc from contest_email_log")).rows;
    assert.equal(logs.filter(l => l.payload.kind === "test" && l.status === "accepted").length, 1);
    assert.equal(logs.filter(l => l.payload.kind === "team" && l.status === "accepted").length, 1);
    assert.deepEqual(logs.find(l => l.payload.kind === "test").cc, []);
    const resumed = await preview({ subject: first.subject, intro: first.intro });
    assert.equal(resumed.testApproved, true, "reopening identical frozen content retains persisted test approval");
    assert.notEqual(resumed.previewToken, first.previewToken);

    const second = await preview({ subject: "Asunto nuevo", intro: "Otra introducción" });
    assert.notEqual(second.contentRevision, first.contentRevision);
    await assert.rejects(sendContestPreview("admin", second.previewToken, second.contentRevision, true, transport), /Envía una prueba/);
    const third = await preview({ subject: "Asunto nuevo", intro: "Introducción editada" });
    await assert.rejects(sendContestTest("admin", second.previewToken, "branch", undefined, randomUUID(), "admin@staff.test", transport), /venció o cambió/);
    const failed: ContestTransport = { ...transport, send: async () => { throw markBeforeProviderDispatch(new Error("Synthetic rejection")); } };
    const failedResult = await sendContestTest("admin", third.previewToken, "branch", undefined, randomUUID(), "admin@staff.test", failed);
    assert.equal(failedResult.testApproved, false); assert.equal(failedResult.results[0].status, "failed");
    assert.match(failedResult.results[0].reason!, /rechazó|permitió/);
    await assert.rejects(sendContestPreview("admin", third.previewToken, third.contentRevision, true, transport), /Envía una prueba/);
    const uncertain: ContestTransport = { ...transport, send: async () => { throw new Error("Synthetic timeout, no acceptance identity"); } };
    const unknownKey = randomUUID();
    assert.equal((await sendContestTest("admin", third.previewToken, "branch", undefined, unknownKey, "admin@staff.test", uncertain)).testApproved, false);
    assert.equal((await sendContestTest("admin", third.previewToken, "branch", undefined, unknownKey, "admin@staff.test", transport)).results[0].status, "review");
    await assert.rejects(sendContestTest("admin", third.previewToken, "branch", undefined, randomUUID(), "admin@staff.test", transport), /resultado incierto/);
    const reopenedUncertain = await preview({ subject: third.subject, intro: third.intro });
    assert.equal(reopenedUncertain.testApproved, false);
    await assert.rejects(sendContestTest("admin", reopenedUncertain.previewToken, "branch", undefined, randomUUID(), "admin@staff.test", transport), /resultado incierto/,
      "regenerating identical content cannot silently retry an uncertain provider outcome");

    const cc = await preview({}, "call_center");
    assert.deepEqual(cc.messages[0].cc, ["copy@staff.test", "manager@staff.test"]);
    await sendContestTest("admin", cc.previewToken, "agent", ["david@staff.test"], randomUUID(), "admin@staff.test", transport);
    assert.equal(captured.at(-1)!.to, "david@staff.test"); assert.deepEqual(captured.at(-1)!.cc, []);
    assert.equal(captured.at(-1)!.html, cc.messages[0].html);
    await pool.query("UPDATE users SET is_active=false WHERE id='manager'");
    await assert.rejects(sendContestPreview("admin", cc.previewToken, cc.contentRevision, true, transport), /cuenta o su correo cambió/);
    await pool.query("UPDATE users SET is_active=true WHERE id='manager'");

    const fresh = await preview();
    await sendContestTest("admin", fresh.previewToken, "branch", undefined, randomUUID(), "admin@staff.test", transport);
    await pool.query(`UPDATE contest_email_log SET payload=jsonb_set(payload,'{expiresAt}','"2000-01-01T00:00:00Z"') WHERE preview_id=$1`, [fresh.previewToken]);
    await assert.rejects(sendContestPreview("admin", fresh.previewToken, fresh.contentRevision, true, transport), /venció o cambió/);
    // Generic observers use the same persisted preview/test/confirm controls,
    // without joining the scoring roster or receiving another team's position.
    for (const [id, email, name] of [
      ["logistics", "ops@u-storagelogistics.com", "Logistics staff"],
      ["jackie", "jackie@ustorage.com.mx", "Jackie"],
      ["alfonso", "alfonso.cuetara@ustorage.com.mx", "Alfonso Cuétara"],
      ["unknown", "central@u-storage.com.mx", "Unassigned staff"],
      ["explicit", "fcervantes@u-storage.com.mx", "Call center excluded"],
    ]) {
      await pool.query("INSERT INTO users(id,email,full_name) VALUES($1,$2,$3)", [id, email, name]);
      await pool.query("INSERT INTO user_roles(user_id,role) VALUES($1,'salesperson')", [id]);
    }
    const generic = await preview({ genericRecipientIds: "all" });
    const observers = generic.messages.filter(m => m.recipientId.startsWith("generic:"));
    assert.deepEqual(new Set(observers.map(m => m.email)), new Set([
      "ops@u-storagelogistics.com", "jackie@ustorage.com.mx", "alfonso.cuetara@ustorage.com.mx", "central@u-storage.com.mx",
    ]));
    assert.equal(generic.messages.some(m => m.email === "fcervantes@u-storage.com.mx"), false);
    assert.equal(observers.every(m => m.cc.length === 0 && !m.text.includes("Tu posición")), true);
    assert.match(observers[0].text, /Meta conjunta/);
    await assert.rejects(sendContestPreview("admin", generic.previewToken, generic.contentRevision, true, transport), /Envía una prueba/);
    await sendContestTest("admin", generic.previewToken, "generic:logistics", undefined, randomUUID(), "admin@staff.test", transport);
    assert.equal(captured.at(-1)!.to, "admin@staff.test");
    assert.equal(captured.at(-1)!.html, generic.messages.find(m => m.recipientId === "generic:logistics")!.html);
    assert.deepEqual(captured.at(-1)!.cc, []);
    await assert.rejects(sendContestPreview("admin", generic.previewToken, generic.contentRevision, false, transport), /Confirma/);
    const genericSent = await sendContestPreview("admin", generic.previewToken, generic.contentRevision, true, transport);
    assert.equal(genericSent.results.length, 5);
    const changedAudience = await preview({ genericRecipientIds: ["generic:logistics"], intro: "Nueva actualización" });
    await sendContestTest("admin", changedAudience.previewToken, "generic:logistics", undefined, randomUUID(), "admin@staff.test", transport);
    await pool.query("UPDATE users SET is_active=false WHERE id='logistics'");
    await assert.rejects(sendContestPreview("admin", changedAudience.previewToken, changedAudience.contentRevision, true, transport), /resumen general cambió/);
    await pool.query("UPDATE users SET is_active=true WHERE id='logistics'");
    await assert.rejects(preview({ genericRecipientIds: ["generic:explicit"] }), /no está autorizado/);
    await assert.rejects(preview({ genericRecipientIds: "all" }, "call_center"), /no a Call center/);
    const genericOnly = await previewContestEmail("admin", snapshotId, "branches", [], [], { genericRecipientIds: ["generic:logistics"] }, "admin@staff.test", transport);
    assert.deepEqual(genericOnly.messages.map(message => message.recipientId), ["generic:logistics"]);
    assert.equal((await pool.query("select count(*)::int as n from contest_participants")).rows[0].n, participants.length);
    const deleted = await preview();
    await sendContestTest("admin", deleted.previewToken, "branch", undefined, randomUUID(), "admin@staff.test", transport);
    await pool.query("UPDATE contest_snapshots SET deleted_at=now() WHERE id=$1", [snapshotId]);
    await assert.rejects(sendContestPreview("admin", deleted.previewToken, deleted.contentRevision, true, transport), /foto fue eliminada/);
    assert.equal((await pool.query("select count(*)::int as n from quotes")).rows[0].n, 0);
  } finally { await closeAccountDatabase(); }
});
