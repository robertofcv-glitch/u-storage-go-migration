import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { pool, db, closeAccountDatabase } from "./db";
import { contests, contestParticipants } from "@shared/contestSchema";
import { DEFAULT_CONTESTS, type ContestData } from "@shared/contest";
import { readContestView, takeContestSnapshot } from "./services/contestStore";
import { updateAccount } from "./accountUpdate";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";
import { genericAudience } from "./services/contestGenericRecipients";

test("initialized contest uses linked current account names and freezes each photo without relinking", async () => {
  assertIsolatedTestTarget(process.env);
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.clerkLocalUserId = "names-admin"; next(); });
  app.patch("/accounts/:userId", updateAccount);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  try {
    await pool.query(`INSERT INTO users(id,email,full_name,first_name,last_name) VALUES
      ('names-admin','admin@names.test','Admin',null,null),
      ('renamed','renamed@names.test','Edgar Valentin Rueda Sarabia',null,null),
      ('compound','compound@names.test','Stale full name',' Ana María ',' De la Cruz García '),
      ('legacy','legacy@names.test','Legacy Full Name',null,null),
      ('wrong-link','wrong@names.test','Different Account',null,null),
      ('blank','blank@names.test',' ',null,null),
      ('available','available@u-storagelogistics.com','Stale available','Current','Available');
      INSERT INTO user_roles(user_id,role) VALUES('names-admin','super_admin'),('available','super_admin');
      INSERT INTO quotes(id,quote_number,from_address,to_address,home_size,service_mode,quote_origin,created_by_admin_id,is_partial,commercial_stage)
      VALUES('names-lead','TEST-NAMES','Origin','Destination','studio','general_point_to_point','assisted','compound',false,'sent');
      INSERT INTO quote_activity_log(quote_id,action_type,actor_id,actor_type,description,created_at)
      VALUES('names-lead','quote_submitted','compound','admin','Synthetic submission','2026-11-25 12:00:00');
      INSERT INTO inventory_items(quote_id,item_name,quantity) VALUES('names-lead','Synthetic box',1)`);
    await db.insert(contests).values(DEFAULT_CONTESTS.map(c => ({ ...c, settings: { ...c.settings, ownerId: "names-admin" } })));
    const roster = [
      ["renamed", "Edgar Valentin Rueda Sarabia"], ["compound", "Compound stale"],
      ["legacy", "Legacy stale"], ["wrong-link", "Pablo Cardenas"],
      ["blank", "Retained blank label"], [null, "Unmatched unchanged"], ["missing-account", "Missing unchanged"],
    ].map(([userId, name], i) => ({ id: `names-${i}`, contestId: "branches", userId, name: name!,
      email: `person-${i}@names.test`, teamKey: "branch-6", teamName: "Anzures - Polanco",
      kind: "competitor", matchStatus: userId ? "matched" : "unmatched" }));
    await db.insert(contestParticipants).values(roster);
    await takeContestSnapshot("names-admin", "names-before");
    await pool.query(`INSERT INTO contest_email_log(id,snapshot_id,contest_id,recipient,cc,subject,body_text,status,actor_id,preview_id,payload)
      VALUES('names-message','names-before','branches','fixture@names.test','[]','Frozen','Edgar Valentin Rueda Sarabia','prepared','names-admin','fixture','{}')`);
    const before = (await pool.query("SELECT data FROM contest_snapshots WHERE id='names-before'")).rows[0].data;
    const baseline = (await readContestView("names-admin", false)).report!;
    const emailBefore = (await pool.query("SELECT to_jsonb(e) AS row FROM contest_email_log e")).rows;
    const response = await fetch(`http://127.0.0.1:${(server.address() as any).port}/accounts/renamed`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ firstName: "Pablo", lastName: "Cárdenas Castro" }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json() as any).user.fullName, "Pablo Cárdenas Castro");
    const view = await readContestView("names-admin", false);
    const live = view.report!;
    const expected = ["Pablo Cárdenas Castro", "Ana María De la Cruz García", "Legacy Full Name",
      "Different Account", "Retained blank label", "Unmatched unchanged", "Missing unchanged"];
    assert.deepEqual(live.participants.map(p => p.name).sort(), [...expected].sort());
    assert.equal(live.individuals!.find(p => p.teamKey === "renamed")!.name, expected[0]);
    assert.equal(live.individuals!.find(p => p.teamKey === "renamed")!.leads, 0);
    assert.equal(live.individuals!.find(p => p.teamKey === "renamed")!.tag, "Anzures - Polanco");
    assert.equal(live.details.find(p => p.id === "names-lead")!.generatorName, "Ana María De la Cruz García");
    assert.equal(live.general.find(p => p.teamKey === "compound")!.name, "Ana María De la Cruz García");
    assert.equal(view.unassigned.find(p => p.userId === "available")!.name, "Current Available");
    assert.equal((await genericAudience(db, live)).recipients.find(p => p.userId === "available")!.name, "Current Available");
    assert.equal(live.individuals!.find(p => p.teamKey === "wrong-link")!.name, "Different Account",
      "a wrong saved link is shown as its actual account, never reassigned by a matching personal name");
    assert.deepEqual(live.contests.map(c => c.rows), baseline.contests.map(c => c.rows));
    assert.deepEqual(live.participants.map(({ name, updatedAt, ...p }) => p),
      before.participants.map(({ name, updatedAt, ...p }: any) => p), "only personal labels change");
    await takeContestSnapshot("names-admin", "names-after");
    const after = (await pool.query("SELECT data FROM contest_snapshots WHERE id='names-after'")).rows[0].data as ContestData;
    assert.equal(after.individuals!.find(p => p.teamKey === "renamed")!.name, expected[0]);
    assert.deepEqual((await pool.query("SELECT data FROM contest_snapshots WHERE id='names-before'")).rows[0].data, before);
    assert.deepEqual((await pool.query("SELECT to_jsonb(e) AS row FROM contest_email_log e")).rows, emailBefore);
    assert.equal((await pool.query("SELECT name FROM contest_participants WHERE user_id='renamed'")).rows[0].name,
      "Edgar Valentin Rueda Sarabia", "live reads never rewrite roster evidence");
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeAccountDatabase();
  }
});
