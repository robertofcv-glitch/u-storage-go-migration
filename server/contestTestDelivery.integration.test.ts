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
    await sendContestTest("admin", first.previewToken, "branch", undefined, randomUUID(), "admin@staff.test", transport);
    assert.equal(captured.length, 1, "a new random key cannot resend accepted evidence");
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
    assert.match(failedResult.results[0].reason!, /Bloqueado antes de enviar/);
    assert.match(failedResult.results[0].supportReference!, /^[0-9a-f-]{36}$/);
    await assert.rejects(sendContestPreview("admin", third.previewToken, third.contentRevision, true, transport), /Envía una prueba/);
    const fourth = await preview({ subject: "Prueba incierta independiente", intro: "Otra revisión" });
    const uncertain: ContestTransport = { ...transport, send: async () => { throw new Error("Synthetic timeout, no acceptance identity"); } };
    const unknownKey = randomUUID();
    assert.equal((await sendContestTest("admin", fourth.previewToken, "branch", undefined, unknownKey, "admin@staff.test", uncertain)).testApproved, false);
    assert.equal((await sendContestTest("admin", fourth.previewToken, "branch", undefined, unknownKey, "admin@staff.test", transport)).results[0].status, "review");
    await assert.rejects(sendContestTest("admin", fourth.previewToken, "branch", undefined, randomUUID(), "admin@staff.test", transport), /resultado incierto/);
    await assert.rejects(sendContestTest("admin", fourth.previewToken, "branch", ["another@staff.test"], randomUUID(), "admin@staff.test", transport), /resultado incierto/);
    const reopenedUncertain = await preview({ subject: fourth.subject, intro: fourth.intro });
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
    // Real shared sender and disposable storage, never a live connector.
    const { sendAutomatedSupportEmail } = await import("./services/supportInboxSend");
    const { InboxError } = await import("./services/supportGmailProvider");
    const { SUPPORT_MAILBOX, SUPPORT_SENDER_NAME } = await import("@shared/emailInbox");
    const { mailboxTransaction, ensureSharedMailbox } = await import("./services/supportInboxRepository");
    assert.ok(process.env.ISOLATED_TEST_MANIFEST);
    process.env.MIGRATION_MODE = "false";
    await pool.query(`INSERT INTO support_mailboxes(id,address,sender_name,connection_id,environment,cutoff,
      read_enabled,send_enabled,verified_at,transactional_policy,approved_by,approval_digest)
      VALUES('email:development',$1,$2,'fixture-connection','development',now()-interval '1 hour',
        false,true,now(),'allow','fixture-owner','fixture')`, [SUPPORT_MAILBOX, SUPPORT_SENDER_NAME]);
    await mailboxTransaction(async (client, mailbox) => ensureSharedMailbox(client, mailbox!));
    let providerCalls = 0, mode = "";
    const provider: import("./services/supportGmailProvider").GmailProvider = {
      connections: async () => [{ id: mode === "binding" ? "wrong-fixture" : "fixture-connection", name: "Fixture" }],
      profile: async () => {
        if (mode === "permission") throw new InboxError("PROVIDER_PERMISSION", "PRIVATE provider failure", 403);
        return { emailAddress: mode === "wrong-mailbox" ? "other@example.test" : SUPPORT_MAILBOX, historyId: "fixture" };
      },
      send: async raw => {
        providerCalls++;
        const mime = Buffer.from(raw, "base64url").toString();
        assert.doesNotMatch(mime, /Cc:|Bcc:|copy@staff.test|manager@staff.test/i);
        if (mode === "reject") throw new InboxError("PROVIDER_PERMISSION", "PRIVATE provider rejection", 403);
        if (mode === "timeout") throw new Error("PRIVATE uncertain response");
        return { id: `fixture-${providerCalls}`, threadId: `fixture-thread-${providerCalls}` };
      },
      list: async () => ({}), history: async () => ({}), get: async () => { throw Error("No inbox reads"); },
    };
    const sharedTransport: ContestTransport = { readiness: transport.readiness,
      send: (to, subject, html, attachment, operation, context) =>
        sendAutomatedSupportEmail(to, subject, html, attachment, operation, context, provider) };
    for (const scenario of ["takeover", "binding", "wrong-mailbox", "permission", "intent-storage", "storage", "reject", "timeout", "late-write"]) {
      mode = scenario;
      await pool.query("UPDATE support_mailboxes SET verified_at=now() WHERE id='email:development'");
      const sample = await preview({ subject: `Synthetic boundary ${scenario}` });
      if (scenario === "takeover") await pool.query(`INSERT INTO support_tickets(mailbox_id,subject,participants,human_takeover)
        VALUES('email:shared','Fixture','["admin@staff.test"]',true)`);
      const storageTable = scenario === "intent-storage" ? "support_email_messages" : "delivery_operations";
      if (["intent-storage", "storage", "late-write"].includes(scenario)) await pool.query(`
        CREATE FUNCTION fixture_contest_storage() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'PRIVATE storage payload' USING ERRCODE='42501'; END $$;
        CREATE TRIGGER fixture_contest_storage BEFORE ${scenario === "late-write" ? "UPDATE" : "INSERT"} ON ${storageTable}
        FOR EACH ROW ${scenario === "late-write" ? "WHEN (NEW.state='accepted')" : ""} EXECUTE FUNCTION fixture_contest_storage()`);
      const beforeCalls = providerCalls;
      let boundary;
      try {
        boundary = await sendContestTest("admin", sample.previewToken, "branch", undefined, randomUUID(), "admin@staff.test", sharedTransport);
      } finally {
        if (["intent-storage", "storage", "late-write"].includes(scenario)) await pool.query(`
          DROP TRIGGER fixture_contest_storage ON ${storageTable}; DROP FUNCTION fixture_contest_storage()`);
        await pool.query("UPDATE support_tickets SET human_takeover=false");
      }
      const outcome = boundary.results[0];
      assert.equal(boundary.testApproved, false);
      assert.match(outcome.supportReference!, /^[0-9a-f-]{36}$/);
      assert.equal(providerCalls - beforeCalls, ["reject", "timeout", "late-write"].includes(scenario) ? 1 : 0);
      assert.equal(outcome.status, ["timeout", "late-write"].includes(scenario) ? "review" : "failed");
      assert.match(outcome.reason!, scenario === "takeover" ? /atención humana/ : scenario === "binding" ? /conexión de Gmail/ :
        scenario === "wrong-mailbox" ? /remitente aprobado/ : scenario === "permission" ? /verificar el acceso/ :
        ["intent-storage", "storage"].includes(scenario) ? /almacenamiento/ :
        scenario === "reject" ? /rechazó explícitamente/ : /Requiere revisión/);
      const persisted = (await pool.query("SELECT payload FROM contest_email_log WHERE id=$1", [outcome.supportReference])).rows[0].payload;
      assert.equal(persisted.stage, ["reject"].includes(scenario) ? "provider-rejected" :
        ["timeout", "late-write"].includes(scenario) ? "uncertain" : "before-provider");
      assert.doesNotMatch(JSON.stringify(persisted.reason), /PRIVATE/);
      if (["timeout", "late-write"].includes(scenario))
        await assert.rejects(sendContestTest("admin", sample.previewToken, "branch", undefined, randomUUID(), "admin@staff.test", sharedTransport), /resultado incierto/);
      else {
        const originalKey = (await pool.query("SELECT preview_id FROM contest_email_log WHERE id=$1", [outcome.supportReference])).rows[0].preview_id.split(":").at(-1);
        const repeat = await sendContestTest("admin", sample.previewToken, "branch", undefined, originalKey, "admin@staff.test", sharedTransport);
        assert.equal(repeat.results[0].supportReference, outcome.supportReference);
      }
      assert.equal(providerCalls - beforeCalls, ["reject", "timeout", "late-write"].includes(scenario) ? 1 : 0, "new keys never replay a retained test");
    }
    const partial = await preview({ subject: "Synthetic partial approval" });
    const partialAccepted = await sendContestTest("admin", partial.previewToken, "branch", ["first@staff.test"], randomUUID(), undefined, transport);
    assert.equal(partialAccepted.testApproved, true);
    await pool.query(`UPDATE contest_email_log SET created_at=now()+interval '1 day'
      WHERE payload->>'kind'='test' AND payload->>'contentRevision'=$1`, [partial.contentRevision]);
    const partialFailure = await sendContestTest("admin", partial.previewToken, "branch", ["first@staff.test", "second@staff.test"], randomUUID(), undefined,
      { ...transport, send: async () => { throw markBeforeProviderDispatch(new Error("Fixture blocked")); } });
    assert.equal(partialFailure.testApproved, false, "request order, not an older transaction's timestamp or success, governs approval");
    assert.equal(partialFailure.results.filter(row => row.status === "accepted").length, 1);
    await assert.rejects(sendContestPreview("admin", partial.previewToken, partial.contentRevision, true, transport), /Envía una prueba/);
    const repaired = await sendContestTest("admin", partial.previewToken, "branch", ["first@staff.test", "second@staff.test"], randomUUID(), undefined, transport);
    assert.equal(repaired.testApproved, true, "a new explicit test may recover a proven pre-dispatch failure; earlier accepted recipients are not resent");
    assert.equal(repaired.results.filter(row => row.status === "accepted").length, 2);
    const readinessPreview = await preview({ subject: "Synthetic readiness block" });
    const notReady = await sendContestTest("admin", readinessPreview.previewToken, "branch", undefined, randomUUID(), "admin@staff.test",
      { ...transport, readiness: async () => ({ ready: false, reason: "Fixture paused" }) });
    assert.equal(notReady.testApproved, false);
    assert.match(notReady.results[0].reason!, /Bloqueado antes de enviar/);
    const latePreview = await preview({ subject: "Synthetic accepted but contest result write failed" });
    await pool.query(`CREATE FUNCTION fixture_contest_result() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'PRIVATE fixture' USING ERRCODE='42501'; END $$;
      CREATE TRIGGER fixture_contest_result BEFORE UPDATE ON contest_email_log
      FOR EACH ROW WHEN (NEW.status='accepted' AND NEW.payload->>'kind'='test') EXECUTE FUNCTION fixture_contest_result()`);
    try {
      await assert.rejects(sendContestTest("admin", latePreview.previewToken, "branch", undefined, randomUUID(), "admin@staff.test", transport),
        (error: any) => error.status === 503 && /^[0-9a-f-]{36}$/.test(error.supportReference));
    } finally {
      await pool.query("DROP TRIGGER fixture_contest_result ON contest_email_log; DROP FUNCTION fixture_contest_result()");
    }
    await assert.rejects(sendContestTest("admin", latePreview.previewToken, "branch", undefined, randomUUID(), "admin@staff.test", transport), /resultado incierto/);
    const lateReopened = await preview({ subject: latePreview.subject, intro: latePreview.intro });
    assert.equal(lateReopened.testApproved, false);
    process.env.MIGRATION_MODE = "true";
    const deleted = await preview();
    await sendContestTest("admin", deleted.previewToken, "branch", undefined, randomUUID(), "admin@staff.test", transport);
    await pool.query("UPDATE contest_snapshots SET deleted_at=now() WHERE id=$1", [snapshotId]);
    await assert.rejects(sendContestPreview("admin", deleted.previewToken, deleted.contentRevision, true, transport), /foto fue eliminada/);
    assert.equal((await pool.query("select count(*)::int as n from quotes")).rows[0].n, 0);
  } finally { await closeAccountDatabase(); }
});
