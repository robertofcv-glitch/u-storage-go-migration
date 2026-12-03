import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { contests, contestParticipants, contestSnapshots } from "@shared/contestSchema";
import { DEFAULT_CONTESTS } from "@shared/contest";
import { contestAdmin, takeContestSnapshot, projectContest, readContestView, initializeContests } from "./services/contestStore";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";
import express from "express";
import { contestRouter } from "./contestRouter";

test("ranking photos are live-only, additive, repeat-safe, private and frozen without touching quotes", { timeout: 60000 }, async () => {
  assertIsolatedTestTarget(process.env);
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.clerkLocalUserId = req.get("x-fixture-user"); next(); });
  app.use("/api", contestRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const request = (path = "", user = "admin", method = "GET", body?: object) => fetch(
    `http://127.0.0.1:${(server.address() as any).port}/api/admin/contests${path}`, {
      method, headers: { "Content-Type": "application/json", ...(user ? { "x-fixture-user": user } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  try {
    await pool.query(`INSERT INTO users(id,email,full_name) VALUES('admin','contest-admin@example.test','Contest Admin'),
      ('seller','seller@example.test','Seller'),('other','other@example.test','Other');
      INSERT INTO quotes(id,quote_number,from_address,to_address,home_size,service_mode,quote_origin,created_by_admin_id,is_partial,commercial_stage)
      VALUES('contest-lead','TEST-CONTEST','Origin','Destination','studio','general_point_to_point','assisted','seller',false,'confirmed');
      INSERT INTO quote_activity_log(quote_id,action_type,actor_id,actor_type,description,created_at)
      VALUES('contest-lead','quote_submitted','seller','admin','Synthetic submission','2026-11-25 12:00:00');
      INSERT INTO quote_status_history(quote_id,from_status,to_status,actor_id,actor_type,created_at)
      VALUES('contest-lead','sent','confirmed','admin','admin','2026-11-26 12:00:00');
      UPDATE quotes SET updated_at='2026-11-26' WHERE id='contest-lead';
      INSERT INTO inventory_items(quote_id,item_name,quantity) VALUES('contest-lead','Synthetic box',1)`);
    await db.insert(contests).values(DEFAULT_CONTESTS.map(c => ({ ...c, settings: { ...c.settings, ownerId: "admin" } })));
    await db.insert(contestParticipants).values([
      { id: "admin", contestId: "branches", userId: "admin", email: "admin@example.test", name: "Admin", teamKey: "admin", teamName: "Admin", kind: "admin", matchStatus: "matched" },
      { id: "seller", contestId: "branches", userId: "seller", email: "seller@example.test", name: "Seller", teamKey: "roma", teamName: "Roma", kind: "competitor", matchStatus: "matched" },
    ]);
    await pool.query(`INSERT INTO platform_roles(id,slug,name) VALUES('contest-read-role','contest_reader','Contest reader');
      INSERT INTO platform_role_modules(role_id,module_key) VALUES('contest-read-role','module:quotes');
      INSERT INTO user_roles(user_id,role) VALUES('admin','super_admin'),('seller','contest_reader'),('other','contest_reader')`);
    await assert.rejects(initializeContests("seller"), /current superadmin/);
    const original = (await pool.query("SELECT to_jsonb(q) AS row FROM quotes q WHERE id='contest-lead'")).rows[0];
    assert.equal(await contestAdmin(db, "seller"), false);
    await assert.rejects(takeContestSnapshot("seller", randomUUID()), /Contest admin/);
    const id = randomUUID();
    await takeContestSnapshot("admin", id);
    await takeContestSnapshot("admin", id);
    const saved = (await db.select().from(contestSnapshots).where(eq(contestSnapshots.id, id)))[0];
    const data = saved.data as any;
    assert.match(saved.label, /^Foto /);
    assert.equal(data.asOf, data.capturedAt);
    assert.equal(data.contests[0].rows[0].points, 1);
    assert.equal(data.details[0].generatorId, "seller", "same assisted-creator credit");
    assert.equal(data.goal.moves, 1);
    assert.equal(projectContest(data, "other", false).details.length, 0);
    assert.equal(projectContest(data, "seller", false).details.length, 1);
    assert.equal(projectContest(data, "seller", false).general.length, 0);
    assert.deepEqual((await pool.query("SELECT to_jsonb(q) AS row FROM quotes q WHERE id='contest-lead'")).rows[0], original);
    await pool.query("UPDATE quotes SET commercial_stage='lost' WHERE id='contest-lead'");
    const frozen = (await db.select().from(contestSnapshots).where(eq(contestSnapshots.id, id)))[0].data as any;
    const live = await readContestView("admin", false);
    assert.equal(frozen.contests[0].rows[0].points, 1);
    assert.equal(live.report!.contests[0].rows[0].points, 0);
    assert.equal((await db.execute(sql`select count(*)::int as n from contest_snapshots`)).rows[0].n, 1);
    assert.equal((await request("", "")).status, 401);
    const ownView = await (await request("", "seller")).json() as any;
    assert.equal(ownView.canManage, false);
    assert.equal(ownView.report.details.length, 1);
    const othersView = await (await request("", "other")).json() as any;
    assert.equal(othersView.report.details.length, 0);
    for (const [url, method, body] of [
      ["/snapshots", "POST", { id: randomUUID() }],
      [`/snapshots/${id}`, "GET", undefined], [`/snapshots/${id}.xlsx`, "GET", undefined],
      [`/snapshots/${id}`, "DELETE", undefined],
      ["/emails/preview", "POST", { snapshotId: id, contestId: "branches", participantIds: "all", cc: [] }],
    ] as const) assert.equal((await request(url, "seller", method, body)).status, 403, `${method} ${url}`);
    assert.equal((await request("/snapshots", "admin", "POST", { id: randomUUID(), cutLocal: "2026-11-30T12:00" })).status, 400, "past-date requests are rejected");
    const exported = await request(`/snapshots/${id}.xlsx`);
    assert.equal(exported.status, 200);
    assert.match(exported.headers.get("content-type")!, /spreadsheetml/);
    assert.equal((await request(`/snapshots/${id}`, "admin", "PATCH", { label: "Renamed photo" })).status, 200);
    assert.equal((await request(`/snapshots/${id}`, "admin", "PATCH", { isFinal: true })).status, 409);
    const emailPreview = await (await request("/emails/preview", "admin", "POST", {
      snapshotId: id, contestId: "branches", participantIds: "all", cc: [],
    })).json() as any;
    assert.equal(emailPreview.messages.length, 1);
    assert.equal(emailPreview.readiness.ready, false);
    assert.equal((await request("/emails/send", "admin", "POST", { previewToken: emailPreview.previewToken, key: randomUUID(),
      contentRevision: emailPreview.contentRevision, confirm: true })).status, 409, "test is required even if a client bypasses the disabled button");
    assert.equal((await request("/emails/test", "seller", "POST", { previewToken: emailPreview.previewToken,
      recipientId: "seller", key: randomUUID(), testEmails: ["test@example.test"] })).status, 403);
    assert.equal(othersView.report.individuals[0].points, 0, "all viewers see current individual aggregate without peer lead details");
    await db.insert(contestParticipants).values({ id: "other-admin", contestId: "branches", userId: "other",
      email: "other-admin@example.test", name: "Other admin", teamKey: "administration", teamName: "Admin", kind: "admin", matchStatus: "matched" });
    assert.equal((await request("/branches/settings", "other", "PUT", { version: 1, settings: DEFAULT_CONTESTS[0].settings })).status, 403,
      "a historical contest admin does not grant superadmin configuration authority");
    const restricted = await (await request("", "other")).json() as any;
    assert.equal(restricted.canManage, false);
    assert.deepEqual(restricted.snapshots, []);
    assert.deepEqual(restricted.unmatched, []);
    assert.deepEqual(restricted.unassigned, []);
    assert.deepEqual(restricted.report.details, []);
    for (const [url, method, body] of [
      [`/snapshots/${id}`, "GET", undefined], [`/snapshots/${id}.xlsx`, "GET", undefined],
      [`/emails/recipients?snapshotId=${id}`, "GET", undefined],
      ["/snapshots", "POST", { id: randomUUID() }],
      [`/snapshots/${id}`, "PATCH", { label: "Not allowed" }],
      [`/snapshots/${id}`, "DELETE", undefined],
      ["/participants", "POST", {}], ["/leads/test/override", "PUT", {}],
      ["/emails/preview", "POST", { snapshotId: id, contestId: "branches", participantIds: "all", cc: [] }],
      ["/emails/test", "POST", {}], ["/emails/send", "POST", {}],
    ] as const) assert.equal((await request(url, "other", method, body)).status, 403, `old admin cannot ${method} ${url}`);
    // Having a superadmin assignment in addition to a selected ordinary role
    // must not silently elevate the selected role.
    await pool.query("INSERT INTO user_roles(user_id,role) VALUES('other','super_admin')");
    assert.equal(await contestAdmin(db, "other", "contest_reader"), false);
    assert.equal((await readContestView("other", false, "contest_reader")).canManage, false);
    assert.equal(await contestAdmin(db, "other", "super_admin"), true);
    // Superadmin authority no longer depends on a contest-roster admin row.
    await pool.query("DELETE FROM contest_participants WHERE id='other-admin'");
    assert.equal(await contestAdmin(db, "other", "super_admin"), true);
    await pool.query("UPDATE user_roles SET is_active=false WHERE user_id='other' AND role='super_admin'");
    assert.equal(await contestAdmin(db, "other", "super_admin"), false);
    await pool.query(`INSERT INTO users(id,email,full_name) VALUES
      ('no-leads','no-leads@example.test','Staff without leads'),('client-only','client-only@example.test','Customer');
      INSERT INTO user_roles(user_id,role) VALUES('no-leads','contest_reader'),('client-only','client')`);
    const availableAccounts = (await readContestView("admin", false)).unassigned;
    assert.ok(availableAccounts.some(account => account.userId === "no-leads"), "staff need not generate a lead before an admin can assign them");
    assert.equal(availableAccounts.some(account => account.userId === "client-only"), false, "customer accounts are not staff assignment choices");
    await pool.query("INSERT INTO users(id,email,full_name) VALUES('named-account','subgerente.marianoescobedo@u-storage.com.mx','Synthetic display name'); INSERT INTO user_roles(user_id,role) VALUES('named-account','contest_reader')");
    const participant = { contestId: "branches", userId: "named-account", email: "subgerente.marianoescobedo@u-storage.com.mx",
      teamKey: "branch-16", teamName: "Mariano Escobedo", kind: "competitor" };
    assert.equal((await request("/participants", "admin", "POST", participant)).status, 400, "identified account cannot join Mariano Escobedo");
    assert.equal((await request("/participants", "admin", "POST", { ...participant, teamKey: "branch-6", teamName: "Anzures - Polanco" })).status, 200);
    const move = { contestId: "branches", userId: "seller", email: "seller@example.test",
      teamKey: "branch-2", teamName: "Narvarte", kind: "competitor" };
    assert.equal((await request("/participants/seller", "admin", "PUT", move)).status, 200,
      "a normal branch transfer replaces the existing assignment without multiple-team approval");
    const transferred = (await pool.query("SELECT * FROM contest_participants WHERE id='seller'")).rows[0];
    assert.equal(transferred.team_key, "branch-2");
    assert.equal(transferred.team_name, "Narvarte");
    assert.equal(transferred.match_status, "manual");
    assert.equal(Number((await pool.query("SELECT count(*) n FROM contest_participants WHERE user_id='seller' AND kind='competitor'")).rows[0].n), 1);
    assert.equal((await request("/participants", "admin", "POST", { ...move, teamKey: "branch-3", teamName: "Tlalpan 949" })).status, 409,
      "moving is not permission to add a second branch");
    assert.equal((await request("/participants/seller", "seller", "PUT", move)).status, 403);
    assert.equal((await request("/participants", "admin", "POST", { ...move, userId: "other", email: "other@example.test" })).status, 200,
      "an active registered staff account can be assigned from the unassigned list");
    assert.equal((await request("/participants/seller", "admin", "PUT", { ...move, contestId: "call_center" })).status, 400,
      "branch transfers cannot bypass the named call-center roster");
    assert.equal((await request("/participants", "admin", "POST", { ...move, userId: "missing-user" })).status, 400,
      "an unmatched email without a registered staff account cannot be assigned");
    // Only the synthetic isolated database is modified. No outbound command is
    // exercised by branch creation or transfers.
    const frozenBeforeTransfer = (await pool.query("select data from contest_snapshots where id=$1", [id])).rows;
    const emailsBeforeTransfer = (await pool.query("select to_jsonb(e) row from contest_email_log e order by id")).rows;
    await pool.query(`UPDATE users SET email='sanantonio@u-storage.com.mx',full_name='Synthetic San Antonio' WHERE id='seller';
      UPDATE contest_participants SET email='sanantonio@u-storage.com.mx',team_key='branch-7',team_name='Periférico San Antonio' WHERE id='seller';
      UPDATE quotes SET commercial_stage='confirmed' WHERE id='contest-lead'`);
    const sanMove = { ...move, teamKey: "branch-1", teamName: "FORGED NAME" };
    for (let i = 0; i < 2; i++)
      assert.equal((await request("/participants/seller", "admin", "PUT", sanMove)).status, 200, "San Antonio transfer and retry need no multiple exception");
    let fresh = await readContestView("admin", false);
    assert.equal(fresh.report!.participants.filter(p => p.userId === "seller").length, 1);
    assert.equal(fresh.report!.participants.find(p => p.id === "seller")!.teamName, "Roma", "server resolves the canonical name");
    assert.equal(fresh.report!.contests.find(c => c.id === "branches")!.rows.find(r => r.teamKey === "branch-1")!.points, 1);
    assert.equal(fresh.report!.contests.find(c => c.id === "branches")!.rows.some(r => r.teamKey === "branch-7" && r.userIds.includes("seller")), false);
    assert.match(fresh.report!.individuals!.find(r => r.userIds.includes("seller"))!.tag, /Roma/);
    assert.equal((await request("/participants/seller", "admin", "PUT", { ...sanMove, teamKey: "unknown-forged" })).status, 400);
    assert.equal((await request("/participants/seller", "admin", "PUT", { ...sanMove, userId: "other" })).status, 409);
    const second = { ...sanMove, teamKey: "branch-3", confirmMultiple: true, reason: "Synthetic approved dual membership" };
    assert.equal((await request("/participants", "admin", "POST", second)).status, 200);
    assert.equal((await request("/participants", "admin", "POST", second)).status, 200, "repeated create is idempotent");
    assert.equal((await request("/participants/seller", "admin", "PUT", { ...sanMove, teamKey: "branch-2" })).status, 200,
      "moving the selected member of an approved pair does not need a new exception");
    assert.equal((await request("/participants/seller", "admin", "PUT", { ...sanMove, teamKey: "branch-3" })).status, 409,
      "a move cannot collide with the other membership");
    assert.equal((await request("/participants", "admin", "POST", { ...second, teamKey: "branch-4" })).status, 409, "third memberships remain prohibited");
    fresh = await readContestView("admin", false);
    assert.deepEqual(fresh.report!.participants.filter(p => p.userId === "seller").map(p => p.teamKey).sort(), ["branch-2", "branch-3"]);
    assert.equal(fresh.report!.goal.moves, 1, "approved two-branch credit never doubles the shared goal");
    assert.equal(fresh.report!.individuals!.find(r => r.userIds.includes("seller"))!.points, 1, "individual points are deduplicated");
    for (const user of ["", "seller", "other"])
      assert.equal((await request("/branches", user, "POST", { name: "Unauthorized branch" })).status, user ? 403 : 401);
    for (const name of ["", "   ", "x".repeat(151)])
      assert.equal((await request("/branches", "admin", "POST", { name })).status, 400);
    const branchResponse = await request("/branches", "admin", "POST", { name: "  Nueva   Sucúrsal  " });
    assert.equal(branchResponse.status, 200);
    const createdBranch = (await branchResponse.json() as any).branch;
    assert.equal(createdBranch.name, "Nueva Sucúrsal");
    assert.match(createdBranch.key, /^challenge-/);
    const duplicate = await request("/branches", "admin", "POST", { name: "nueva sucursal" });
    assert.equal(duplicate.status, 409);
    assert.deepEqual((await duplicate.json() as any).existingBranch, createdBranch);
    assert.equal((await request("/branches", "admin", "POST", { name: " periférico SAN antonio " })).status, 409);
    let savedContest = (await db.select().from(contests).where(eq(contests.id, "branches")))[0];
    const { ownerId: _owner, branchCatalog: _catalog, ...editableSettings } = savedContest.settings as any;
    const concurrent = await Promise.all([
      request("/branches", "admin", "POST", { name: "Equipo simultáneo" }),
      request("/branches/settings", "admin", "PUT", { version: savedContest.version, settings: editableSettings }),
      request("/participants/seller", "admin", "PUT", { ...sanMove, teamKey: createdBranch.key }),
    ]);
    assert.equal(concurrent[0].status, 200);
    assert.ok([200, 409].includes(concurrent[1].status), "version conflict is explicit if creation wins the shared lock");
    assert.equal(concurrent[2].status, 200);
    savedContest = (await db.select().from(contests).where(eq(contests.id, "branches")))[0];
    assert.equal((await request("/branches/settings", "admin", "PUT", {
      version: savedContest.version, settings: editableSettings,
    })).status, 200, "ordinary settings retry retains catalog and owner");
    const races = await Promise.all(["  Equipo   Único ", "equipo unico"].map(name => request("/branches", "admin", "POST", { name })));
    assert.deepEqual(races.map(r => r.status).sort(), [200, 409], "concurrent normalized names create exactly one destination");
    fresh = await readContestView("admin", false);
    const catalog = fresh.report!.contests.find(c => c.id === "branches")!.settings.branchCatalog!;
    assert.ok(catalog.some(b => b.key === "roma"), "legitimate persisted legacy identities remain selectable");
    assert.ok(catalog.some(b => b.key === createdBranch.key));
    assert.ok(catalog.some(b => b.name === "Equipo simultáneo"), "empty branches survive reload and settings saves");
    assert.equal(catalog.filter(b => /equipo .nico/i.test(b.name)).length, 1);
    assert.equal(fresh.report!.contests.find(c => c.id === "branches")!.settings.ownerId, "admin");
    assert.equal(fresh.report!.participants.filter(p => p.userId === "seller").length, 2, "transfers never resurrect seeded membership");
    assert.deepEqual((await pool.query("select data from contest_snapshots where id=$1", [id])).rows, frozenBeforeTransfer);
    assert.deepEqual((await pool.query("select to_jsonb(e) row from contest_email_log e order by id")).rows, emailsBeforeTransfer,
      "transfers/branch creation never alter prepared or sent communication");
    assert.equal((await request(`/snapshots/${id}`, "admin", "DELETE")).status, 200);
    assert.equal((await request(`/snapshots/${id}`)).status, 404);
    assert.equal((await readContestView("admin", false)).snapshots.length, 0);
    assert.equal(Number((await pool.query("select count(*) as n from contest_email_log")).rows[0].n), 1, "deleting photo retains email evidence");
    const hidden = (await db.select().from(contestSnapshots).where(eq(contestSnapshots.id, id)))[0];
    assert.deepEqual(hidden.data, saved.data, "metadata edits/deletion never rewrite standings");
    await pool.query("ALTER TABLE contest_email_log RENAME TO contest_email_log_unavailable");
    assert.equal((await (await request()).json() as any).schemaReady, false);
    await pool.query("ALTER TABLE contest_email_log_unavailable RENAME TO contest_email_log");
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); await closeAccountDatabase(); }
});
